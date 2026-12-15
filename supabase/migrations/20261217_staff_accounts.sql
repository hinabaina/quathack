-- Staff accounts (round 12): jury members and organizers are adults and do not register through the
-- participant form, so their profiles may have no birth date, phone, school, grade or course.
--   * birth_date, phone and school_or_university are required only for participant/captain profiles
--     (a check constraint instead of NOT NULL); the existing value checks and the participant
--     triggers (age 13–18, education, registration window, phone format) stay as they are;
--   * new role 'staff': an organizer account without participant data and without jury rights.
--     A jury member without participant data gets it when the jury role is removed. Staff are not
--     listed in the catalogue and cannot join teams (community RPCs accept participant/captain only);
--   * admin_invite_judge(p_email, p_full_name, p_case_id): makes an existing auth account a jury
--     member and creates its profile when there is none. Accounts created in Supabase Dashboard
--     (Authentication -> Add user, without user metadata) get no profile from handle_new_auth_user,
--     and the site cannot create auth users without the service key, so an unknown email is
--     the error user_not_found;
--   * becoming a jury member cancels the person's pending team requests and invitations.
-- Idempotent; runs after 20261215_community.sql and 20261216_judging.sql.
-- New error codes: invalid_email, invalid_name, user_not_found.
begin;

-- -----------------------------------------------------------------------------
-- 1. Profiles: participant fields are required only for participants
-- -----------------------------------------------------------------------------
alter table public.profiles alter column birth_date drop not null;
alter table public.profiles alter column phone drop not null;
alter table public.profiles alter column school_or_university drop not null;

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('participant', 'captain', 'judge', 'admin', 'staff'));

alter table public.profiles drop constraint if exists profiles_participant_fields_check;
-- NOT VALID: when the chain is re-run, rows allowed by later migrations (imported profiles from
-- 20261218_form_import.sql) are not re-checked here; 20261218 recreates the constraint validated.
alter table public.profiles add constraint profiles_participant_fields_check
  check (
    role not in ('participant', 'captain')
    or (birth_date is not null and phone is not null and school_or_university is not null)
  ) not valid;

-- -----------------------------------------------------------------------------
-- 2. Jury assignment
-- -----------------------------------------------------------------------------

-- Makes an existing auth account (found by email, case-insensitive) a jury member for one case
-- (p_case_id) or for all cases (null). Creates the profile when the account has none; the name is
-- p_full_name, or the part of the email before @. An existing profile keeps its data, and its
-- name changes only when p_full_name is given. Admins and team members cannot become jury members.
create or replace function public.admin_invite_judge(
  p_email text,
  p_full_name text default null,
  p_case_id text default null
)
returns table (id uuid, email text, full_name text, role text, judge_case_id text, created boolean)
language plpgsql
volatile
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_name text := nullif(btrim(regexp_replace(coalesce(p_full_name, ''), '\s+', ' ', 'g')), '');
  v_case text := nullif(btrim(coalesce(p_case_id, '')), '');
  v_user_id uuid;
  v_user_email text;
  v_role text;
  v_created boolean := false;
begin
  perform public.judging_require_admin();
  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'invalid_email';
  end if;
  if v_name is not null and char_length(v_name) not between 2 and 100 then
    raise exception 'invalid_name';
  end if;
  if v_case is not null and v_case not in ('case1', 'case2', 'olzha', 'alur') then
    raise exception 'invalid_case';
  end if;

  select u.id, u.email::text into v_user_id, v_user_email
  from auth.users u
  where lower(u.email) = v_email
  order by u.created_at
  limit 1;
  if v_user_id is null then
    raise exception 'user_not_found';
  end if;

  select pr.role into v_role from public.profiles pr where pr.id = v_user_id for update;
  if found then
    if v_role = 'admin' then
      raise exception 'not_eligible';
    end if;
    if exists (select 1 from public.team_members m where m.profile_id = v_user_id)
       or exists (select 1 from public.teams t where t.captain_id = v_user_id) then
      raise exception 'already_in_team';
    end if;
    update public.profiles pr
    set role = 'judge', judge_case_id = v_case, full_name = coalesce(v_name, pr.full_name)
    where pr.id = v_user_id;
  else
    if v_name is null then
      v_name := split_part(v_user_email, '@', 1);
      if char_length(v_name) < 2 then
        v_name := v_user_email;
      end if;
      v_name := left(v_name, 100);
    end if;
    insert into public.profiles (id, full_name, role, judge_case_id, is_public)
    values (v_user_id, v_name, 'judge', v_case, false);
    v_created := true;
  end if;

  update public.team_join_requests r
  set status = 'cancelled', responded_at = now()
  where r.profile_id = v_user_id and r.status = 'pending';

  return query
  select pr.id, v_user_email, pr.full_name, pr.role, pr.judge_case_id, v_created
  from public.profiles pr
  where pr.id = v_user_id;
end;
$$;

-- Same checks as in 20261216_judging.sql; also cancels the person's pending team requests.
create or replace function public.admin_set_judge(p_profile_id uuid, p_case_id text default null)
returns table (id uuid, full_name text, role text, judge_case_id text)
language plpgsql
volatile
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_role text;
begin
  perform public.judging_require_admin();
  if p_case_id is not null and p_case_id not in ('case1', 'case2', 'olzha', 'alur') then
    raise exception 'invalid_case';
  end if;
  select pr.role into v_role from public.profiles pr where pr.id = p_profile_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_role = 'admin' then
    raise exception 'not_eligible';
  end if;
  if exists (select 1 from public.team_members m where m.profile_id = p_profile_id)
     or exists (select 1 from public.teams t where t.captain_id = p_profile_id) then
    raise exception 'already_in_team';
  end if;

  update public.profiles pr
  set role = 'judge', judge_case_id = p_case_id
  where pr.id = p_profile_id;

  update public.team_join_requests r
  set status = 'cancelled', responded_at = now()
  where r.profile_id = p_profile_id and r.status = 'pending';

  return query
  select pr.id, pr.full_name, pr.role, pr.judge_case_id from public.profiles pr where pr.id = p_profile_id;
end;
$$;

-- Removes the jury role. A profile with participant data becomes a participant again, a staff
-- account without it becomes 'staff'. Saved score sheets stay in the results.
create or replace function public.admin_unset_judge(p_profile_id uuid)
returns table (id uuid, full_name text, role text, judge_case_id text)
language plpgsql
volatile
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  perform public.judging_require_admin();
  if not exists (select 1 from public.profiles pr where pr.id = p_profile_id and pr.role = 'judge') then
    raise exception 'not_found';
  end if;

  update public.profiles pr
  set role = case
        when pr.birth_date is not null and pr.phone is not null and pr.school_or_university is not null
          then 'participant'
        else 'staff'
      end,
      judge_case_id = null
  where pr.id = p_profile_id;

  return query
  select pr.id, pr.full_name, pr.role, pr.judge_case_id from public.profiles pr where pr.id = p_profile_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- 3. Function privileges. Supabase grants EXECUTE on new functions to anon by default.
-- -----------------------------------------------------------------------------
revoke all on function public.admin_invite_judge(text, text, text) from public, anon;
revoke all on function public.admin_set_judge(uuid, text) from public, anon;
revoke all on function public.admin_unset_judge(uuid) from public, anon;
grant execute on function public.admin_invite_judge(text, text, text) to authenticated;
grant execute on function public.admin_set_judge(uuid, text) to authenticated;
grant execute on function public.admin_unset_judge(uuid) to authenticated;

commit;

notify pgrst, 'reload schema';
