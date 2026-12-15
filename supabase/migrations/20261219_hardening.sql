-- Hardening after the independent audit (round 13):
--   * teams: users cannot set created_at (it decides the fee), source or final_attendance on insert,
--     nor change them later; the case cannot change after the project is submitted;
--   * profiles: consent_at is set by the server at registration and users cannot rewrite it;
--   * jury results: a rejected team keeps its score sheets but takes no place in the ranking;
--   * submissions: changing any project link resets the organizer's link verification;
--   * receipts: a receipt referenced by a confirmed payment cannot be replaced or deleted;
--   * closed profiles are visible to the other side of a join request only while it is pending;
--   * API roles: no TRUNCATE on app tables, no direct DELETE on team_members (leave_team and
--     remove_team_member RPCs do it), anon cannot call team_fee_required;
--   * admins can add, fix and remove expected team members.
-- Idempotent; runs after 20261218_form_import.sql.

begin;

-- -----------------------------------------------------------------------------
-- 1. Teams
-- -----------------------------------------------------------------------------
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
    -- Server-controlled fields: the fee depends on created_at.
    new.created_at := now();
    new.source := 'site';
    new.final_attendance := null;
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
    new.source := old.source;
    new.final_attendance := old.final_attendance;
    if new.case_id is distinct from old.case_id then
      if not (
        new.case_id in ('case1', 'case2')
        and exists (select 1 from public.registration_settings where id and cases_published)
      ) then
        raise exception 'not_eligible';
      end if;
      -- The submitted project is judged within its case.
      if exists (select 1 from public.submissions where team_id = old.id) then
        raise exception 'not_eligible';
      end if;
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

-- -----------------------------------------------------------------------------
-- 2. Consent: server time at registration, locked afterwards
-- -----------------------------------------------------------------------------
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
      -- The form sends its own time; the record keeps the server time of the consent.
      case when nullif(v_meta->>'consent_at', '') is not null then now() end
    );
  end if;
  return new;
end;
$$;

create or replace function public.enforce_profile_locked_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    new.consent_at := old.consent_at;
    new.created_at := old.created_at;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_profiles_locked_fields on public.profiles;
create trigger trg_profiles_locked_fields
  before update on public.profiles
  for each row execute function public.enforce_profile_locked_fields();

-- -----------------------------------------------------------------------------
-- 3. Jury results: rejected teams take no place
-- -----------------------------------------------------------------------------
create or replace function public.judging_results(p_round text)
returns table (
  team_id uuid,
  team_name text,
  case_id text,
  team_status text,
  scores_count integer,
  avg_functionality numeric,
  avg_value numeric,
  avg_presentation numeric,
  avg_innovation numeric,
  avg_uiux numeric,
  total numeric,
  place_in_case integer
)
language sql
stable
security definer
set search_path = public
as $$
  with round_teams as (
    select t.id, t.name, t.case_id, t.status
    from public.teams t
    where public.judging_team_eligible(t.id, p_round)
       or exists (select 1 from public.judge_scores s where s.team_id = t.id and s.round = p_round)
  ),
  agg as (
    select
      rt.id, rt.name, rt.case_id, rt.status,
      count(s.id)::integer as n,
      avg(s.score_functionality) as af,
      avg(s.score_value) as av,
      avg(s.score_presentation) as ap,
      avg(s.score_innovation) as ai,
      avg(s.score_uiux) as au
    from round_teams rt
    left join public.judge_scores s on s.team_id = rt.id and s.round = p_round
    group by rt.id, rt.name, rt.case_id, rt.status
  ),
  ranked as (
    select
      agg.*,
      agg.n > 0 and agg.status <> 'rejected' as ranked_team,
      agg.af + agg.av + agg.ap + agg.ai + agg.au as sum_avg,
      rank() over (
        partition by agg.case_id, (agg.n > 0 and agg.status <> 'rejected')
        order by agg.af + agg.av + agg.ap + agg.ai + agg.au desc, agg.af desc, agg.av desc
      )::integer as rnk
    from agg
  )
  select
    r.id, r.name, r.case_id, r.status, r.n,
    round(r.af, 2), round(r.av, 2), round(r.ap, 2), round(r.ai, 2), round(r.au, 2),
    round(r.sum_avg, 2),
    case when r.ranked_team then r.rnk end
  from ranked r
  order by r.case_id nulls last, case when r.ranked_team then r.rnk end nulls last, r.name;
$$;

-- -----------------------------------------------------------------------------
-- 4. Submissions: a changed link needs a new verification
-- -----------------------------------------------------------------------------
create or replace function public.enforce_submission_rules()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  cnt integer;
begin
  new.updated_at := now();

  -- Captains cannot change the organizer's link verification fields.
  if auth.uid() is not null and not public.is_admin() then
    if tg_op = 'INSERT' then
      new.links_verified := false;
      new.verified_by := null;
      new.verified_at := null;
    elsif tg_op = 'UPDATE' then
      if new.repo_url is distinct from old.repo_url
         or new.video_url is distinct from old.video_url
         or new.pdf_url is distinct from old.pdf_url
         or new.demo_url is distinct from old.demo_url then
        new.links_verified := false;
        new.verified_by := null;
        new.verified_at := null;
      else
        new.links_verified := old.links_verified;
        new.verified_by := old.verified_by;
        new.verified_at := old.verified_at;
      end if;
    end if;

    -- A team needs 2–4 members to submit.
    cnt := public.team_member_count(new.team_id);
    if cnt < 2 or cnt > 4 then
      raise exception 'Для сдачи проекта в команде должно быть от 2 до 4 участников';
    end if;
  end if;

  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. Receipts referenced by a confirmed payment are frozen
-- -----------------------------------------------------------------------------
create or replace function public.receipt_is_confirmed(p_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.payments where receipt_path = p_name and status = 'confirmed');
$$;
revoke all on function public.receipt_is_confirmed(text) from public, anon;
grant execute on function public.receipt_is_confirmed(text) to authenticated;

drop policy if exists "receipts_update_captain" on storage.objects;
create policy "receipts_update_captain"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'receipts'
    and not public.receipt_is_confirmed(name)
    and case
      when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then public.is_team_captain(((storage.foldername(name))[1])::uuid)
      else false
    end
  )
  with check (
    bucket_id = 'receipts'
    and case
      when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then public.is_team_captain(((storage.foldername(name))[1])::uuid)
      else false
    end
  );

drop policy if exists "receipts_delete_captain" on storage.objects;
create policy "receipts_delete_captain"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'receipts'
    and not public.receipt_is_confirmed(name)
    and case
      when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then public.is_team_captain(((storage.foldername(name))[1])::uuid)
      else false
    end
  );

-- -----------------------------------------------------------------------------
-- 6. Closed profiles: visible to the other side only while the request is pending
-- -----------------------------------------------------------------------------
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
      where r.status = 'pending'
        and ((t.captain_id = auth.uid() and r.profile_id = p_target)
          or (r.profile_id = auth.uid() and t.captain_id = p_target))
    )
  );
$$;

-- -----------------------------------------------------------------------------
-- 7. API role privileges
-- -----------------------------------------------------------------------------
do $$
declare
  t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('revoke truncate on public.%I from anon, authenticated', t);
  end loop;
end
$$;
revoke delete on public.team_members from anon, authenticated;
revoke execute on function public.team_fee_required(uuid) from anon;

-- -----------------------------------------------------------------------------
-- 8. Admins maintain expected team members
-- -----------------------------------------------------------------------------
grant insert, update, delete on public.team_expected_members to authenticated;
drop policy if exists "team_expected_members_insert_admin" on public.team_expected_members;
create policy "team_expected_members_insert_admin"
  on public.team_expected_members for insert to authenticated with check (public.is_admin());
drop policy if exists "team_expected_members_update_admin" on public.team_expected_members;
create policy "team_expected_members_update_admin"
  on public.team_expected_members for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists "team_expected_members_delete_admin" on public.team_expected_members;
create policy "team_expected_members_delete_admin"
  on public.team_expected_members for delete to authenticated using (public.is_admin());

commit;

notify pgrst, 'reload schema';
