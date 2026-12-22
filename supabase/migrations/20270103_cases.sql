-- Online-stage cases, opened by the server clock, and automatic checks of submission links.
--   * registration_settings.cases_publish_at: from this moment participants see the cases and can choose
--     one; nobody has to press anything. cases_published = true still opens them earlier by hand;
--   * public.cases: texts, criteria and limits. The repository is public, so the content itself is loaded
--     straight into the database and is never committed before publication;
--   * storage bucket case-files: data files of the cases, closed until the same moment;
--   * public.submission_checks: reports of the check-submission Edge Function;
--   * a third case (case3) for teams and jury members.
-- Idempotent; runs after the previous migrations.
begin;

-- ---------------------------------------------------------------- 1. Publication time

-- The default applies once, when the column is added: a date changed later by an admin stays.
alter table public.registration_settings
  add column if not exists cases_publish_at timestamptz default '2026-12-26 00:00:00+05';

grant update (cases_publish_at) on public.registration_settings to authenticated;

create or replace function public.cases_are_published()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select cases_published or coalesce(now() >= cases_publish_at, false) from public.registration_settings where id),
    false
  );
$$;

revoke all on function public.cases_are_published() from public, anon;
grant execute on function public.cases_are_published() to authenticated, service_role;

-- ---------------------------------------------------------------- 2. Cases

create table if not exists public.cases (
  id text primary key check (id in ('case1', 'case2', 'case3')),
  position smallint not null default 1,
  is_active boolean not null default true,
  -- { ru: { title, partner, summary, tags, sections, criteria, deliverables, ... }, kz: ..., en: ... }
  content jsonb not null check (jsonb_typeof(content->'ru') = 'object'),
  -- Limits read by the automatic check: video_max_min, pdf_max_pages, repo_any, repo_data_folder, files
  requirements jsonb not null default '{}'::jsonb check (jsonb_typeof(requirements) = 'object'),
  updated_at timestamptz not null default now()
);

alter table public.cases enable row level security;
revoke all on public.cases from public, anon, authenticated;
grant select on public.cases to authenticated;
grant all on public.cases to service_role;

drop policy if exists "cases_select_published_or_admin" on public.cases;
create policy "cases_select_published_or_admin"
  on public.cases for select to authenticated
  using ((is_active and public.cases_are_published()) or public.is_admin());

-- Everything the cases page needs in one call. SECURITY INVOKER: the policy above decides which rows
-- are returned, so before publication participants get the date and an empty list.
create or replace function public.get_cases()
returns jsonb
language sql
stable
set search_path = public
as $$
  select jsonb_build_object(
    'published', public.cases_are_published(),
    'publish_at', (select cases_publish_at from public.registration_settings where id),
    'now', now(),
    'cases', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'content', c.content, 'requirements', c.requirements)
                       order by c.position, c.id)
      from public.cases c
      where c.is_active
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.get_cases() from public, anon;
grant execute on function public.get_cases() to authenticated;

create or replace function public.case_selectable(p_case_id text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.cases_are_published()
    and exists (select 1 from public.cases where id = p_case_id and is_active);
$$;

revoke all on function public.case_selectable(text) from public, anon;
grant execute on function public.case_selectable(text) to authenticated;

-- ---------------------------------------------------------------- 3. Case files

insert into storage.buckets (id, name, public, file_size_limit)
values ('case-files', 'case-files', false, 20971520)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

drop policy if exists "case_files_select_published_or_admin" on storage.objects;
create policy "case_files_select_published_or_admin"
  on storage.objects for select to authenticated
  using (bucket_id = 'case-files' and (public.cases_are_published() or public.is_admin()));

drop policy if exists "case_files_insert_admin" on storage.objects;
create policy "case_files_insert_admin"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'case-files' and public.is_admin());

drop policy if exists "case_files_update_admin" on storage.objects;
create policy "case_files_update_admin"
  on storage.objects for update to authenticated
  using (bucket_id = 'case-files' and public.is_admin())
  with check (bucket_id = 'case-files' and public.is_admin());

drop policy if exists "case_files_delete_admin" on storage.objects;
create policy "case_files_delete_admin"
  on storage.objects for delete to authenticated
  using (bucket_id = 'case-files' and public.is_admin());

-- ---------------------------------------------------------------- 4. Third case

alter table public.teams drop constraint if exists teams_case_id_check;
alter table public.teams add constraint teams_case_id_check
  check (case_id is null or case_id in ('case1', 'case2', 'case3', 'olzha', 'alur'));

alter table public.profiles drop constraint if exists profiles_judge_case_id_check;
alter table public.profiles add constraint profiles_judge_case_id_check
  check (judge_case_id is null or judge_case_id in ('case1', 'case2', 'case3', 'olzha', 'alur'));

-- Same as in 20270102_team_receipt_first.sql; the case check is now case_selectable().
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
    if new.case_id is not null and not public.case_selectable(new.case_id) then
      raise exception 'not_eligible';
    end if;
    -- Paid period: the receipt comes first (set only inside create_team_with_receipt for this team id).
    if exists (select 1 from public.registration_settings where id and now() > fee_free_until)
       and current_setting('quatathon.receipt_team', true) is distinct from new.id::text then
      raise exception 'receipt_required';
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

-- Same as in 20261228_cabinet.sql; the case check is now case_selectable().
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
      if new.case_id is null or not public.case_selectable(new.case_id) then
        raise exception 'not_eligible';
      end if;
      -- The submitted project is judged within its case.
      if (old.case_id is not null or now() >= public.submission_deadline())
         and exists (select 1 from public.submissions where team_id = old.id) then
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

-- Same as in 20261217_staff_accounts.sql with case3 allowed.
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
  if v_case is not null and v_case not in ('case1', 'case2', 'case3', 'olzha', 'alur') then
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
  if p_case_id is not null and p_case_id not in ('case1', 'case2', 'case3', 'olzha', 'alur') then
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

-- ---------------------------------------------------------------- 5. Automatic checks of submissions

-- One report per team, written only by the Edge Function (service role). links holds the addresses that
-- were checked: when the submission changes, the report no longer describes it.
create table if not exists public.submission_checks (
  team_id uuid primary key references public.teams(id) on delete cascade,
  started_at timestamptz not null default now(),
  checked_at timestamptz,
  links jsonb,
  report jsonb
);

alter table public.submission_checks enable row level security;
revoke all on public.submission_checks from public, anon, authenticated;
grant select on public.submission_checks to authenticated;
grant all on public.submission_checks to service_role;

drop policy if exists "submission_checks_select_team_admin_judge" on public.submission_checks;
create policy "submission_checks_select_team_admin_judge"
  on public.submission_checks for select to authenticated
  using (public.is_team_member(team_id) or public.is_admin() or public.is_judge_for_team(team_id));

-- Everything the check needs, in one call for the Edge Function. The service role has no rights on the
-- tables themselves. p_team_id is given only by organizers; a participant always gets the own team.
-- Returns { error } or { team_id, requirements, saved }. At most one check per team every second.
drop function if exists public.claim_submission_check(uuid);

create or replace function public.start_submission_check(p_user_id uuid, p_team_id uuid default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_team_id uuid := p_team_id;
  v_saved jsonb;
begin
  if p_team_id is not null then
    if not exists (select 1 from public.profiles where id = p_user_id and role = 'admin') then
      return jsonb_build_object('error', 'not_allowed');
    end if;
  else
    select team_id into v_team_id from public.team_members where profile_id = p_user_id;
    if v_team_id is null then
      return jsonb_build_object('error', 'no_team');
    end if;
  end if;

  select jsonb_build_object('repo_url', repo_url, 'video_url', video_url, 'pdf_url', pdf_url, 'demo_url', demo_url)
  into v_saved from public.submissions where team_id = v_team_id;
  if p_team_id is not null and v_saved is null then
    return jsonb_build_object('error', 'no_submission');
  end if;

  insert into public.submission_checks (team_id) values (v_team_id)
  on conflict (team_id) do update set started_at = now()
    where submission_checks.started_at < now() - interval '1 second';
  if not found then
    return jsonb_build_object('error', 'too_soon');
  end if;

  return jsonb_build_object(
    'team_id', v_team_id,
    'saved', v_saved,
    'requirements', coalesce(
      (select c.requirements from public.teams t join public.cases c on c.id = t.case_id where t.id = v_team_id),
      '{}'::jsonb)
  );
end;
$$;

revoke all on function public.start_submission_check(uuid, uuid) from public, anon, authenticated;
grant execute on function public.start_submission_check(uuid, uuid) to service_role;

notify pgrst, 'reload schema';
commit;
