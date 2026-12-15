-- Google Forms import (round 13) and optional preferred role.
--   * profiles.source: 'site' (registration form on the site) or 'google_form' (imported from the
--     Google Forms team application). Imported profiles may be created without birth date,
--     education, phone or preferred role; the owner completes them later in the cabinet, and from
--     then on the usual checks apply (age 13–18 on 2026-12-26, grade 7–12 / year 1–4, +7 phone);
--   * preferred_role is optional for everyone: registration requires only participation;
--   * teams.source and teams.final_attendance ('all' | 'part');
--   * team_expected_members: people named in the application who have no account yet
--     (name, Telegram, school, city). Team members and admins read them; only admins change them.
-- Idempotent; runs after 20261217_staff_accounts.sql.

begin;

-- -----------------------------------------------------------------------------
-- 1. Profile source and relaxed checks for imported profiles
-- -----------------------------------------------------------------------------
alter table public.profiles add column if not exists source text not null default 'site';
alter table public.profiles drop constraint if exists profiles_source_check;
alter table public.profiles add constraint profiles_source_check check (source in ('site', 'google_form'));

alter table public.profiles drop constraint if exists profiles_participant_fields_check;
alter table public.profiles add constraint profiles_participant_fields_check
  check (
    role not in ('participant', 'captain')
    or school_or_university is not null
    and (source = 'google_form' or (birth_date is not null and phone is not null))
  );

-- Normalizes public profile fields and checks age and education for participants.
-- Checks run on insert and only for the fields an update changes. Imported profiles may be
-- inserted without birth date and education; values that are present are always checked.
create or replace function public.enforce_profile_rules()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_level text;
  v_imported_blank boolean;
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

  -- Only the server (import) and admins set the source; users cannot switch it to skip checks.
  if tg_op = 'UPDATE' and new.source is distinct from old.source
     and auth.uid() is not null and not public.is_admin() then
    raise exception 'source_locked';
  end if;
  if tg_op = 'INSERT' and new.source = 'google_form'
     and auth.uid() is not null and not public.is_admin() then
    raise exception 'source_locked';
  end if;

  if new.looking_for_team and tg_op = 'UPDATE'
     and exists (select 1 from public.team_members where profile_id = new.id) then
    new.looking_for_team := false;
  end if;

  if new.role not in ('participant', 'captain') then
    return new;
  end if;

  if tg_op = 'INSERT' or new.birth_date is distinct from old.birth_date then
    if new.birth_date is null then
      if not (tg_op = 'INSERT' and new.source = 'google_form') then
        raise exception 'invalid_birth_date';
      end if;
    elsif public.participant_age(new.birth_date) not between 13 and 18 then
      raise exception 'age_out_of_range';
    end if;
  end if;

  if tg_op = 'INSERT'
     or new.education_level is distinct from old.education_level
     or new.grade is distinct from old.grade
     or new.course is distinct from old.course then
    v_imported_blank := tg_op = 'INSERT' and new.source = 'google_form'
      and new.education_level is null and new.grade is null and new.course is null;
    if not v_imported_blank then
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
  end if;

  -- A phone number the owner adds or changes later must be a Kazakhstan number.
  if tg_op = 'UPDATE' and new.phone is distinct from old.phone
     and (new.phone is null or new.phone !~ '^\+7\d{10}$') then
    raise exception 'invalid_phone';
  end if;

  return new;
end;
$$;

-- Registration-only checks. The preferred role is optional; imported profiles may have no phone.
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

  if new.phone is null and new.source = 'google_form' then
    null;
  elsif new.phone is null or new.phone !~ '^\+7\d{10}$' then
    raise exception 'invalid_phone';
  end if;

  if new.participation is null then
    raise exception 'participation_required';
  end if;
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- 2. Teams from the application
-- -----------------------------------------------------------------------------
alter table public.teams add column if not exists source text not null default 'site';
alter table public.teams drop constraint if exists teams_source_check;
alter table public.teams add constraint teams_source_check check (source in ('site', 'google_form'));
alter table public.teams add column if not exists final_attendance text;
alter table public.teams drop constraint if exists teams_final_attendance_check;
alter table public.teams add constraint teams_final_attendance_check
  check (final_attendance is null or final_attendance in ('all', 'part'));

create table if not exists public.team_expected_members (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  position smallint not null check (position between 2 and 4),
  full_name text not null check (char_length(btrim(full_name)) between 2 and 120),
  telegram text check (telegram is null or telegram ~ '^[A-Za-z0-9_]{3,32}$'),
  school text check (school is null or char_length(school) <= 200),
  city text check (city is null or char_length(city) <= 80),
  created_at timestamptz not null default now(),
  unique (team_id, position)
);
create index if not exists idx_team_expected_members_team on public.team_expected_members(team_id);

alter table public.team_expected_members enable row level security;
revoke all on public.team_expected_members from public, anon, authenticated;
grant select on public.team_expected_members to authenticated;

drop policy if exists "team_expected_members_select_member_or_admin" on public.team_expected_members;
create policy "team_expected_members_select_member_or_admin"
  on public.team_expected_members for select to authenticated
  using (public.is_admin() or public.is_team_member(team_id));

commit;

notify pgrst, 'reload schema';
