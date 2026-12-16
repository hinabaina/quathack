-- Apply after 20261230_telegram_everyone.sql. Admin tools for teams: roster, rename, remove a member,
-- delete a team with a snapshot, and Telegram messages to one team's captain or to the whole team.
begin;

-- A deleted team is kept here in full so that it can be restored by hand.
-- member_ids and deleted_at also stop the Google Forms sync from recreating the team (see form_sync_application).
create table if not exists public.admin_team_deletions (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null,
  team_name text not null,
  captain_id uuid references public.profiles(id) on delete set null,
  member_ids uuid[] not null default '{}',
  snapshot jsonb not null,
  deleted_by uuid references public.profiles(id) on delete set null,
  deleted_at timestamptz not null default clock_timestamp()
);
create index if not exists admin_team_deletions_members on public.admin_team_deletions using gin (member_ids);
alter table public.admin_team_deletions enable row level security;
revoke all on public.admin_team_deletions from public, anon, authenticated;
grant select on public.admin_team_deletions to authenticated;
drop policy if exists "admin_team_deletions_select_admin" on public.admin_team_deletions;
create policy "admin_team_deletions_select_admin" on public.admin_team_deletions
  for select to authenticated using (public.is_admin());

-- Rosters with contacts, for admins only.
create or replace function public.admin_team_roster()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
    'team_id', t.id,
    'members', (select coalesce(jsonb_agg(jsonb_build_object(
        'profile_id', p.id, 'full_name', p.full_name, 'role_in_team', m.role_in_team,
        'captain', t.captain_id = p.id, 'phone', p.phone, 'email', u.email::text,
        'telegram', p.telegram, 'telegram_link', l.method)
        order by (t.captain_id = p.id) desc, p.full_name), '[]'::jsonb)
      from public.team_members m join public.profiles p on p.id = m.profile_id
      left join auth.users u on u.id = p.id
      left join public.telegram_links l on l.profile_id = p.id and not l.blocked
      where m.team_id = t.id),
    'expected', (select coalesce(jsonb_agg(jsonb_build_object('full_name', e.full_name, 'telegram', e.telegram)), '[]'::jsonb)
      from public.pending_team_members(t.id) e)
  )) from public.teams t), '[]'::jsonb);
end $$;

-- Same name rules as for a captain (trimmed, 2..80 characters). The organizer notice is cleared,
-- as when a captain renames the team: notices usually ask for a new name.
create or replace function public.admin_rename_team(p_team_id uuid, p_name text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_name text := regexp_replace(coalesce(p_name, ''), '^\s+|\s+$', '', 'g');
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if char_length(v_name) < 2 or char_length(v_name) > 80 then raise exception 'invalid_name'; end if;
  update public.teams set name = v_name, admin_notice = null where id = p_team_id;
  if not found then raise exception 'not_found'; end if;
  return jsonb_build_object('id', p_team_id, 'name', v_name);
end $$;

-- The captain is removed only together with the team.
create or replace function public.admin_remove_member(p_team_id uuid, p_profile_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  perform 1 from public.teams where id = p_team_id for update;
  if not found then raise exception 'not_found'; end if;
  if exists (select 1 from public.teams where id = p_team_id and captain_id = p_profile_id) then
    raise exception 'is_captain';
  end if;
  delete from public.team_members where team_id = p_team_id and profile_id = p_profile_id;
  if not found then raise exception 'not_found'; end if;
  return jsonb_build_object('team_id', p_team_id, 'profile_id', p_profile_id);
end $$;

-- Accounts stay; members become free. Refused when money or a project could be lost.
create or replace function public.admin_delete_team(p_team_id uuid, p_confirm_name text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_team public.teams;
  v_members uuid[];
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  select * into v_team from public.teams where id = p_team_id for update;
  if not found then raise exception 'not_found'; end if;
  if p_confirm_name is distinct from v_team.name then raise exception 'name_mismatch'; end if;
  if exists (select 1 from public.submissions where team_id = p_team_id) then raise exception 'has_submission'; end if;
  if exists (select 1 from public.payments where team_id = p_team_id and status in ('pending', 'confirmed')) then
    raise exception 'has_payment';
  end if;

  select coalesce(array_agg(profile_id), '{}') into v_members from public.team_members where team_id = p_team_id;
  insert into public.admin_team_deletions(team_id, team_name, captain_id, member_ids, snapshot, deleted_by)
  values (v_team.id, v_team.name, v_team.captain_id, v_members, jsonb_build_object(
    'team', to_jsonb(v_team),
    'members', (select coalesce(jsonb_agg(to_jsonb(m)), '[]'::jsonb) from public.team_members m where m.team_id = p_team_id),
    'expected', (select coalesce(jsonb_agg(to_jsonb(e)), '[]'::jsonb) from public.team_expected_members e where e.team_id = p_team_id),
    'join_requests', (select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) from public.team_join_requests r where r.team_id = p_team_id),
    'payments', (select coalesce(jsonb_agg(to_jsonb(pay)), '[]'::jsonb) from public.payments pay where pay.team_id = p_team_id),
    'form_submission', (select to_jsonb(f) from public.form_sync_submissions f where f.team_id = p_team_id)
  ), auth.uid());

  delete from public.teams where id = p_team_id;
  -- As in leave_team: the former captain can create or join another team.
  update public.profiles set role = 'participant' where id = v_team.captain_id and role = 'captain';
  return jsonb_build_object('team_id', p_team_id, 'members', cardinality(v_members));
end $$;

-- The Google Forms sync must not recreate a team an admin deleted from an application sent before the deletion.
-- A newer application (submitted after the deletion) from the same person still creates a team.
create or replace function public.form_sync_application(p_token text, p_application jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  a jsonb := coalesce(p_application, '{}'::jsonb);
  v_email text;
  v_name text;
  v_team_name text;
  v_school text;
  v_submitted timestamptz;
  v_final text;
  v_uid uuid;
  v_password text;
  v_status text;
  v_team public.teams;
  v_role text;
  v_members jsonb;
begin
  perform public.form_sync_require(p_token);

  if jsonb_typeof(a) <> 'object' or octet_length(a::text) > 20480 then
    raise exception 'invalid_application';
  end if;
  v_members := coalesce(a->'members', '[]'::jsonb);
  if jsonb_typeof(v_members) <> 'array' then
    raise exception 'invalid_members';
  end if;
  if jsonb_array_length(v_members) > 3 or exists (
    select 1 from jsonb_array_elements(v_members) m
    where coalesce(m->>'position', '') !~ '^[2-4]$'
       or coalesce(char_length(public.form_sync_clean(m->>'full_name', 120)), 0) < 2
  ) or (select count(distinct m->>'position') from jsonb_array_elements(v_members) m) <> jsonb_array_length(v_members) then
    raise exception 'invalid_members';
  end if;
  v_email := lower(btrim(coalesce(a->>'email', '')));
  v_name := public.form_sync_clean(a->>'full_name', 80);
  v_team_name := public.form_sync_clean(a->>'team_name', 80);
  v_school := public.form_sync_clean(a->>'school', 120);

  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]{2,}$' or char_length(v_email) > 254 then
    raise exception 'invalid_email';
  end if;
  if v_name is null or char_length(v_name) < 2 then
    raise exception 'invalid_name';
  end if;
  v_team_name := coalesce(v_team_name, left('Команда ' || v_name, 80));
  begin
    v_submitted := (a->>'submitted_at')::timestamptz;
  exception when data_exception then
    raise exception 'invalid_submitted_at';
  end;
  if not isfinite(v_submitted) then
    raise exception 'invalid_submitted_at';
  end if;
  v_submitted := least(coalesce(v_submitted, now()), now());
  v_final := case
    when a->>'final_attendance' ~* 'вся|all' then 'all'
    when a->>'final_attendance' ~* 'част|part' then 'part'
  end;

  -- Serialize duplicate submissions even before the first account exists.
  perform pg_advisory_xact_lock(hashtextextended(v_email, 0));
  select id into v_uid from auth.users where lower(email) = v_email order by created_at limit 1;
  if v_uid is null then
    v_uid := gen_random_uuid();
    v_password := public.generate_password();
    insert into auth.users (
      id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change,
      email_change_token_current, phone_change, phone_change_token, reauthentication_token
    ) values (
      v_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_email,
      extensions.crypt(v_password, extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now(),
      '', '', '', '', '', '', '', ''
    );
    insert into auth.identities (provider_id, user_id, identity_data, provider, created_at, updated_at)
    values (v_uid::text, v_uid,
            jsonb_build_object('sub', v_uid::text, 'email', v_email, 'email_verified', true, 'phone_verified', false),
            'email', now(), now());
    v_status := 'created';
  else
    v_status := 'existing';
  end if;

  if not exists (select 1 from public.profiles where id = v_uid) then
    insert into public.profiles (
      id, full_name, school_or_university, city, telegram, phone, role, participation,
      consent_at, source, looking_for_team
    ) values (
      v_uid, v_name, case when char_length(v_school) >= 2 then v_school
                        else coalesce('Школа ' || v_school, 'Не указано') end,
      public.form_sync_clean(a->>'city', 60), public.form_sync_handle(a->>'telegram', 5),
      public.form_sync_phone(a->>'phone'), 'participant', 'captain', v_submitted, 'google_form', false
    );
  end if;

  select role into v_role from public.profiles where id = v_uid;
  select t.* into v_team
  from public.teams t join public.team_members tm on tm.team_id = t.id
  where tm.profile_id = v_uid for update of t;

  if v_team.id is null then
    if v_role not in ('participant', 'captain') then
      return jsonb_build_object('status', 'not_participant', 'email', v_email, 'team_code', null);
    end if;
    if exists (select 1 from public.admin_team_deletions d
               where (d.captain_id = v_uid or v_uid = any(d.member_ids)) and v_submitted <= d.deleted_at) then
      return jsonb_build_object('status', 'deleted_by_admin', 'email', v_email, 'team_code', null);
    end if;
    insert into public.teams (name, captain_id, status, source, final_attendance, created_at)
    values (v_team_name, v_uid, 'draft', 'google_form', v_final, v_submitted)
    returning * into v_team;
  elsif v_team.captain_id = v_uid and v_team.source = 'google_form' then
    if v_submitted < coalesce((select submitted_at from public.form_sync_submissions
                               where team_id = v_team.id), v_team.created_at) then
      return jsonb_build_object('status', 'existing', 'email', v_email, 'team_code', v_team.join_code);
    end if;
    update public.teams set final_attendance = v_final
    where id = v_team.id
    returning * into v_team;
    if v_status = 'existing' then
      v_status := 'updated';
    end if;
  else
    -- The person registered on the site and already belongs to a team: leave it as it is.
    return jsonb_build_object('status', 'in_site_team', 'email', v_email, 'team_code', null);
  end if;

  insert into public.form_sync_submissions (team_id, submitted_at) values (v_team.id, v_submitted)
  on conflict (team_id) do update set submitted_at = excluded.submitted_at;

  delete from public.team_expected_members e where e.team_id = v_team.id and not exists (
    select 1 from jsonb_array_elements(v_members) m where (m->>'position')::smallint = e.position
  );
  insert into public.team_expected_members (team_id, position, full_name, telegram, school, city)
  select v_team.id, (m->>'position')::smallint, public.form_sync_clean(m->>'full_name', 120),
         public.form_sync_handle(m->>'telegram', 3), public.form_sync_clean(m->>'school', 200),
         public.form_sync_clean(m->>'city', 80)
  from jsonb_array_elements(v_members) m
  on conflict (team_id, position) do update set
    full_name = excluded.full_name, telegram = excluded.telegram, school = excluded.school, city = excluded.city;

  return jsonb_strip_nulls(jsonb_build_object(
    'status', v_status, 'email', v_email, 'password', v_password, 'team_code', v_team.join_code
  ));
end;
$$;

-- Messages to one team. team_id is kept for the history; a deleted team leaves the message in place.
alter table public.telegram_announcements add column if not exists team_id uuid
  references public.teams(id) on delete set null;
alter table public.telegram_announcements drop constraint if exists telegram_announcements_audience_check;
alter table public.telegram_announcements add constraint telegram_announcements_audience_check
  check (audience in ('all', 'captains', 'unpaid', 'team_captain', 'team'));

-- One function, no overload: PostgREST would find the old two-argument call ambiguous.
drop function if exists public.admin_create_announcement(text, text);
create or replace function public.admin_create_announcement(p_text text, p_audience text, p_team_id uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare aid uuid; n integer;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if p_text !~ '[^[:space:]]' then raise exception 'invalid_text'; end if;
  if p_audience in ('team_captain', 'team') then
    if p_team_id is null or not exists (select from public.teams where id = p_team_id) then raise exception 'not_found'; end if;
  elsif p_team_id is not null then
    raise exception 'invalid_audience';
  end if;
  insert into public.telegram_announcements(author,body,audience,team_id)
    values(auth.uid(),p_text,p_audience,p_team_id) returning id into aid;
  if p_audience in ('team_captain', 'team') then
    -- A username-only link never receives targeted messages (it could reveal the roster).
    insert into public.telegram_deliveries(announcement_id,telegram_id)
      select aid,l.telegram_id from public.telegram_links l join public.profiles p on p.id=l.profile_id
      join public.team_members m on m.profile_id=p.id and m.team_id=p_team_id
      join public.teams t on t.id=m.team_id
      where not l.blocked and l.method in ('code','phone') and p.role in ('participant','captain')
        and (p_audience='team' or t.captain_id=p.id);
    get diagnostics n = row_count;
    -- Nobody to reach: say so instead of leaving an empty broadcast in the history.
    if n = 0 then raise exception 'no_recipients'; end if;
    return aid;
  end if;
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

-- History shows which team a targeted message went to.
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
        (select t.name from public.teams t where t.id=a.team_id) team_name,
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

revoke all on function public.admin_team_roster(), public.admin_rename_team(uuid,text),
  public.admin_remove_member(uuid,uuid), public.admin_delete_team(uuid,text),
  public.admin_create_announcement(text,text,uuid), public.admin_telegram_overview() from public, anon;
grant execute on function public.admin_team_roster(), public.admin_rename_team(uuid,text),
  public.admin_remove_member(uuid,uuid), public.admin_delete_team(uuid,text),
  public.admin_create_announcement(text,text,uuid), public.admin_telegram_overview() to authenticated;
notify pgrst, 'reload schema';
commit;
