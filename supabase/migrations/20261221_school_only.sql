-- Round 15, after 20261220_form_sync.sql. School grades determine eligibility.
-- Age on 2026-12-26 is a sanity check only. Do not revalidate legacy education
-- when a participant edits unrelated fields or becomes a captain.
begin;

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
    elsif not isfinite(new.birth_date) or public.participant_age(new.birth_date) not between 8 and 25 then
      raise exception 'invalid_birth_date';
    end if;
  end if;

  if tg_op = 'INSERT'
     or new.education_level is distinct from old.education_level
     or new.grade is distinct from old.grade
     or new.course is distinct from old.course then
    v_imported_blank := tg_op = 'INSERT' and new.source = 'google_form'
      and new.education_level is null and new.grade is null and new.course is null;
    if not v_imported_blank then
      -- Keep grade-only signups compatible. The existing level constraint rejects unknown values.
      new.education_level := coalesce(new.education_level, 'school');
      if new.education_level in ('college', 'university') then
        raise exception 'education_not_allowed';
      end if;
      if new.grade is null or new.grade not between 7 and 12 then
        raise exception 'grade_required';
      end if;
      new.course := null;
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

alter table public.teams add column if not exists admin_notice text
  constraint teams_admin_notice_check check (char_length(admin_notice) <= 500);

-- Like enforce_team_update, run as the caller. RLS limits direct edits to
-- captains and admins. Server-side form sync must not dismiss a notice.
create or replace function public.enforce_team_notice()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user not in ('anon', 'authenticated') or public.is_admin() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.admin_notice := null;
    new.name := regexp_replace(new.name, '^\s+|\s+$', '', 'g');
    return new;
  end if;

  new.admin_notice := old.admin_notice;
  if new.name is not distinct from old.name then
    return new;
  end if;
  new.name := regexp_replace(new.name, '^\s+|\s+$', '', 'g');
  if new.name is distinct from old.name then
    if not public.registration_window_open() then
      raise exception 'registration_closed';
    end if;
    new.admin_notice := null;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_team_notice on public.teams;
create trigger trg_team_notice
  before insert or update of name, admin_notice on public.teams
  for each row execute function public.enforce_team_notice();

-- A table-level grant overrides column restrictions. The cabinet reads
-- the code through get_team_public, which checks team membership.
revoke select on public.teams from authenticated;
grant select (
  id, name, case_id, captain_id, status, created_at, description,
  looking_for_members, needed_roles, source, final_attendance, admin_notice
) on public.teams to authenticated;

notify pgrst, 'reload schema';
commit;
