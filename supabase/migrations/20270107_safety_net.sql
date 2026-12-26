-- Safety net of the online stage. Nothing here limits participants or judges.
--   1. change_history: every version of submissions, score sheets, team choices and line-ups, so an overwritten
--      or deleted row can be restored;
--   2. repo_snapshots: the last commit of every submitted repository, read from the public commit feed every
--      half an hour and right after the deadline. It shows whether the code was changed after the deadline;
--   3. judge_submission_extras(): what the jury sees about it, and the data sources named by the team.
-- Both tables are closed to the API. Idempotent; runs after 20270106_team_creation_deadline.sql.
begin;

-- ---------------------------------------------------------------- 1. History
create table if not exists public.change_history (
  id bigint generated always as identity primary key,
  changed_at timestamptz not null default clock_timestamp(),
  table_name text not null,
  operation text not null,
  team_id uuid,
  actor uuid,
  old_row jsonb,
  new_row jsonb
);
create index if not exists change_history_team_idx on public.change_history (team_id, table_name, changed_at desc);
alter table public.change_history enable row level security;
revoke all on public.change_history from public, anon, authenticated, service_role;

create or replace function public.log_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
begin
  if v_old - 'updated_at' is not distinct from v_new - 'updated_at' then
    return null;
  end if;
  insert into public.change_history (table_name, operation, team_id, actor, old_row, new_row)
  values (tg_table_name, tg_op, coalesce(v_row->>'team_id', case when tg_table_name = 'teams' then v_row->>'id' end)::uuid,
          auth.uid(), v_old, v_new);
  return null;
exception when others then
  -- The journal must never stop a submission or a score from being saved.
  raise warning 'change_history: %', sqlerrm;
  return null;
end;
$$;
revoke all on function public.log_change() from public, anon, authenticated;

drop trigger if exists trg_zz_history on public.submissions;
create trigger trg_zz_history after insert or update or delete on public.submissions
  for each row execute function public.log_change();
drop trigger if exists trg_zz_history on public.judge_scores;
create trigger trg_zz_history after insert or update or delete on public.judge_scores
  for each row execute function public.log_change();
drop trigger if exists trg_zz_history on public.team_members;
create trigger trg_zz_history after insert or update or delete on public.team_members
  for each row execute function public.log_change();
drop trigger if exists trg_zz_history on public.teams;
create trigger trg_zz_history after update of case_id, status, captain_id, name or delete on public.teams
  for each row execute function public.log_change();
drop trigger if exists trg_zz_history on public.judging_settings;
create trigger trg_zz_history after update on public.judging_settings
  for each row execute function public.log_change();
drop trigger if exists trg_zz_history on public.registration_settings;
create trigger trg_zz_history after update on public.registration_settings
  for each row execute function public.log_change();

-- ---------------------------------------------------------------- 2. Commits of the repositories
create extension if not exists pg_net;

create table if not exists public.repo_snapshots (
  id bigint generated always as identity primary key,
  team_id uuid not null,
  repo_url text not null,
  taken_at timestamptz not null default now(),
  request_id bigint,
  http_status integer,
  commit_sha text,
  committed_at timestamptz,
  error text
);
create index if not exists repo_snapshots_team_idx on public.repo_snapshots (team_id, taken_at desc);
create index if not exists repo_snapshots_waiting_idx on public.repo_snapshots (request_id) where http_status is null;
alter table public.repo_snapshots enable row level security;
revoke all on public.repo_snapshots from public, anon, authenticated, service_role;

-- https://github.com/owner/repo or https://gitlab.com/group/repo without anything after it; null for other hosts.
create or replace function public.repo_home(p_url text)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when p_url ~* '^https://(www\.)?github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+' then
      'https://github.com/' || regexp_replace(substring(p_url from '(?i)github\.com/([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)'), '\.git$', '')
    when p_url ~* '^https://(www\.)?gitlab\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_./-]+' then
      'https://gitlab.com/' || regexp_replace(regexp_replace(substring(p_url from '(?i)gitlab\.com/([A-Za-z0-9_./-]+)'), '/-/.*$|/+$', ''), '\.git$', '')
  end;
$$;

create or replace function public.take_repo_snapshots()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deadline timestamptz := public.submission_deadline();
  v_pause interval := case when now() < public.submission_deadline() + interval '1 hour' then interval '25 minutes' else interval '6 hours' end;
  v_home text;
  v_count integer := 0;
  r record;
begin
  for r in
    select s.team_id, s.repo_url,
           (select max(x.taken_at) from public.repo_snapshots x where x.team_id = s.team_id and x.repo_url = s.repo_url and x.commit_sha is not null) as last_ok,
           (select max(x.taken_at) from public.repo_snapshots x where x.team_id = s.team_id and x.repo_url = s.repo_url) as last_try
    from public.submissions s
    order by 4 nulls first
  loop
    v_home := public.repo_home(r.repo_url);
    continue when v_home is null or r.last_try > now() - interval '4 minutes';
    -- A closed repository is asked again with the same pause, except in the first hour after the deadline.
    continue when greatest(r.last_ok, case when now() not between v_deadline and v_deadline + interval '1 hour' then r.last_try end) > now() - v_pause
      and not (now() >= v_deadline and r.last_ok < v_deadline);
    insert into public.repo_snapshots (team_id, repo_url, request_id)
    values (r.team_id, r.repo_url, net.http_get(
      url := v_home || case when v_home like 'https://gitlab.com/%' then '/-/commits/HEAD?format=atom' else '/commits.atom' end,
      timeout_milliseconds := 20000));
    v_count := v_count + 1;
    exit when v_count >= 60;
  end loop;
  return v_count;
end;
$$;

create or replace function public.collect_repo_snapshots()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  update public.repo_snapshots s
  set http_status = coalesce(a.status_code, 0),
      commit_sha = case when a.status_code = 200 then substring(a.content from '<entry>.*?[Cc]ommit/([0-9a-f]{40})') end,
      committed_at = case when a.status_code = 200 then substring(substr(a.content, position('<entry>' in a.content)) from '<updated>([0-9T:.Z+-]+)</updated>')::timestamptz end,
      error = left(a.error_msg, 200)
  from net._http_response a
  where a.id = s.request_id and s.http_status is null;
  get diagnostics v_count = row_count;
  update public.repo_snapshots set http_status = -1, error = 'no answer'
  where http_status is null and taken_at < now() - interval '15 minutes';
  return v_count;
end;
$$;
revoke all on function public.repo_home(text), public.take_repo_snapshots(), public.collect_repo_snapshots() from public, anon, authenticated;

-- ---------------------------------------------------------------- 3. For the jury and the organizers
-- judge_list_teams checks the caller and returns only the assigned teams (all of them for an admin).
create or replace function public.judge_submission_extras(p_round text)
returns table (
  team_id uuid,
  data_sources text,
  frozen_url text,
  frozen_commit_at timestamptz,
  changed_after_deadline boolean,
  repo_unavailable boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select l.team_id, s.data_sources,
         case when f.commit_sha is not null then public.repo_home(s.repo_url)
           || case when s.repo_url ~* 'gitlab\.com/' then '/-/tree/' else '/tree/' end || f.commit_sha end,
         f.committed_at,
         f.commit_sha is not null and (n.commit_sha is distinct from f.commit_sha or f.committed_at > d.deadline),
         coalesce(t.http_status in (404, 451), false)
  from public.judge_list_teams(p_round) l
  join public.submissions s on s.team_id = l.team_id
  cross join (select public.submission_deadline() as deadline) d
  -- The code at the deadline: the last answer received not later than 20 minutes after it.
  left join lateral (
    select x.commit_sha, x.committed_at from public.repo_snapshots x
    where now() >= d.deadline and x.team_id = s.team_id and x.repo_url = s.repo_url and x.commit_sha is not null
      and x.taken_at <= d.deadline + interval '20 minutes'
    -- A push in these minutes does not hide the version seen before the deadline.
    order by (x.committed_at <= d.deadline) desc nulls last, x.taken_at desc limit 1
  ) f on true
  left join lateral (
    select x.commit_sha from public.repo_snapshots x
    where x.team_id = s.team_id and x.repo_url = s.repo_url and x.commit_sha is not null
    order by x.taken_at desc limit 1
  ) n on true
  left join lateral (
    select x.http_status from public.repo_snapshots x
    where x.team_id = s.team_id and x.repo_url = s.repo_url and x.http_status is not null
    order by x.taken_at desc limit 1
  ) t on true;
$$;
revoke all on function public.judge_submission_extras(text) from public, anon;
grant execute on function public.judge_submission_extras(text) to authenticated;

commit;

-- ---------------------------------------------------------------- 4. Schedule
do $$
begin
  create extension if not exists pg_cron;
  perform cron.schedule('repo-snapshots-take', '*/5 * * * *', 'select public.take_repo_snapshots()');
  perform cron.schedule('repo-snapshots-collect', '* * * * *', 'select public.collect_repo_snapshots()');
  perform cron.schedule('cron-log-cleanup', '17 3 * * *', $job$delete from cron.job_run_details where end_time < now() - interval '3 days'$job$);
exception when others then
  raise notice 'pg_cron is not available here: %', sqlerrm;
end;
$$;

notify pgrst, 'reload schema';
