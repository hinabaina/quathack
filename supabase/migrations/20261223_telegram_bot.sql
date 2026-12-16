-- Telegram identity is separate from the editable, public profile handle.
begin;

create table if not exists public.telegram_links (
  profile_id uuid primary key references public.profiles on delete cascade,
  telegram_id bigint not null unique check (telegram_id > 0),
  method text not null check (method in ('code','phone','username')),
  linked_at timestamptz not null default now(),
  blocked boolean not null default false
);
create table if not exists public.telegram_codes (
  profile_id uuid primary key references public.profiles on delete cascade,
  code_hash bytea unique not null,
  expires_at timestamptz not null
);
create table if not exists public.telegram_password_requests (
  profile_id uuid not null references public.profiles on delete cascade,
  requested_at timestamptz not null default clock_timestamp()
);
create index if not exists telegram_password_time on public.telegram_password_requests(profile_id, requested_at);
create table if not exists public.telegram_updates (
  update_id bigint primary key,
  received_at timestamptz not null default now()
);
create table if not exists public.telegram_questions (
  id uuid primary key default gen_random_uuid(),
  telegram_id bigint not null,
  sender text not null,
  lang text not null,
  body text not null,
  group_id bigint not null,
  group_message_id bigint,
  copy_id bigint,
  created_at timestamptz not null default now(),
  unique (group_id, group_message_id)
);
create table if not exists public.telegram_replies (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references public.telegram_questions on delete cascade,
  group_message_id bigint not null,
  body text not null,
  delivered boolean not null default false,
  created_at timestamptz not null default now()
);
create table if not exists public.telegram_announcements (
  id uuid primary key default gen_random_uuid(),
  author uuid references public.profiles on delete set null,
  body text not null check (length(btrim(body)) between 1 and 4096),
  audience text not null check (audience in ('all','captains','unpaid')),
  created_at timestamptz not null default now(),
  busy_until timestamptz
);
create table if not exists public.telegram_deliveries (
  announcement_id uuid references public.telegram_announcements on delete cascade,
  telegram_id bigint not null,
  status text not null default 'pending' check (status in ('pending','sending','sent','blocked','failed','unknown')),
  primary key (announcement_id, telegram_id)
);

do $$
declare tbl text;
begin
  foreach tbl in array array['telegram_links','telegram_codes','telegram_password_requests',
    'telegram_updates','telegram_questions','telegram_replies','telegram_announcements','telegram_deliveries']
  loop
    execute format('alter table public.%I enable row level security', tbl);
    execute format('revoke all on public.%I from public, anon, authenticated', tbl);
    execute format('grant select, insert, update, delete on public.%I to service_role', tbl);
  end loop;
end $$;

create or replace function public.create_telegram_link_code()
returns text language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  token text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  perform 1 from public.profiles where id=uid and role in ('participant','captain') for update;
  if not found then
    raise exception 'not_eligible';
  end if;
  insert into public.telegram_codes values(uid, extensions.digest(token,'sha256'), now()+interval '10 minutes')
    on conflict (profile_id) do update set code_hash=excluded.code_hash, expires_at=excluded.expires_at;
  return token;
end $$;

create or replace function public.my_telegram_link()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('linked_at',linked_at,'blocked',blocked,'method',method)
  from public.telegram_links where profile_id=auth.uid()
$$;

-- TRUE means linked, FALSE denied, NULL ambiguous (open a ticket without exposing matches).
-- Only a fresh cabinet code can replace either side of a binding.
create or replace function public.telegram_bind(p_id bigint, p_method text, p_value text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare uid uuid; matches uuid[];
begin
  -- Serialize changes to both unique keys, including cross-account rebindings.
  perform pg_advisory_xact_lock(162023,17);
  if p_method='code' then
    select profile_id into uid from public.telegram_codes where code_hash=extensions.digest(p_value,'sha256');
  elsif p_method='phone' and p_value ~ '^\+7[0-9]{10}$' then
    select array_agg(id) into matches from public.profiles where phone=p_value;
  elsif p_method='username' and p_value ~ '^[A-Za-z0-9_]{5,32}$' then
    select array_agg(id) into matches from public.profiles where lower(telegram)=lower(p_value);
  else
    return false;
  end if;
  if cardinality(matches)>1 then return null; end if;
  uid := coalesce(uid, matches[1]);
  perform 1 from public.profiles where id=uid and role in ('participant','captain')
    and (p_method='code' or (p_method='phone' and phone=p_value)
      or (p_method='username' and nullif(btrim(phone),'') is null and lower(telegram)=lower(p_value)))
    for update;
  if not found then return false; end if;

  if p_method='code' then
    delete from public.telegram_codes where profile_id=uid
      and code_hash=extensions.digest(p_value,'sha256') and expires_at>clock_timestamp();
    if not found then return false; end if;
    -- Do not send queued announcements to a Telegram account that has changed owners.
    update public.telegram_deliveries d set status='failed' from public.telegram_links l
      where d.status='pending' and d.telegram_id=l.telegram_id
      and (l.profile_id=uid or l.telegram_id=p_id) and (l.profile_id<>uid or l.telegram_id<>p_id);
    delete from public.telegram_links where profile_id=uid or telegram_id=p_id;
  elsif p_method='phone' then
    -- Strengthen the same pair only, after the participant supplied the missing profile phone.
    update public.telegram_links set method='phone', linked_at=clock_timestamp(), blocked=false
      where profile_id=uid and telegram_id=p_id and method='username';
    if found then return true; end if;
  end if;
  insert into public.telegram_links(profile_id,telegram_id,method) values(uid,p_id,p_method)
    on conflict do nothing;
  return found;
end $$;

create or replace function public.telegram_password(p_id bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare uid uuid; login text;
begin
  select p.id, u.email into uid, login from public.telegram_links l
    join public.profiles p on p.id=l.profile_id join auth.users u on u.id=p.id
    where l.telegram_id=p_id and l.method in ('code','phone')
      and p.role in ('participant','captain') and u.email_confirmed_at is not null
    for update of p, l;
  if login is null then return null; end if;
  delete from public.telegram_password_requests where profile_id=uid and requested_at<=now()-interval '24 hours';
  if (select count(*) from public.telegram_password_requests where profile_id=uid)>=3 then
    return jsonb_build_object('limited',true);
  end if;
  insert into public.telegram_password_requests(profile_id) values(uid);
  return jsonb_build_object('id',uid,'email',login);
end $$;

create or replace function public.telegram_account(p_id bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
  update public.telegram_links set blocked=false where telegram_id=p_id and blocked;
  select jsonb_build_object('method',l.method,'name',p.full_name,'captain',t.captain_id=p.id,'team',t.name,
    'code',case when l.method in ('code','phone') then t.join_code end,
    'notice',case when l.method in ('code','phone') and t.captain_id=p.id then t.admin_notice end,
    'fee',case when not public.team_fee_required(t.id) then 'free' else coalesce(
      (select status from public.payments where team_id=t.id order by created_at desc limit 1),'unpaid') end,
    'members',(select jsonb_agg(m.full_name order by m.full_name) from public.team_members tm
        join public.profiles m on m.id=tm.profile_id where tm.team_id=t.id),
    'expected',(select jsonb_agg(full_name order by position) from public.team_expected_members where team_id=t.id))
  into result from public.telegram_links l join public.profiles p on p.id=l.profile_id
    left join public.team_members mine on mine.profile_id=p.id left join public.teams t on t.id=mine.team_id
    where l.telegram_id=p_id and p.role in ('participant','captain');
  return result;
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
    where not l.blocked and p.role in ('participant','captain') and (
      p_audience='all' or (p_audience='captains' and t.captain_id=p.id)
      or (p_audience='unpaid' and public.team_fee_required(t.id)
        and not exists (select from public.payments where team_id=t.id and status='confirmed')));
  return aid;
end $$;

-- Serialize broadcasts across isolates. Never resend an interrupted send with an unknown outcome.
create or replace function public.telegram_claim(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare msg text; recipient bigint;
begin
  perform pg_advisory_xact_lock(162023,16);
  if exists (select from public.telegram_announcements where busy_until>now()) then
    return jsonb_build_object('busy',true);
  end if;
  select body into msg from public.telegram_announcements where id=p_id;
  if not found then return null; end if;
  update public.telegram_deliveries set status='unknown' where announcement_id=p_id and status='sending';
  select telegram_id into recipient from public.telegram_deliveries where announcement_id=p_id and status='pending'
    order by telegram_id limit 1;
  if recipient is not null then
    update public.telegram_deliveries set status='sending' where announcement_id=p_id and telegram_id=recipient;
    update public.telegram_announcements set busy_until=now()+interval '2 minutes' where id=p_id;
  end if;
  return jsonb_build_object('text',msg,'recipient',recipient);
end $$;

create or replace function public.telegram_finish(p_id uuid,p_recipient bigint,p_status text,p_delay integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.telegram_deliveries set status=p_status
    where announcement_id=p_id and telegram_id=p_recipient and status='sending';
  if not found then raise exception 'stale_delivery'; end if;
  if p_status='blocked' then
    update public.telegram_links set blocked=true where telegram_id=p_recipient;
  end if;
  update public.telegram_announcements set busy_until=now()+make_interval(secs=>p_delay) where id=p_id;
end $$;

create or replace function public.admin_telegram_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  return jsonb_build_object(
    'linked',(select count(*) from public.telegram_links),
    'blocked',(select count(*) from public.telegram_links where blocked),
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

revoke all on function public.telegram_bind(bigint,text,text), public.telegram_password(bigint),
  public.telegram_account(bigint), public.telegram_claim(uuid), public.telegram_finish(uuid,bigint,text,integer) from public,anon,authenticated;
grant execute on function public.telegram_bind(bigint,text,text), public.telegram_password(bigint),
  public.telegram_account(bigint), public.telegram_claim(uuid), public.telegram_finish(uuid,bigint,text,integer) to service_role;
revoke all on function public.create_telegram_link_code(), public.my_telegram_link(),
  public.admin_create_announcement(text,text), public.admin_telegram_overview() from public,anon,authenticated;
grant execute on function public.create_telegram_link_code(), public.my_telegram_link(),
  public.admin_create_announcement(text,text), public.admin_telegram_overview() to authenticated;
notify pgrst, 'reload schema';
commit;
