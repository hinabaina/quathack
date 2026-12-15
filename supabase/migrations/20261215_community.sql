-- QUATATHON 2027 community platform (round 12):
--   * registration window 14.12–25.12.2026, fee 3 000 KZT for teams created after 18.12 23:59 (UTC+5),
--     submission deadline and "cases published" flag stored in registration_settings;
--   * participant profiles: age 13–18 on 2026-12-26, school (grade 7–12) / college / university (course 1–4),
--     public profile fields (city, bio, skills, Telegram, GitHub, Instagram, looking for team, visibility);
--   * teams without a case until cases are published, description, needed roles, 6-character join code;
--   * join requests and invitations (team_join_requests) changed only through SECURITY DEFINER RPCs;
--   * people and team catalogs for signed-in users only; anonymous visitors get public_stats() counters.
-- Idempotent: every statement can run again; existing rows are kept.
begin;

-- -----------------------------------------------------------------------------
-- 1. Registration settings
-- -----------------------------------------------------------------------------
alter table public.registration_settings
  add column if not exists submission_deadline timestamptz not null default '2026-12-28 23:59:59+05',
  add column if not exists cases_published boolean not null default false;

alter table public.registration_settings
  alter column team_fee_kzt set default 3000,
  alter column fee_free_until set default '2026-12-18 23:59:59+05';

insert into public.registration_settings
  (opens_at, closes_at, team_fee_kzt, fee_free_until, submission_deadline, cases_published)
values
  ('2026-12-14 00:00:00+05', '2026-12-25 23:59:59+05', 3000, '2026-12-18 23:59:59+05',
   '2026-12-28 23:59:59+05', false)
on conflict (id) do nothing;

-- Move the previous (November 2026) window to QUATATHON 2027 once. Later changes made by admins stay.
update public.registration_settings
set opens_at = '2026-12-14 00:00:00+05',
    closes_at = '2026-12-25 23:59:59+05',
    team_fee_kzt = 3000,
    fee_free_until = '2026-12-18 23:59:59+05',
    submission_deadline = '2026-12-28 23:59:59+05'
where id and opens_at < '2026-12-14 00:00:00+05';

revoke all on public.registration_settings from public, anon, authenticated;
grant select on public.registration_settings to anon, authenticated;
grant update (opens_at, closes_at, submission_deadline, cases_published)
  on public.registration_settings to authenticated;

create or replace function public.submission_deadline()
returns timestamptz
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select submission_deadline from public.registration_settings where id),
    '2026-12-28 23:59:59+05'::timestamptz
  );
$$;

-- Registration and team composition changes are allowed only inside this window.
create or replace function public.registration_window_open()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.registration_settings
    where id and now() between opens_at and closes_at
  );
$$;

-- -----------------------------------------------------------------------------
-- 2. Small pure helpers
-- -----------------------------------------------------------------------------

-- Tag arrays: at most p_max_items non-empty items of at most p_max_length characters.
create or replace function public.text_tags_valid(p_tags text[], p_max_items integer, p_max_length integer)
returns boolean
language sql
immutable
as $$
  select p_tags is null or (
    cardinality(p_tags) <= p_max_items
    and not exists (
      select 1 from unnest(p_tags) as tag
      where tag is null or char_length(tag) not between 1 and p_max_length
    )
  );
$$;

-- Full years on the first day of the online stage (2026-12-26).
create or replace function public.participant_age(p_birth_date date)
returns integer
language sql
immutable
as $$
  select extract(year from age(date '2026-12-26', p_birth_date))::integer;
$$;

-- Escapes LIKE wildcards in user search input.
create or replace function public.escape_like(p_value text)
returns text
language sql
immutable
as $$
  select replace(replace(replace(p_value, '\', '\\'), '%', '\%'), '_', '\_');
$$;

-- -----------------------------------------------------------------------------
-- 3. Profiles
-- -----------------------------------------------------------------------------
alter table public.profiles
  add column if not exists city text
    constraint profiles_city_check check (char_length(city) <= 60),
  add column if not exists bio text
    constraint profiles_bio_check check (char_length(bio) <= 300),
  add column if not exists skills text[] not null default '{}'
    constraint profiles_skills_check check (public.text_tags_valid(skills, 10, 30)),
  add column if not exists telegram text
    constraint profiles_telegram_check check (telegram ~ '^[A-Za-z0-9_]{5,32}$'),
  add column if not exists github text
    constraint profiles_github_check check (github ~ '^[A-Za-z0-9-]{1,39}$'),
  add column if not exists instagram text
    constraint profiles_instagram_check check (instagram ~ '^[A-Za-z0-9._]{1,30}$'),
  add column if not exists looking_for_team boolean not null default false,
  add column if not exists is_public boolean not null default true,
  add column if not exists education_level text
    constraint profiles_education_level_check check (education_level in ('school', 'college', 'university')),
  add column if not exists course smallint
    constraint profiles_course_check check (course between 1 and 4);

alter table public.profiles drop constraint if exists profiles_judge_case_id_check;
alter table public.profiles add constraint profiles_judge_case_id_check
  check (judge_case_id is null or judge_case_id in ('case1', 'case2', 'olzha', 'alur'));

-- Normalizes public profile fields and checks age and education for participants.
-- Old profiles stay valid: checks run on insert and only for the fields an update changes.
create or replace function public.enforce_profile_rules()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_level text;
begin
  new.city := nullif(btrim(regexp_replace(new.city, '\s+', ' ', 'g')), '');
  new.bio := nullif(btrim(new.bio), '');
  new.telegram := nullif(regexp_replace(btrim(new.telegram), '^@', ''), '');
  new.instagram := nullif(regexp_replace(btrim(new.instagram), '^@', ''), '');
  new.github := nullif(regexp_replace(btrim(new.github), '^@', ''), '');
  -- Trim tags, drop empty ones and case-insensitive duplicates, keep the first spelling and order.
  new.skills := coalesce((
    select array_agg(d.tag order by d.first_pos)
    from (
      select min(s.pos) as first_pos, (array_agg(s.tag order by s.pos))[1] as tag
      from (
        select btrim(x) as tag, pos
        from unnest(new.skills) with ordinality as u(x, pos)
      ) s
      where s.tag <> ''
      group by lower(s.tag)
    ) d
  ), '{}');

  if new.looking_for_team and tg_op = 'UPDATE'
     and exists (select 1 from public.team_members where profile_id = new.id) then
    new.looking_for_team := false;
  end if;

  if new.role not in ('participant', 'captain') then
    return new;
  end if;

  if tg_op = 'INSERT' or new.birth_date is distinct from old.birth_date then
    if new.birth_date is null then
      raise exception 'invalid_birth_date';
    end if;
    if public.participant_age(new.birth_date) not between 13 and 18 then
      raise exception 'age_out_of_range';
    end if;
  end if;

  if tg_op = 'INSERT'
     or new.education_level is distinct from old.education_level
     or new.grade is distinct from old.grade
     or new.course is distinct from old.course then
    -- Profiles created before education_level existed are school students.
    v_level := coalesce(new.education_level, 'school');
    new.education_level := v_level;
    if v_level = 'school' then
      if new.grade is null or new.grade not between 7 and 12 then
        raise exception 'grade_required';
      end if;
      new.course := null;
    elsif v_level in ('college', 'university') then
      if new.course is null or new.course not between 1 and 4 then
        raise exception 'course_required';
      end if;
      new.grade := null;
    end if;
  end if;

  return new;
end;
$$;

-- BEFORE triggers run in name order: trg_profiles_role_guard, trg_profiles_rules,
-- trg_profiles_validate_registration.
drop trigger if exists trg_profiles_rules on public.profiles;
create trigger trg_profiles_rules
  before insert or update on public.profiles
  for each row execute function public.enforce_profile_rules();

-- Registration-only checks (age and education are checked by enforce_profile_rules).
create or replace function public.enforce_participant_registration()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.registration_window_open() then
    raise exception 'registration_closed';
  end if;

  if new.consent_at is null then
    raise exception 'consent_required';
  end if;

  if new.phone is null or new.phone !~ '^\+7\d{10}$' then
    raise exception 'invalid_phone';
  end if;

  if new.participation is null or new.preferred_role is null then
    raise exception 'participation_required';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_profiles_validate_registration on public.profiles;
create trigger trg_profiles_validate_registration
  before insert on public.profiles
  for each row when (new.role = 'participant')
  execute function public.enforce_participant_registration();

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
begin
  -- Accounts without registration fields (for example, created in the Dashboard) get a profile
  -- separately. An incomplete form is checked like a normal registration.
  if v_meta ?| array['full_name', 'birth_date', 'phone', 'school_or_university', 'grade',
                     'education_level', 'course', 'participation', 'preferred_role',
                     'consent_at', 'registration_lang'] then
    insert into public.profiles (
      id, full_name, birth_date, phone, school_or_university, grade, education_level, course,
      role, participation, preferred_role, consent_at
    ) values (
      new.id, trim(v_meta->>'full_name'), nullif(trim(v_meta->>'birth_date'), '')::date,
      trim(v_meta->>'phone'), trim(v_meta->>'school_or_university'),
      nullif(trim(v_meta->>'grade'), '')::smallint,
      nullif(trim(v_meta->>'education_level'), ''),
      nullif(trim(v_meta->>'course'), '')::smallint,
      'participant',
      nullif(v_meta->>'participation', ''), nullif(v_meta->>'preferred_role', ''),
      nullif(v_meta->>'consent_at', '')::timestamptz
    );
  end if;
  return new;
end;
$$;

-- Users cannot change their own role. Two transitions are made by the system:
-- participant -> captain by on_team_created (nested trigger), captain -> participant once the user
-- no longer captains a team (leave_team).
create or replace function public.enforce_profile_role_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    if tg_op = 'INSERT' then
      new.role := 'participant';
      new.judge_case_id := null;
    elsif tg_op = 'UPDATE' then
      if pg_trigger_depth() > 1 and old.role = 'participant' and new.role = 'captain'
         and new.judge_case_id is not distinct from old.judge_case_id then
        return new;
      end if;
      if old.role = 'captain' and new.role = 'participant'
         and new.judge_case_id is not distinct from old.judge_case_id
         and not exists (select 1 from public.teams where captain_id = new.id) then
        return new;
      end if;
      if new.role is distinct from old.role or new.judge_case_id is distinct from old.judge_case_id then
        raise exception 'Пользователю запрещено изменять собственную роль';
      end if;
    end if;
  end if;
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. Teams
-- -----------------------------------------------------------------------------
alter table public.teams alter column case_id drop not null;
alter table public.teams drop constraint if exists teams_case_id_check;
alter table public.teams add constraint teams_case_id_check
  check (case_id is null or case_id in ('case1', 'case2', 'olzha', 'alur'));

alter table public.lobby_posts alter column case_id drop not null;
alter table public.lobby_posts drop constraint if exists lobby_posts_case_id_check;
alter table public.lobby_posts add constraint lobby_posts_case_id_check
  check (case_id is null or case_id in ('case1', 'case2', 'olzha', 'alur'));

alter table public.teams
  add column if not exists description text
    constraint teams_description_check check (char_length(description) <= 500),
  add column if not exists looking_for_members boolean not null default true,
  add column if not exists needed_roles text[] not null default '{}'
    constraint teams_needed_roles_check
      check (needed_roles <@ array['backend', 'frontend', 'ml', 'design', 'pm']::text[]),
  add column if not exists join_code text
    constraint teams_join_code_check check (join_code ~ '^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$');

-- 6 characters from a 32-character alphabet without I, O, 0 and 1; bytes come from gen_random_uuid().
create or replace function public.generate_join_code()
returns text
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea;
  v_code text;
begin
  loop
    -- Bytes 0..5 of a version 4 UUID are fully random; 256 is a multiple of 32, so no bias.
    v_bytes := uuid_send(gen_random_uuid());
    v_code := '';
    for i in 0..5 loop
      v_code := v_code || substr(v_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1);
    end loop;
    exit when not exists (select 1 from public.teams where join_code = v_code);
  end loop;
  return v_code;
end;
$$;

-- Backfill codes one row per statement so every new code sees the previous ones.
do $$
declare
  v_team_id uuid;
begin
  for v_team_id in select id from public.teams where join_code is null loop
    update public.teams set join_code = public.generate_join_code() where id = v_team_id;
  end loop;
end
$$;

create unique index if not exists teams_join_code_key on public.teams (join_code);
alter table public.teams alter column join_code set not null;

-- Team creation: server-generated join code; for users, the registration window must be open,
-- the captain must be a participant without a team, and a case can be chosen only after publication.
create or replace function public.enforce_team_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    new.join_code := null;
    new.status := 'draft';
    if not public.registration_window_open() then
      raise exception 'registration_closed';
    end if;
    if not exists (
      select 1 from public.profiles
      where id = new.captain_id and role in ('participant', 'captain')
    ) then
      raise exception 'not_eligible';
    end if;
    if exists (select 1 from public.team_members where profile_id = new.captain_id) then
      raise exception 'already_in_team';
    end if;
    if new.case_id is not null and not (
      new.case_id in ('case1', 'case2')
      and exists (select 1 from public.registration_settings where id and cases_published)
    ) then
      raise exception 'not_eligible';
    end if;
  end if;

  new.description := nullif(btrim(new.description), '');
  new.needed_roles := array(
    select r from unnest(array['backend', 'frontend', 'ml', 'design', 'pm']) with ordinality as u(r, pos)
    where r = any(coalesce(new.needed_roles, '{}')) order by pos
  );
  if new.join_code is null then
    new.join_code := public.generate_join_code();
  end if;
  return new;
end;
$$;

drop trigger if exists trg_team_insert_rules on public.teams;
create trigger trg_team_insert_rules
  before insert on public.teams
  for each row execute function public.enforce_team_insert();

-- Direct API updates by captains may change only name, description, looking_for_members,
-- needed_roles and (after publication) case_id. Status, captain, join code and creation time stay.
-- SECURITY INVOKER on purpose: current_user is 'authenticated' for API calls and the function owner
-- inside SECURITY DEFINER RPCs and triggers (payment confirmation, submission, regenerate_join_code).
create or replace function public.enforce_team_update()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('anon', 'authenticated') and not public.is_admin() then
    new.id := old.id;
    new.status := old.status;
    new.captain_id := old.captain_id;
    new.join_code := old.join_code;
    new.created_at := old.created_at;
    if new.case_id is distinct from old.case_id and not (
      new.case_id in ('case1', 'case2')
      and exists (select 1 from public.registration_settings where id and cases_published)
    ) then
      raise exception 'not_eligible';
    end if;
    new.description := nullif(btrim(new.description), '');
    new.needed_roles := array(
      select r from unnest(array['backend', 'frontend', 'ml', 'design', 'pm']) with ordinality as u(r, pos)
      where r = any(coalesce(new.needed_roles, '{}')) order by pos
    );
  end if;
  return new;
end;
$$;

drop trigger if exists trg_team_update_guard on public.teams;
create trigger trg_team_update_guard
  before update on public.teams
  for each row execute function public.enforce_team_update();

-- -----------------------------------------------------------------------------
-- 5. Team members
-- -----------------------------------------------------------------------------

-- At most 4 members, one team per person, changes by users only inside the registration window.
-- The team row lock serializes concurrent joins to the same team.
create or replace function public.enforce_team_max_members()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform 1 from public.teams where id = new.team_id for update;
  if not found then
    raise exception 'not_found';
  end if;

  if auth.uid() is not null and not public.is_admin() and not public.registration_window_open() then
    raise exception 'registration_closed';
  end if;

  if exists (select 1 from public.team_members where profile_id = new.profile_id) then
    raise exception 'already_in_team';
  end if;

  if (select count(*) from public.team_members where team_id = new.team_id) >= 4 then
    raise exception 'team_full';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_team_max_members on public.team_members;
create trigger trg_team_max_members
  before insert on public.team_members
  for each row execute function public.enforce_team_max_members();

-- After joining: the person stops looking for a team, their other pending requests and invitations
-- are cancelled; a full team stops looking for members and its pending requests are cancelled.
create or replace function public.on_team_member_added()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.profiles
  set looking_for_team = false
  where id = new.profile_id and looking_for_team;

  update public.team_join_requests
  set status = 'cancelled', responded_at = now()
  where profile_id = new.profile_id and status = 'pending';

  if (select count(*) from public.team_members where team_id = new.team_id) >= 4 then
    update public.teams
    set looking_for_members = false
    where id = new.team_id and looking_for_members;

    update public.team_join_requests
    set status = 'cancelled', responded_at = now()
    where team_id = new.team_id and status = 'pending';
  end if;

  return new;
end;
$$;

-- Users leave or remove members only inside the registration window; a captain cannot leave
-- while other members remain (the whole team is deleted by leave_team when the captain is alone).
create or replace function public.enforce_team_member_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    if not public.registration_window_open() then
      raise exception 'registration_closed';
    end if;
    if exists (select 1 from public.teams where id = old.team_id and captain_id = old.profile_id)
       and exists (
         select 1 from public.team_members
         where team_id = old.team_id and profile_id <> old.profile_id
       ) then
      raise exception 'not_eligible';
    end if;
  end if;
  return old;
end;
$$;

drop trigger if exists trg_team_member_delete_rules on public.team_members;
create trigger trg_team_member_delete_rules
  before delete on public.team_members
  for each row execute function public.enforce_team_member_delete();

-- Members are added by triggers and RPCs (team creation, join code, accepted requests).
drop policy if exists "team_members_insert_captain" on public.team_members;
drop policy if exists "team_members_insert_admin" on public.team_members;
create policy "team_members_insert_admin"
  on public.team_members for insert to authenticated
  with check (public.is_admin());

-- Joining by team UUID is replaced by join_team_by_code: team ids are visible in the catalog.
drop function if exists public.join_team_by_id(uuid, text);

-- -----------------------------------------------------------------------------
-- 6. Join requests and invitations
-- -----------------------------------------------------------------------------
create table if not exists public.team_join_requests (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('request', 'invite')),
  message text check (char_length(message) <= 300),
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'declined', 'cancelled')),
  created_at timestamptz not null default now(),
  responded_at timestamptz
);

create unique index if not exists team_join_requests_one_pending
  on public.team_join_requests (team_id, profile_id)
  where (status = 'pending');
create index if not exists idx_team_join_requests_profile
  on public.team_join_requests (profile_id, status);
create index if not exists idx_team_join_requests_team
  on public.team_join_requests (team_id, status);

alter table public.team_join_requests enable row level security;
revoke all on public.team_join_requests from public, anon, authenticated;
grant select on public.team_join_requests to authenticated;

drop policy if exists "team_join_requests_select_party_or_admin" on public.team_join_requests;
create policy "team_join_requests_select_party_or_admin"
  on public.team_join_requests for select to authenticated
  using (
    profile_id = auth.uid()
    or public.is_team_captain(team_id)
    or public.is_admin()
  );

-- Created after team_join_requests because the function body updates that table.
drop trigger if exists trg_team_member_added on public.team_members;
create trigger trg_team_member_added
  after insert on public.team_members
  for each row execute function public.on_team_member_added();

-- -----------------------------------------------------------------------------
-- 7. Community RPCs (signed-in users; every check happens inside)
-- Errors are exceptions whose message is one of: not_authenticated, registration_closed, team_full,
-- already_in_team, not_captain, not_found, duplicate_request, not_eligible.
-- -----------------------------------------------------------------------------

-- Current user as a participant (role participant or captain).
create or replace function public.community_caller()
returns public.profiles
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_profile public.profiles;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_profile from public.profiles where id = auth.uid();
  if not found or v_profile.role not in ('participant', 'captain') then
    raise exception 'not_eligible';
  end if;
  return v_profile;
end;
$$;

-- Whether the current user may see the name and public fields of p_target: own profile, admin,
-- public participant profile, teammate, or the two sides of a join request or invitation.
create or replace function public.can_view_profile(p_target uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null and (
    p_target = auth.uid()
    or public.is_admin()
    or exists (
      select 1 from public.profiles p
      where p.id = p_target and p.is_public and p.role in ('participant', 'captain')
    )
    or exists (
      select 1
      from public.team_members a
      join public.team_members b on b.team_id = a.team_id
      where a.profile_id = auth.uid() and b.profile_id = p_target
    )
    or exists (
      select 1
      from public.team_join_requests r
      join public.teams t on t.id = r.team_id
      where (t.captain_id = auth.uid() and r.profile_id = p_target)
         or (r.profile_id = auth.uid() and t.captain_id = p_target)
    )
  );
$$;

create or replace function public.list_people(
  p_query text default null,
  p_role text default null,
  p_city text default null,
  p_looking boolean default null,
  p_limit integer default 24,
  p_offset integer default 0
)
returns table (
  id uuid,
  full_name text,
  city text,
  school_or_university text,
  education_level text,
  grade smallint,
  course smallint,
  preferred_role text,
  skills text[],
  bio text,
  telegram text,
  github text,
  instagram text,
  looking_for_team boolean,
  team_id uuid,
  team_name text,
  total_count bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_query text := '%' || public.escape_like(left(nullif(btrim(p_query), ''), 100)) || '%';
  v_city text := '%' || public.escape_like(left(nullif(btrim(p_city), ''), 60)) || '%';
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  return query
  select
    pr.id, pr.full_name, pr.city, pr.school_or_university,
    coalesce(pr.education_level, 'school'), pr.grade, pr.course, pr.preferred_role,
    pr.skills, pr.bio, pr.telegram, pr.github, pr.instagram, pr.looking_for_team,
    tm.team_id, t.name, count(*) over ()
  from public.profiles pr
  left join public.team_members tm on tm.profile_id = pr.id
  left join public.teams t on t.id = tm.team_id
  where pr.is_public
    and pr.role in ('participant', 'captain')
    and (nullif(btrim(p_role), '') is null or pr.preferred_role = btrim(p_role))
    and (p_looking is null or pr.looking_for_team = p_looking)
    and (v_city is null or pr.city ilike v_city)
    and (
      v_query is null
      or pr.full_name ilike v_query
      or pr.school_or_university ilike v_query
      or pr.city ilike v_query
      or pr.bio ilike v_query
      or array_to_string(pr.skills, ' ') ilike v_query
    )
  order by pr.looking_for_team desc, pr.created_at desc, pr.id
  limit least(greatest(coalesce(p_limit, 24), 1), 100)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

create or replace function public.get_person(p_id uuid)
returns table (
  id uuid,
  full_name text,
  city text,
  school_or_university text,
  education_level text,
  grade smallint,
  course smallint,
  preferred_role text,
  skills text[],
  bio text,
  telegram text,
  github text,
  instagram text,
  looking_for_team boolean,
  team_id uuid,
  team_name text,
  is_public boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  if not exists (
    select 1 from public.profiles pr
    where pr.id = p_id
      and (pr.id = auth.uid() or pr.role in ('participant', 'captain'))
      and public.can_view_profile(pr.id)
  ) then
    raise exception 'not_found';
  end if;

  return query
  select
    pr.id, pr.full_name, pr.city, pr.school_or_university,
    coalesce(pr.education_level, 'school'), pr.grade, pr.course, pr.preferred_role,
    pr.skills, pr.bio, pr.telegram, pr.github, pr.instagram, pr.looking_for_team,
    tm.team_id, t.name, pr.is_public
  from public.profiles pr
  left join public.team_members tm on tm.profile_id = pr.id
  left join public.teams t on t.id = tm.team_id
  where pr.id = p_id;
end;
$$;

create or replace function public.list_teams(
  p_query text default null,
  p_looking boolean default null,
  p_role text default null,
  p_limit integer default 24,
  p_offset integer default 0
)
returns table (
  id uuid,
  name text,
  description text,
  case_id text,
  looking_for_members boolean,
  needed_roles text[],
  member_count integer,
  captain_id uuid,
  captain_name text,
  status text,
  created_at timestamptz,
  total_count bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_query text := '%' || public.escape_like(left(nullif(btrim(p_query), ''), 100)) || '%';
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  return query
  select
    t.id, t.name, t.description, t.case_id, t.looking_for_members, t.needed_roles,
    (select count(*)::integer from public.team_members m where m.team_id = t.id),
    t.captain_id,
    case when public.can_view_profile(t.captain_id) then cp.full_name end,
    t.status, t.created_at, count(*) over ()
  from public.teams t
  join public.profiles cp on cp.id = t.captain_id
  where (t.status <> 'rejected' or public.is_admin())
    and (p_looking is null or t.looking_for_members = p_looking)
    and (nullif(btrim(p_role), '') is null or btrim(p_role) = any(t.needed_roles))
    and (v_query is null or t.name ilike v_query or t.description ilike v_query)
  order by t.looking_for_members desc, t.created_at desc, t.id
  limit least(greatest(coalesce(p_limit, 24), 1), 100)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

create or replace function public.get_team_public(p_id uuid)
returns table (
  id uuid,
  name text,
  description text,
  case_id text,
  looking_for_members boolean,
  needed_roles text[],
  member_count integer,
  captain_id uuid,
  captain_name text,
  status text,
  created_at timestamptz,
  join_code text,
  is_member boolean,
  is_captain boolean,
  my_request jsonb,
  members jsonb
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  if not exists (
    select 1 from public.teams t
    where t.id = p_id
      and (t.status <> 'rejected' or public.is_admin() or public.is_team_member(t.id))
  ) then
    raise exception 'not_found';
  end if;

  return query
  select
    t.id, t.name, t.description, t.case_id, t.looking_for_members, t.needed_roles,
    (select count(*)::integer from public.team_members m where m.team_id = t.id),
    t.captain_id,
    case when public.can_view_profile(t.captain_id) then cp.full_name end,
    t.status, t.created_at,
    case when public.is_team_member(t.id) or public.is_admin() then t.join_code end,
    public.is_team_member(t.id),
    t.captain_id = v_uid,
    (
      select jsonb_build_object('id', r.id, 'kind', r.kind, 'status', r.status, 'created_at', r.created_at)
      from public.team_join_requests r
      where r.team_id = t.id and r.profile_id = v_uid and r.status = 'pending'
      limit 1
    ),
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', m.profile_id,
          'full_name', case when public.can_view_profile(m.profile_id) then mp.full_name end,
          'role_in_team', m.role_in_team,
          'is_captain', m.profile_id = t.captain_id
        )
        order by (m.profile_id = t.captain_id) desc, m.created_at, m.profile_id
      )
      from public.team_members m
      join public.profiles mp on mp.id = m.profile_id
      where m.team_id = t.id
    ), '[]'::jsonb)
  from public.teams t
  join public.profiles cp on cp.id = t.captain_id
  where t.id = p_id;
end;
$$;

create or replace function public.request_to_join(p_team_id uuid, p_message text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me public.profiles := public.community_caller();
  v_team public.teams;
  v_request public.team_join_requests;
begin
  if not public.registration_window_open() then
    raise exception 'registration_closed';
  end if;

  select * into v_team from public.teams where id = p_team_id for update;
  if not found or v_team.status = 'rejected' then
    raise exception 'not_found';
  end if;
  if exists (select 1 from public.team_members where profile_id = v_me.id) then
    raise exception 'already_in_team';
  end if;
  if (select count(*) from public.team_members where team_id = v_team.id) >= 4 then
    raise exception 'team_full';
  end if;
  if exists (
    select 1 from public.team_join_requests
    where team_id = v_team.id and profile_id = v_me.id and status = 'pending'
  ) then
    raise exception 'duplicate_request';
  end if;

  insert into public.team_join_requests (team_id, profile_id, kind, message)
  values (v_team.id, v_me.id, 'request', nullif(btrim(p_message), ''))
  returning * into v_request;

  return jsonb_build_object(
    'id', v_request.id, 'team_id', v_request.team_id, 'profile_id', v_request.profile_id,
    'kind', v_request.kind, 'status', v_request.status, 'created_at', v_request.created_at
  );
exception
  when unique_violation then
    raise exception 'duplicate_request';
end;
$$;

create or replace function public.invite_to_team(p_profile_id uuid, p_message text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me public.profiles := public.community_caller();
  v_team public.teams;
  v_request public.team_join_requests;
begin
  select * into v_team from public.teams where captain_id = v_me.id for update;
  if not found then
    raise exception 'not_captain';
  end if;
  if not public.registration_window_open() then
    raise exception 'registration_closed';
  end if;
  if not exists (
    select 1 from public.profiles
    where id = p_profile_id and role in ('participant', 'captain')
  ) or not public.can_view_profile(p_profile_id) then
    raise exception 'not_found';
  end if;
  if exists (select 1 from public.team_members where profile_id = p_profile_id) then
    raise exception 'already_in_team';
  end if;
  if (select count(*) from public.team_members where team_id = v_team.id) >= 4 then
    raise exception 'team_full';
  end if;
  if exists (
    select 1 from public.team_join_requests
    where team_id = v_team.id and profile_id = p_profile_id and status = 'pending'
  ) then
    raise exception 'duplicate_request';
  end if;

  insert into public.team_join_requests (team_id, profile_id, kind, message)
  values (v_team.id, p_profile_id, 'invite', nullif(btrim(p_message), ''))
  returning * into v_request;

  return jsonb_build_object(
    'id', v_request.id, 'team_id', v_request.team_id, 'profile_id', v_request.profile_id,
    'kind', v_request.kind, 'status', v_request.status, 'created_at', v_request.created_at
  );
exception
  when unique_violation then
    raise exception 'duplicate_request';
end;
$$;

-- The addressee answers: the captain for 'request', the invited person for 'invite'.
create or replace function public.respond_join_request(p_request_id uuid, p_accept boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_request public.team_join_requests;
  v_team public.teams;
  v_role text;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  select * into v_request from public.team_join_requests where id = p_request_id;
  if not found then
    raise exception 'not_found';
  end if;
  select * into v_team from public.teams where id = v_request.team_id for update;
  select * into v_request from public.team_join_requests where id = p_request_id for update;

  if v_team.captain_id is distinct from v_uid and v_request.profile_id is distinct from v_uid then
    raise exception 'not_found';
  end if;
  if v_request.kind = 'request' and v_team.captain_id is distinct from v_uid then
    raise exception 'not_captain';
  end if;
  if v_request.kind = 'invite' and v_request.profile_id is distinct from v_uid then
    raise exception 'not_eligible';
  end if;
  if v_request.status <> 'pending' then
    raise exception 'not_found';
  end if;

  if not coalesce(p_accept, false) then
    update public.team_join_requests
    set status = 'declined', responded_at = now()
    where id = v_request.id;
    return jsonb_build_object('id', v_request.id, 'team_id', v_team.id, 'status', 'declined');
  end if;

  if not public.registration_window_open() then
    raise exception 'registration_closed';
  end if;
  if exists (select 1 from public.team_members where profile_id = v_request.profile_id) then
    raise exception 'already_in_team';
  end if;
  if (select count(*) from public.team_members where team_id = v_team.id) >= 4 then
    raise exception 'team_full';
  end if;

  select case when preferred_role in ('backend', 'frontend', 'ml', 'design', 'pm')
              then preferred_role else 'backend' end
  into v_role
  from public.profiles where id = v_request.profile_id;

  update public.team_join_requests
  set status = 'accepted', responded_at = now()
  where id = v_request.id;

  insert into public.team_members (team_id, profile_id, role_in_team)
  values (v_team.id, v_request.profile_id, coalesce(v_role, 'backend'));

  return jsonb_build_object('id', v_request.id, 'team_id', v_team.id, 'status', 'accepted');
exception
  when unique_violation then
    raise exception 'already_in_team';
end;
$$;

-- The author withdraws: the applicant for 'request', the captain for 'invite'.
create or replace function public.cancel_join_request(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_request public.team_join_requests;
  v_captain uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  select * into v_request from public.team_join_requests where id = p_request_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  select captain_id into v_captain from public.teams where id = v_request.team_id;

  if v_captain is distinct from v_uid and v_request.profile_id is distinct from v_uid then
    raise exception 'not_found';
  end if;
  if (v_request.kind = 'request' and v_request.profile_id is distinct from v_uid)
     or (v_request.kind = 'invite' and v_captain is distinct from v_uid) then
    raise exception 'not_eligible';
  end if;
  if v_request.status <> 'pending' then
    raise exception 'not_found';
  end if;

  update public.team_join_requests
  set status = 'cancelled', responded_at = now()
  where id = v_request.id;

  return jsonb_build_object('id', v_request.id, 'team_id', v_request.team_id, 'status', 'cancelled');
end;
$$;

-- Requests and invitations of the current user and of the team they captain.
-- direction: 'incoming' when the current user is expected to answer, otherwise 'outgoing'.
create or replace function public.list_my_requests()
returns table (
  id uuid,
  team_id uuid,
  team_name text,
  profile_id uuid,
  profile_name text,
  kind text,
  direction text,
  message text,
  status text,
  created_at timestamptz,
  responded_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  return query
  select
    r.id, r.team_id, t.name, r.profile_id, p.full_name, r.kind,
    case
      when r.profile_id = v_uid then case r.kind when 'invite' then 'incoming' else 'outgoing' end
      else case r.kind when 'request' then 'incoming' else 'outgoing' end
    end,
    r.message, r.status, r.created_at, r.responded_at
  from public.team_join_requests r
  join public.teams t on t.id = r.team_id
  join public.profiles p on p.id = r.profile_id
  where r.profile_id = v_uid or t.captain_id = v_uid
  order by (r.status = 'pending') desc, r.created_at desc, r.id
  limit 200;
end;
$$;

create or replace function public.join_team_by_code(p_code text, p_role text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me public.profiles := public.community_caller();
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_role text;
  v_team public.teams;
begin
  if not public.registration_window_open() then
    raise exception 'registration_closed';
  end if;

  v_role := coalesce(nullif(btrim(p_role), ''), v_me.preferred_role, 'backend');
  if v_role not in ('backend', 'frontend', 'ml', 'design', 'pm') then
    raise exception 'not_eligible';
  end if;

  if char_length(v_code) <> 6 then
    raise exception 'not_found';
  end if;
  select * into v_team from public.teams where join_code = v_code for update;
  if not found or v_team.status = 'rejected' then
    raise exception 'not_found';
  end if;
  if exists (select 1 from public.team_members where profile_id = v_me.id) then
    raise exception 'already_in_team';
  end if;
  if (select count(*) from public.team_members where team_id = v_team.id) >= 4 then
    raise exception 'team_full';
  end if;

  update public.team_join_requests
  set status = 'accepted', responded_at = now()
  where team_id = v_team.id and profile_id = v_me.id and status = 'pending';

  insert into public.team_members (team_id, profile_id, role_in_team)
  values (v_team.id, v_me.id, v_role);

  return jsonb_build_object('team_id', v_team.id, 'name', v_team.name, 'case_id', v_team.case_id);
exception
  when unique_violation then
    raise exception 'already_in_team';
end;
$$;

-- A member leaves; a captain can leave only alone, and then the team is deleted
-- (not when it already has a payment or a submission).
create or replace function public.leave_team()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_team public.teams;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  select t.* into v_team
  from public.team_members m
  join public.teams t on t.id = m.team_id
  where m.profile_id = v_uid;
  if not found then
    raise exception 'not_found';
  end if;
  if not public.registration_window_open() then
    raise exception 'registration_closed';
  end if;
  perform 1 from public.teams where id = v_team.id for update;

  if v_team.captain_id = v_uid then
    if exists (select 1 from public.team_members where team_id = v_team.id and profile_id <> v_uid)
       or exists (select 1 from public.payments where team_id = v_team.id)
       or exists (select 1 from public.submissions where team_id = v_team.id) then
      raise exception 'not_eligible';
    end if;
    delete from public.teams where id = v_team.id;
    update public.profiles set role = 'participant' where id = v_uid and role = 'captain';
    return jsonb_build_object('team_id', v_team.id, 'team_deleted', true);
  end if;

  delete from public.team_members where team_id = v_team.id and profile_id = v_uid;
  return jsonb_build_object('team_id', v_team.id, 'team_deleted', false);
end;
$$;

create or replace function public.remove_team_member(p_profile_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_team public.teams;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_team from public.teams where captain_id = v_uid for update;
  if not found then
    raise exception 'not_captain';
  end if;
  if not public.registration_window_open() then
    raise exception 'registration_closed';
  end if;
  if p_profile_id = v_uid then
    raise exception 'not_eligible';
  end if;

  delete from public.team_members where team_id = v_team.id and profile_id = p_profile_id;
  if not found then
    raise exception 'not_found';
  end if;
  return jsonb_build_object('team_id', v_team.id, 'profile_id', p_profile_id);
end;
$$;

-- Null arguments keep the current value. Unknown roles are ignored; a full team cannot look for members.
create or replace function public.update_team_profile(
  p_description text default null,
  p_looking boolean default null,
  p_needed_roles text[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_team public.teams;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_team from public.teams where captain_id = v_uid for update;
  if not found then
    raise exception 'not_captain';
  end if;

  update public.teams
  set description = case when p_description is null then description
                         else nullif(btrim(p_description), '') end,
      looking_for_members = case
        when p_looking is null then looking_for_members
        when p_looking and (select count(*) from public.team_members where team_id = v_team.id) >= 4 then false
        else p_looking end,
      needed_roles = case when p_needed_roles is null then needed_roles
        else array(
          select r from unnest(array['backend', 'frontend', 'ml', 'design', 'pm']) with ordinality as u(r, pos)
          where r = any(p_needed_roles) order by pos
        ) end
  where id = v_team.id
  returning * into v_team;

  return jsonb_build_object(
    'id', v_team.id, 'description', v_team.description,
    'looking_for_members', v_team.looking_for_members, 'needed_roles', to_jsonb(v_team.needed_roles)
  );
end;
$$;

create or replace function public.regenerate_join_code()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_team_id uuid;
  v_code text;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select id into v_team_id from public.teams where captain_id = v_uid for update;
  if not found then
    raise exception 'not_captain';
  end if;
  v_code := public.generate_join_code();
  update public.teams set join_code = v_code where id = v_team_id;
  return v_code;
end;
$$;

-- Counters for the landing page (anonymous visitors too). Only numbers, no personal data.
create or replace function public.public_stats()
returns table (participants bigint, teams bigint, looking_for_team bigint)
language sql
stable
security definer
set search_path = public
as $$
  select
    (select count(*) from public.profiles where role in ('participant', 'captain')),
    (select count(*) from public.teams where status <> 'rejected'),
    (select count(*) from public.profiles p
     where p.role in ('participant', 'captain') and p.looking_for_team
       and not exists (select 1 from public.team_members m where m.profile_id = p.id));
$$;

-- Lobby contact: Telegram nickname instead of the phone number.
drop function if exists public.get_lobby_post_contact(uuid);
create function public.get_lobby_post_contact(p_post_id uuid)
returns table (
  author_name text,
  telegram text,
  school_or_university text
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  return query
  select pr.full_name, pr.telegram, pr.school_or_university
  from public.lobby_posts lp
  join public.profiles pr on pr.id = lp.author_id
  where lp.id = p_post_id and lp.is_active = true;
end;
$$;

-- -----------------------------------------------------------------------------
-- 8. Function privileges: signed-in users only, except public_stats and pure helpers.
-- Supabase grants EXECUTE on new functions to anon by default, so revoke explicitly.
-- -----------------------------------------------------------------------------
revoke all on function public.community_caller() from public, anon, authenticated;
revoke all on function public.generate_join_code() from public, anon, authenticated;

revoke all on function public.can_view_profile(uuid) from public, anon;
revoke all on function public.list_people(text, text, text, boolean, integer, integer) from public, anon;
revoke all on function public.get_person(uuid) from public, anon;
revoke all on function public.list_teams(text, boolean, text, integer, integer) from public, anon;
revoke all on function public.get_team_public(uuid) from public, anon;
revoke all on function public.request_to_join(uuid, text) from public, anon;
revoke all on function public.invite_to_team(uuid, text) from public, anon;
revoke all on function public.respond_join_request(uuid, boolean) from public, anon;
revoke all on function public.cancel_join_request(uuid) from public, anon;
revoke all on function public.list_my_requests() from public, anon;
revoke all on function public.join_team_by_code(text, text) from public, anon;
revoke all on function public.leave_team() from public, anon;
revoke all on function public.remove_team_member(uuid) from public, anon;
revoke all on function public.update_team_profile(text, boolean, text[]) from public, anon;
revoke all on function public.regenerate_join_code() from public, anon;
revoke all on function public.get_lobby_post_contact(uuid) from public, anon;
revoke all on function public.list_active_lobby_posts() from public, anon;
revoke all on function public.get_team_roster(uuid) from public, anon;
revoke all on function public.team_member_count(uuid) from public, anon;

grant execute on function public.can_view_profile(uuid) to authenticated;
grant execute on function public.list_people(text, text, text, boolean, integer, integer) to authenticated;
grant execute on function public.get_person(uuid) to authenticated;
grant execute on function public.list_teams(text, boolean, text, integer, integer) to authenticated;
grant execute on function public.get_team_public(uuid) to authenticated;
grant execute on function public.request_to_join(uuid, text) to authenticated;
grant execute on function public.invite_to_team(uuid, text) to authenticated;
grant execute on function public.respond_join_request(uuid, boolean) to authenticated;
grant execute on function public.cancel_join_request(uuid) to authenticated;
grant execute on function public.list_my_requests() to authenticated;
grant execute on function public.join_team_by_code(text, text) to authenticated;
grant execute on function public.leave_team() to authenticated;
grant execute on function public.remove_team_member(uuid) to authenticated;
grant execute on function public.update_team_profile(text, boolean, text[]) to authenticated;
grant execute on function public.regenerate_join_code() to authenticated;
grant execute on function public.get_lobby_post_contact(uuid) to authenticated;
grant execute on function public.list_active_lobby_posts() to authenticated;
grant execute on function public.get_team_roster(uuid) to authenticated;
grant execute on function public.team_member_count(uuid) to authenticated;

revoke all on function public.public_stats() from public;
grant execute on function public.public_stats() to anon, authenticated;

notify pgrst, 'reload schema';

commit;
