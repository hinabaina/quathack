-- Apply after 20261229_telegram_auth.sql.
-- 1. Every private chat that has written to the bot receives announcements for the audience 'all',
--    including team members from the form who have no site account (matched by Telegram username).
-- 2. Password reset started on the website: the site issues a one-time link to the bot for an email,
--    and only the Telegram already verified for that account (phone or cabinet code) receives the password.
begin;

create table if not exists public.telegram_chats (
  telegram_id bigint primary key check (telegram_id > 0),
  username text,
  started_at timestamptz not null default clock_timestamp(),
  blocked boolean not null default false
);
insert into public.telegram_chats(telegram_id, blocked)
  select telegram_id, blocked from public.telegram_links on conflict do nothing;

create table if not exists public.telegram_reset_codes (
  code_hash bytea primary key,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  claimed_by bigint,
  expires_at timestamptz not null
);
create index if not exists telegram_reset_codes_profile on public.telegram_reset_codes(profile_id);
create index if not exists telegram_reset_codes_claimed on public.telegram_reset_codes(claimed_by);

alter table public.telegram_chats enable row level security;
alter table public.telegram_reset_codes enable row level security;
revoke all on public.telegram_chats, public.telegram_reset_codes from public, anon, authenticated;
grant select, insert, update, delete on public.telegram_chats, public.telegram_reset_codes to service_role;

-- Form answers contain "@name", "name" or a t.me link.
create or replace function public.telegram_handle(p_value text)
returns text language sql immutable set search_path = '' as $$
  select nullif(lower(regexp_replace(btrim(coalesce(p_value,'')),
    '^(https?://)?((www\.)?(t|telegram)\.me/)?@?', '', 'i')), '')
$$;

-- Records the chat for announcements and returns the account, or the form member matched by username.
create or replace function public.telegram_seen(p_id bigint, p_username text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  result jsonb;
  handle text := public.telegram_handle(p_username);
  found_name text;
  found_team text;
  matches integer;
begin
  insert into public.telegram_chats(telegram_id, username) values (p_id, handle)
    on conflict (telegram_id) do update set username = excluded.username, blocked = false;
  result := public.telegram_account(p_id);
  if result is not null or handle is null or handle !~ '^[a-z0-9_]{5,32}$' then return result; end if;
  select count(*), min(e.full_name), min(t.name) into matches, found_name, found_team
    from public.team_expected_members e join public.teams t on t.id = e.team_id
    where public.telegram_handle(e.telegram) = handle;
  if matches = 1 then
    return jsonb_build_object('member', jsonb_build_object('name', found_name, 'team', found_team));
  end if;
  return null;
end $$;

create or replace function public.telegram_finish(p_id uuid,p_recipient bigint,p_status text,p_delay integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.telegram_deliveries set status=p_status
    where announcement_id=p_id and telegram_id=p_recipient and status='sending';
  if not found then raise exception 'stale_delivery'; end if;
  if p_status='blocked' then
    update public.telegram_links set blocked=true where telegram_id=p_recipient;
    update public.telegram_chats set blocked=true where telegram_id=p_recipient;
  end if;
  update public.telegram_announcements set busy_until=now()+make_interval(secs=>p_delay) where id=p_id;
end $$;

create or replace function public.admin_create_announcement(p_text text, p_audience text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare aid uuid;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if p_text !~ '[^[:space:]]' then raise exception 'invalid_text'; end if;
  insert into public.telegram_announcements(author,body,audience)
    values(auth.uid(),p_text,p_audience) returning id into aid;
  insert into public.telegram_deliveries(announcement_id,telegram_id)
    select aid,l.telegram_id from public.telegram_links l join public.profiles p on p.id=l.profile_id
    left join public.team_members m on m.profile_id=p.id left join public.teams t on t.id=m.team_id
    where not l.blocked and p.role in ('participant','captain') and (l.method<>'username' or p_audience='all') and (
      p_audience='all' or (p_audience='captains' and t.captain_id=p.id)
      or (p_audience='unpaid' and public.team_fee_required(t.id)
        and not exists (select from public.payments where team_id=t.id and status='confirmed')))
    union
    -- Chats without an account link: form members and anyone else who started the bot. Organizers have links.
    select aid,c.telegram_id from public.telegram_chats c
    where p_audience='all' and not c.blocked
      and not exists (select from public.telegram_links l where l.telegram_id=c.telegram_id);
  return aid;
end $$;

create or replace function public.admin_telegram_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  return jsonb_build_object(
    'linked',(select count(*) from public.telegram_links l join public.profiles p on p.id=l.profile_id
      where p.role in ('participant','captain')),
    'chats',(select count(*) from public.telegram_chats c
      where not exists (select from public.telegram_links l where l.telegram_id=c.telegram_id)),
    'members',(select count(distinct c.telegram_id) from public.telegram_chats c
      join public.team_expected_members e on public.telegram_handle(e.telegram)=c.username
      where not exists (select from public.telegram_links l where l.telegram_id=c.telegram_id)),
    'blocked',(select count(*) from public.telegram_chats where blocked),
    'history',coalesce((select jsonb_agg(h order by h.created_at desc) from (
      select a.id,a.body,a.audience,a.created_at,
        count(*) filter (where d.status='sent') sent,
        count(*) filter (where d.status in ('failed','blocked','unknown')) errors,
        count(*) filter (where d.status in ('pending','sending')) remaining
      from public.telegram_announcements a left join public.telegram_deliveries d on d.announcement_id=a.id
      group by a.id order by a.created_at desc limit 100) h),'[]'::jsonb),
    'questions',coalesce((select jsonb_agg(q order by q.created_at desc) from (
      select id,sender,body,created_at,group_message_id is not null as forwarded,
        (select jsonb_agg(jsonb_build_object('body',r.body,'delivered',r.delivered) order by r.created_at)
          from public.telegram_replies r where r.question_id=question.id) replies
      from public.telegram_questions question order by created_at desc limit 100) q),'[]'::jsonb)
  );
end $$;

-- Called by the website without a session. Always returns a code; only a participant account's code is stored,
-- so anonymous calls cannot fill the table. (Registration already reveals whether an email is taken.)
create or replace function public.request_telegram_reset(p_email text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  address text := lower(btrim(coalesce(p_email,'')));
  uid uuid;
  code text := encode(extensions.gen_random_bytes(16),'hex');
begin
  if length(address) > 320 or address !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception 'invalid_email';
  end if;
  select u.id into uid from auth.users u join public.profiles p on p.id = u.id
    where lower(u.email) = address and u.email_confirmed_at is not null and p.role in ('participant','captain')
    for update of p;
  if uid is null then return code; end if;
  delete from public.telegram_reset_codes where profile_id = uid and expires_at <= clock_timestamp();
  if (select count(*) from public.telegram_reset_codes where profile_id = uid) >= 5 then
    raise exception 'rate_limited';
  end if;
  insert into public.telegram_reset_codes(code_hash,profile_id,expires_at)
    values (extensions.digest(code,'sha256'), uid, clock_timestamp() + interval '15 minutes');
  return code;
end $$;

-- p_code null: continue the link this chat opened before it shared its phone number.
create or replace function public.telegram_reset_redeem(p_id bigint, p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  target uuid;
  code_key bytea;
  uid uuid;
  participant_name text;
  login text;
  checked_at timestamptz := clock_timestamp();
  lock_now boolean;
begin
  if p_code is not null then
    if p_code !~ '^[0-9a-f]{32}$' then return jsonb_build_object('status','expired'); end if;
    update public.telegram_reset_codes set claimed_by = p_id
      where code_hash = extensions.digest(p_code,'sha256') and expires_at > checked_at
      returning code_hash, profile_id into code_key, target;
    if code_key is null then return jsonb_build_object('status','expired'); end if;
  else
    select code_hash, profile_id into code_key, target from public.telegram_reset_codes
      where claimed_by = p_id and expires_at > checked_at order by expires_at desc limit 1;
    if code_key is null then return null; end if;
  end if;

  select p.id, p.full_name into uid, participant_name
    from public.telegram_links l join public.profiles p on p.id = l.profile_id
    where l.telegram_id = p_id and l.method in ('code','phone') and p.role in ('participant','captain')
    for update of p, l;
  if uid is null then return jsonb_build_object('status','unlinked'); end if;
  if exists (select from public.telegram_auth_failures where profile_id = uid and blocked_until > checked_at) then
    return jsonb_build_object('status','locked');
  end if;

  if target <> uid then
    -- A link for another account counts as a wrong email for this account: the same lockout as the chat check.
    delete from public.telegram_reset_codes where code_hash = code_key;
    delete from public.telegram_auth_failures where profile_id = uid and failed_at <= checked_at - interval '24 hours';
    select count(*) >= 4 into lock_now from public.telegram_auth_failures where profile_id = uid;
    insert into public.telegram_auth_failures(profile_id, failed_at, blocked_until)
      values (uid, checked_at, case when lock_now then checked_at + interval '24 hours' end);
    if lock_now then
      delete from public.telegram_auth_challenges where telegram_id = p_id;
      return jsonb_build_object('status','locked','notify',participant_name);
    end if;
    return jsonb_build_object('status','other');
  end if;

  delete from public.telegram_reset_codes where profile_id = uid;
  delete from public.telegram_auth_challenges where telegram_id = p_id;
  delete from public.telegram_password_requests where profile_id = uid and requested_at <= checked_at - interval '24 hours';
  if (select count(*) from public.telegram_password_requests where profile_id = uid) >= 3 then
    return jsonb_build_object('status','limited');
  end if;
  insert into public.telegram_password_requests(profile_id) values (uid);
  select email into login from auth.users where id = uid;
  return jsonb_build_object('status','verified','id',uid,'email',login);
end $$;

revoke all on function public.telegram_seen(bigint,text), public.telegram_reset_redeem(bigint,text),
  public.request_telegram_reset(text), public.telegram_handle(text) from public, anon, authenticated;
grant execute on function public.telegram_seen(bigint,text), public.telegram_reset_redeem(bigint,text) to service_role;
grant execute on function public.request_telegram_reset(text) to anon, authenticated, service_role;
grant execute on function public.telegram_handle(text) to service_role;
notify pgrst, 'reload schema';
commit;
