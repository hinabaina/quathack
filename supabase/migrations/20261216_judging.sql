-- QUATATHON 2027 jury scoring (round 12):
--   * judge_scores: one score sheet per (round, team, judge) on the 100-point scale
--     (functionality and technical complexity 30, practical value 25, presentation and jury Q&A 20,
--     innovation 15, UI/UX 10);
--   * judging_settings: per round, whether judges may save scores and whether teams may see results;
--   * judges: profiles.role = 'judge'; judge_case_id null means all cases, otherwise one case
--     ('case1', 'case2', or the legacy 'olzha', 'alur');
--   * every read and write goes through SECURITY DEFINER RPCs with checks inside; participants and
--     anonymous visitors cannot read score sheets.
-- Idempotent and independent of 20261215_community.sql: it can run before or after it, and again.
-- Errors are exceptions whose message is one of: not_authenticated, not_judge, not_admin, invalid_round,
-- judging_closed, not_found, not_assigned, not_eligible, out_of_range, comment_too_long, invalid_case,
-- already_in_team, results_not_published.
begin;

create extension if not exists pgcrypto;

-- -----------------------------------------------------------------------------
-- 1. Judges: null judge_case_id = judge for every case
-- -----------------------------------------------------------------------------
-- Same definition as in 20261215_community.sql, so the order of the two migrations does not matter.
alter table public.profiles drop constraint if exists profiles_judge_case_id_check;
alter table public.profiles add constraint profiles_judge_case_id_check
  check (judge_case_id is null or judge_case_id in ('case1', 'case2', 'olzha', 'alur'));

create or replace function public.is_judge_for_team(p_team_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles pr
    join public.teams t on t.id = p_team_id
    where pr.id = auth.uid()
      and pr.role = 'judge'
      and (pr.judge_case_id is null or pr.judge_case_id = t.case_id)
  );
$$;

-- -----------------------------------------------------------------------------
-- 2. Tables
-- -----------------------------------------------------------------------------
create table if not exists public.judging_settings (
  round text primary key check (round in ('online', 'final')),
  is_open boolean not null default false,
  results_published boolean not null default false,
  updated_at timestamptz not null default now()
);

insert into public.judging_settings (round) values ('online'), ('final')
on conflict (round) do nothing;

create table if not exists public.judge_scores (
  id uuid primary key default gen_random_uuid(),
  round text not null check (round in ('online', 'final')),
  team_id uuid not null references public.teams(id) on delete cascade,
  judge_id uuid not null references public.profiles(id) on delete cascade,
  score_functionality smallint not null check (score_functionality between 0 and 30),
  score_value smallint not null check (score_value between 0 and 25),
  score_presentation smallint not null check (score_presentation between 0 and 20),
  score_innovation smallint not null check (score_innovation between 0 and 15),
  score_uiux smallint not null check (score_uiux between 0 and 10),
  total smallint generated always as (
    score_functionality + score_value + score_presentation + score_innovation + score_uiux
  ) stored,
  comment text check (comment is null or char_length(comment) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (round, team_id, judge_id)
);

create index if not exists idx_judge_scores_team on public.judge_scores (team_id, round);
create index if not exists idx_judge_scores_judge on public.judge_scores (judge_id, round);

-- Supabase grants table privileges to anon and authenticated by default: start from nothing.
alter table public.judging_settings enable row level security;
alter table public.judge_scores enable row level security;
revoke all on public.judging_settings, public.judge_scores from public, anon, authenticated;
grant select on public.judging_settings, public.judge_scores to authenticated;

drop policy if exists "judging_settings_select_authenticated" on public.judging_settings;
create policy "judging_settings_select_authenticated"
  on public.judging_settings for select to authenticated
  using (true);

-- A judge reads only own sheets of currently assigned teams; admins read everything.
-- No insert/update/delete policies: writes go through judge_save_score only.
drop policy if exists "judge_scores_select_own_or_admin" on public.judge_scores;
create policy "judge_scores_select_own_or_admin"
  on public.judge_scores for select to authenticated
  using ((judge_id = auth.uid() and public.is_judge_for_team(team_id)) or public.is_admin());

-- -----------------------------------------------------------------------------
-- 3. Helpers (not callable through the API)
-- -----------------------------------------------------------------------------

-- Teams judged in a round: online — every team with a submission that is not rejected;
-- final — teams with status 'finalist'.
create or replace function public.judging_team_eligible(p_team_id uuid, p_round text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case p_round
    when 'online' then exists (
      select 1 from public.teams t
      join public.submissions s on s.team_id = t.id
      where t.id = p_team_id and t.status <> 'rejected'
    )
    when 'final' then exists (
      select 1 from public.teams t where t.id = p_team_id and t.status = 'finalist'
    )
    else false
  end;
$$;

-- Current user as a judge or an admin.
create or replace function public.judging_caller()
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
  if not found or v_profile.role not in ('judge', 'admin') then
    raise exception 'not_judge';
  end if;
  return v_profile;
end;
$$;

create or replace function public.judging_require_admin()
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_admin() then
    raise exception 'not_admin';
  end if;
end;
$$;

create or replace function public.judging_check_round(p_round text)
returns void
language plpgsql
immutable
as $$
begin
  if p_round is null or p_round not in ('online', 'final') then
    raise exception 'invalid_round';
  end if;
end;
$$;

-- Ranking of one round: averages per criterion over all judges, total = sum of the averages,
-- place inside the case (teams without a case form their own group). Ties are broken by the
-- functionality average, then by the practical value average; full ties share a place.
-- Teams in the round without scores are listed with null averages and no place.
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
      agg.af + agg.av + agg.ap + agg.ai + agg.au as sum_avg,
      rank() over (
        partition by agg.case_id, agg.n > 0
        order by agg.af + agg.av + agg.ap + agg.ai + agg.au desc, agg.af desc, agg.av desc
      )::integer as rnk
    from agg
  )
  select
    r.id, r.name, r.case_id, r.status, r.n,
    round(r.af, 2), round(r.av, 2), round(r.ap, 2), round(r.ai, 2), round(r.au, 2),
    round(r.sum_avg, 2),
    case when r.n > 0 then r.rnk end
  from ranked r
  order by r.case_id nulls last, case when r.n > 0 then r.rnk end nulls last, r.name;
$$;

-- -----------------------------------------------------------------------------
-- 4. Judge RPCs
-- -----------------------------------------------------------------------------

-- Teams assigned to the current judge in a round (admins: all teams of the round),
-- with submission links and the caller's own score sheet, if any.
create or replace function public.judge_list_teams(p_round text)
returns table (
  team_id uuid,
  team_name text,
  case_id text,
  team_status text,
  member_count integer,
  repo_url text,
  video_url text,
  pdf_url text,
  demo_url text,
  description text,
  submitted_at timestamptz,
  score_functionality smallint,
  score_value smallint,
  score_presentation smallint,
  score_innovation smallint,
  score_uiux smallint,
  total smallint,
  comment text,
  scored_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  perform public.judging_caller();
  perform public.judging_check_round(p_round);

  return query
  select
    t.id, t.name, t.case_id, t.status,
    (select count(*)::integer from public.team_members m where m.team_id = t.id),
    sub.repo_url, sub.video_url, sub.pdf_url, nullif(sub.demo_url, ''), sub.description, sub.submitted_at,
    js.score_functionality, js.score_value, js.score_presentation, js.score_innovation, js.score_uiux,
    js.total, js.comment, js.updated_at
  from public.teams t
  left join public.submissions sub on sub.team_id = t.id
  left join public.judge_scores js
    on js.team_id = t.id and js.round = p_round and js.judge_id = auth.uid()
  where public.judging_team_eligible(t.id, p_round)
    and (public.is_admin() or public.is_judge_for_team(t.id))
  order by t.case_id nulls last, t.name, t.id;
end;
$$;

-- Creates or updates the caller's score sheet for a team. Judging must be open for the round,
-- the team must be in the round and assigned to the judge, every score must be inside its range.
create or replace function public.judge_save_score(
  p_round text,
  p_team_id uuid,
  p_functionality integer,
  p_value integer,
  p_presentation integer,
  p_innovation integer,
  p_uiux integer,
  p_comment text default null
)
returns public.judge_scores
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_caller public.profiles;
  v_comment text := nullif(btrim(p_comment), '');
  v_row public.judge_scores;
begin
  v_caller := public.judging_caller();
  perform public.judging_check_round(p_round);

  if not exists (select 1 from public.judging_settings where round = p_round and is_open) then
    raise exception 'judging_closed';
  end if;
  if not exists (select 1 from public.teams where id = p_team_id) then
    raise exception 'not_found';
  end if;
  if not (v_caller.role = 'admin' or public.is_judge_for_team(p_team_id)) then
    raise exception 'not_assigned';
  end if;
  if not public.judging_team_eligible(p_team_id, p_round) then
    raise exception 'not_eligible';
  end if;
  if p_functionality is null or p_functionality not between 0 and 30
     or p_value is null or p_value not between 0 and 25
     or p_presentation is null or p_presentation not between 0 and 20
     or p_innovation is null or p_innovation not between 0 and 15
     or p_uiux is null or p_uiux not between 0 and 10 then
    raise exception 'out_of_range';
  end if;
  if char_length(v_comment) > 1000 then
    raise exception 'comment_too_long';
  end if;

  insert into public.judge_scores as js (
    round, team_id, judge_id, score_functionality, score_value, score_presentation,
    score_innovation, score_uiux, comment
  ) values (
    p_round, p_team_id, v_caller.id, p_functionality, p_value, p_presentation,
    p_innovation, p_uiux, v_comment
  )
  on conflict (round, team_id, judge_id) do update
    set score_functionality = excluded.score_functionality,
        score_value = excluded.score_value,
        score_presentation = excluded.score_presentation,
        score_innovation = excluded.score_innovation,
        score_uiux = excluded.score_uiux,
        comment = excluded.comment,
        updated_at = now()
  returning js.* into v_row;

  return v_row;
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. Admin RPCs
-- -----------------------------------------------------------------------------

create or replace function public.admin_results(p_round text)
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
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.judging_require_admin();
  perform public.judging_check_round(p_round);
  return query select * from public.judging_results(p_round);
end;
$$;

-- Every score sheet of a round with the judge's name, for the per-judge breakdown and CSV export.
create or replace function public.admin_round_scores(p_round text)
returns table (
  id uuid,
  team_id uuid,
  judge_id uuid,
  judge_name text,
  judge_case_id text,
  score_functionality smallint,
  score_value smallint,
  score_presentation smallint,
  score_innovation smallint,
  score_uiux smallint,
  total smallint,
  comment text,
  updated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  perform public.judging_require_admin();
  perform public.judging_check_round(p_round);
  return query
  select
    s.id, s.team_id, s.judge_id, pr.full_name, pr.judge_case_id,
    s.score_functionality, s.score_value, s.score_presentation, s.score_innovation, s.score_uiux,
    s.total, s.comment, s.updated_at
  from public.judge_scores s
  join public.profiles pr on pr.id = s.judge_id
  where s.round = p_round
  order by s.team_id, pr.full_name, s.judge_id;
end;
$$;

-- Opens or closes judging and publishes results for a round. Null keeps the current value.
create or replace function public.admin_set_judging(
  p_round text,
  p_is_open boolean default null,
  p_results_published boolean default null
)
returns public.judging_settings
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_row public.judging_settings;
begin
  perform public.judging_require_admin();
  perform public.judging_check_round(p_round);
  insert into public.judging_settings (round) values (p_round) on conflict (round) do nothing;
  update public.judging_settings
  set is_open = coalesce(p_is_open, is_open),
      results_published = coalesce(p_results_published, results_published),
      updated_at = now()
  where round = p_round
  returning * into v_row;
  return v_row;
end;
$$;

-- Judges and their assignments.
create or replace function public.admin_list_judges()
returns table (
  id uuid,
  full_name text,
  email text,
  judge_case_id text,
  online_scores integer,
  final_scores integer
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  perform public.judging_require_admin();
  return query
  select
    pr.id, pr.full_name, u.email::text, pr.judge_case_id,
    (select count(*)::integer from public.judge_scores s where s.judge_id = pr.id and s.round = 'online'),
    (select count(*)::integer from public.judge_scores s where s.judge_id = pr.id and s.round = 'final')
  from public.profiles pr
  left join auth.users u on u.id = pr.id
  where pr.role = 'judge'
  order by pr.full_name, pr.id;
end;
$$;

-- Finds an account by email (case-insensitive) for judge assignment. has_profile = false means
-- the account exists but has no profile row yet, so it cannot be made a judge from the site.
create or replace function public.admin_find_account(p_email text)
returns table (
  id uuid,
  email text,
  has_profile boolean,
  full_name text,
  role text,
  judge_case_id text,
  in_team boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  perform public.judging_require_admin();
  return query
  select
    u.id, u.email::text, pr.id is not null, pr.full_name, pr.role, pr.judge_case_id,
    exists (select 1 from public.team_members m where m.profile_id = u.id)
  from auth.users u
  left join public.profiles pr on pr.id = u.id
  where lower(u.email) = lower(btrim(p_email))
  limit 1;
end;
$$;

-- Makes a profile a judge for one case (p_case_id) or for all cases (null).
-- Admins and members of a team cannot become judges.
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

  return query
  select pr.id, pr.full_name, pr.role, pr.judge_case_id from public.profiles pr where pr.id = p_profile_id;
end;
$$;

-- Removes the judge role (the profile becomes a participant). Saved score sheets stay.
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
  set role = 'participant', judge_case_id = null
  where pr.id = p_profile_id;

  return query
  select pr.id, pr.full_name, pr.role, pr.judge_case_id from public.profiles pr where pr.id = p_profile_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- 6. Participant RPC: own team's result after publication (no judge names or comments)
-- -----------------------------------------------------------------------------
create or replace function public.my_team_results(p_round text)
returns table (
  team_id uuid,
  team_name text,
  case_id text,
  scores_count integer,
  avg_functionality numeric,
  avg_value numeric,
  avg_presentation numeric,
  avg_innovation numeric,
  avg_uiux numeric,
  total numeric,
  place_in_case integer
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
  perform public.judging_check_round(p_round);
  if not exists (select 1 from public.judging_settings where round = p_round and results_published) then
    raise exception 'results_not_published';
  end if;
  return query
  select
    r.team_id, r.team_name, r.case_id, r.scores_count,
    r.avg_functionality, r.avg_value, r.avg_presentation, r.avg_innovation, r.avg_uiux,
    r.total, r.place_in_case
  from public.judging_results(p_round) r
  where r.team_id in (select m.team_id from public.team_members m where m.profile_id = auth.uid());
end;
$$;

-- -----------------------------------------------------------------------------
-- 7. Function privileges. Supabase grants EXECUTE on new functions to anon by default.
-- -----------------------------------------------------------------------------
revoke all on function public.judging_team_eligible(uuid, text) from public, anon, authenticated;
revoke all on function public.judging_caller() from public, anon, authenticated;
revoke all on function public.judging_require_admin() from public, anon, authenticated;
revoke all on function public.judging_check_round(text) from public, anon, authenticated;
revoke all on function public.judging_results(text) from public, anon, authenticated;

revoke all on function public.judge_list_teams(text) from public, anon;
revoke all on function public.judge_save_score(text, uuid, integer, integer, integer, integer, integer, text)
  from public, anon;
revoke all on function public.admin_results(text) from public, anon;
revoke all on function public.admin_round_scores(text) from public, anon;
revoke all on function public.admin_set_judging(text, boolean, boolean) from public, anon;
revoke all on function public.admin_list_judges() from public, anon;
revoke all on function public.admin_find_account(text) from public, anon;
revoke all on function public.admin_set_judge(uuid, text) from public, anon;
revoke all on function public.admin_unset_judge(uuid) from public, anon;
revoke all on function public.my_team_results(text) from public, anon;

grant execute on function public.judge_list_teams(text) to authenticated;
grant execute on function public.judge_save_score(text, uuid, integer, integer, integer, integer, integer, text)
  to authenticated;
grant execute on function public.admin_results(text) to authenticated;
grant execute on function public.admin_round_scores(text) to authenticated;
grant execute on function public.admin_set_judging(text, boolean, boolean) to authenticated;
grant execute on function public.admin_list_judges() to authenticated;
grant execute on function public.admin_find_account(text) to authenticated;
grant execute on function public.admin_set_judge(uuid, text) to authenticated;
grant execute on function public.admin_unset_judge(uuid) to authenticated;
grant execute on function public.my_team_results(text) to authenticated;

commit;

notify pgrst, 'reload schema';
