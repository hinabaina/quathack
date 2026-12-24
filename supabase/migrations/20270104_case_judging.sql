-- Online stage: every case is judged by its own criteria. The final keeps the common 100-point scale.
--   * public.cases.requirements.criteria: [{ "id", "max", "bonus"? }], texts of the criteria are in content;
--   * judge_scores.scores: { criterion id: points } for every sheet; the five old columns are filled only
--     when the common scale is used, so earlier exports keep working;
--   * new dates: cases open on 27.12.2026 00:00, submissions close on 29.12.2026 23:59:59 (UTC+5).
-- Idempotent; runs after 20270103_cases.sql.
begin;

-- ---------------------------------------------------------------- 1. Dates
alter table public.registration_settings
  alter column submission_deadline set default '2026-12-29 23:59:59+05',
  alter column cases_publish_at set default '2026-12-27 00:00:00+05';

-- Only the previous announced dates are moved; a date set by an admin stays.
update public.registration_settings set submission_deadline = '2026-12-29 23:59:59+05'
where id and submission_deadline = '2026-12-28 23:59:59+05';
update public.registration_settings set cases_publish_at = '2026-12-27 00:00:00+05'
where id and cases_publish_at = '2026-12-26 00:00:00+05';

create or replace function public.submission_deadline()
returns timestamptz
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select submission_deadline from public.registration_settings where id),
    '2026-12-29 23:59:59+05'::timestamptz
  );
$$;

-- ---------------------------------------------------------------- 2. Score sheets
create or replace function public.scores_total(p_scores jsonb)
returns smallint
language sql
immutable
set search_path = pg_catalog
as $$
  select coalesce(sum(value::integer), 0)::smallint from jsonb_each_text(p_scores);
$$;

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'judge_scores' and column_name = 'scores'
  ) then
    alter table public.judge_scores add column scores jsonb;
    update public.judge_scores set scores = jsonb_build_object(
      'functionality', score_functionality, 'value', score_value, 'presentation', score_presentation,
      'innovation', score_innovation, 'uiux', score_uiux);
    alter table public.judge_scores
      alter column scores set not null,
      alter column score_functionality drop not null,
      alter column score_value drop not null,
      alter column score_presentation drop not null,
      alter column score_innovation drop not null,
      alter column score_uiux drop not null,
      drop column total;
    alter table public.judge_scores
      add column total smallint generated always as (public.scores_total(scores)) stored;
  end if;
end;
$$;

-- ---------------------------------------------------------------- 3. Which criteria apply
create or replace function public.judging_criteria(p_case_id text, p_round text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select requirements->'criteria' from public.cases
     where p_round = 'online' and id = p_case_id
       and jsonb_typeof(requirements->'criteria') = 'array' and jsonb_array_length(requirements->'criteria') > 0),
    '[{"id": "functionality", "max": 30}, {"id": "value", "max": 25}, {"id": "presentation", "max": 20},
      {"id": "innovation", "max": 15}, {"id": "uiux", "max": 10}]'::jsonb
  );
$$;

-- ---------------------------------------------------------------- 4. Saving a sheet
create or replace function public.judge_save_scores(
  p_round text,
  p_team_id uuid,
  p_scores jsonb,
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
  v_criteria jsonb;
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

  -- Exactly the criteria of the team's case, each a whole number inside its range.
  select public.judging_criteria(case_id, p_round) into v_criteria from public.teams where id = p_team_id;
  if p_scores is null or jsonb_typeof(p_scores) <> 'object'
     or (select count(*) from jsonb_object_keys(p_scores)) <> jsonb_array_length(v_criteria)
     or exists (
       select 1 from jsonb_array_elements(v_criteria) as c
       where case
         when coalesce(p_scores->>(c->>'id'), '') ~ '^\d{1,3}$'
           then (p_scores->>(c->>'id'))::integer > (c->>'max')::integer
         else true
       end
     ) then
    raise exception 'out_of_range';
  end if;
  if char_length(v_comment) > 1000 then
    raise exception 'comment_too_long';
  end if;

  insert into public.judge_scores as js (
    round, team_id, judge_id, scores, score_functionality, score_value, score_presentation,
    score_innovation, score_uiux, comment
  )
  select p_round, p_team_id, v_caller.id, p_scores,
         x.functionality, x.value, x.presentation,
         -- The old columns describe only the common scale: a case may have a criterion with the same id.
         x.innovation, x.uiux, v_comment
  from (select 1) as one
  left join lateral (
    select (p_scores->>'functionality')::smallint as functionality, (p_scores->>'value')::smallint as value,
           (p_scores->>'presentation')::smallint as presentation, (p_scores->>'innovation')::smallint as innovation,
           (p_scores->>'uiux')::smallint as uiux
    where p_scores ?& array['functionality', 'value', 'presentation', 'innovation', 'uiux']
  ) as x on true
  on conflict (round, team_id, judge_id) do update
    set scores = excluded.scores,
        score_functionality = excluded.score_functionality,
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

-- Kept for pages opened before this update; refuses teams judged by the criteria of their case.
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
language sql
volatile
security definer
set search_path = public
as $$
  select public.judge_save_scores(p_round, p_team_id, jsonb_build_object(
    'functionality', p_functionality, 'value', p_value, 'presentation', p_presentation,
    'innovation', p_innovation, 'uiux', p_uiux), p_comment);
$$;

-- ---------------------------------------------------------------- 5. Ranking
-- The functions of 20261216_judging.sql keep their result columns, so earlier migrations can run again.
-- Total = average of the judges' totals. Ties are broken by the first, then by the second criterion
-- of the scale used for the team (the two heaviest ones); full ties share a place.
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
    select t.id, t.name, t.case_id, t.status, public.judging_criteria(t.case_id, p_round) as criteria
    from public.teams t
    where public.judging_team_eligible(t.id, p_round)
       or exists (select 1 from public.judge_scores s where s.team_id = t.id and s.round = p_round)
  ),
  agg as (
    select
      rt.id, rt.name, rt.case_id, rt.status, rt.criteria,
      count(s.id)::integer as n,
      avg(s.score_functionality) as af,
      avg(s.score_value) as av,
      avg(s.score_presentation) as ap,
      avg(s.score_innovation) as ai,
      avg(s.score_uiux) as au,
      avg(s.total) as sum_avg,
      avg((s.scores->>(rt.criteria->0->>'id'))::numeric) as tie1,
      avg((s.scores->>(rt.criteria->1->>'id'))::numeric) as tie2
    from round_teams rt
    left join public.judge_scores s on s.team_id = rt.id and s.round = p_round
    group by rt.id, rt.name, rt.case_id, rt.status, rt.criteria
  ),
  ranked as (
    select
      agg.*,
      agg.n > 0 and agg.status <> 'rejected' as ranked_team,
      rank() over (
        partition by agg.case_id, (agg.n > 0 and agg.status <> 'rejected')
        order by agg.sum_avg desc, agg.tie1 desc, agg.tie2 desc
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

-- ---------------------------------------------------------------- 6. Lists with the scores per criterion
create or replace function public.judge_teams(p_round text)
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
  total smallint,
  comment text,
  scored_at timestamptz,
  scores jsonb,
  criteria jsonb
)
language sql
stable
security definer
set search_path = public
as $$
  -- judge_list_teams checks the caller and returns only the assigned teams.
  select l.team_id, l.team_name, l.case_id, l.team_status, l.member_count, l.repo_url, l.video_url, l.pdf_url,
         l.demo_url, l.description, l.submitted_at, l.total, l.comment, l.scored_at,
         js.scores, public.judging_criteria(l.case_id, p_round)
  from public.judge_list_teams(p_round) l
  left join public.judge_scores js on js.team_id = l.team_id and js.round = p_round and js.judge_id = auth.uid()
  order by l.case_id nulls last, l.team_name, l.team_id;
$$;

create or replace function public.admin_team_results(p_round text)
returns table (
  team_id uuid,
  team_name text,
  case_id text,
  team_status text,
  scores_count integer,
  total numeric,
  place_in_case integer,
  averages jsonb
)
language sql
stable
security definer
set search_path = public
as $$
  -- admin_results checks that the caller is an admin.
  select r.team_id, r.team_name, r.case_id, r.team_status, r.scores_count, r.total, r.place_in_case,
         (select jsonb_object_agg(v.id, v.points) from (
            select e.key as id, round(avg(e.value::numeric), 2) as points
            from public.judge_scores s, jsonb_each_text(s.scores) as e
            where s.team_id = r.team_id and s.round = p_round
            group by e.key) as v)
  from public.admin_results(p_round) r
  order by r.case_id nulls last, r.place_in_case nulls last, r.team_name;
$$;

create or replace function public.admin_score_sheets(p_round text)
returns table (
  id uuid,
  team_id uuid,
  judge_id uuid,
  judge_name text,
  judge_case_id text,
  total smallint,
  comment text,
  updated_at timestamptz,
  scores jsonb
)
language sql
stable
security definer
set search_path = public
as $$
  select r.id, r.team_id, r.judge_id, r.judge_name, r.judge_case_id, r.total, r.comment, r.updated_at, s.scores
  from public.admin_round_scores(p_round) r
  join public.judge_scores s on s.id = r.id
  order by r.team_id, r.judge_name, r.judge_id;
$$;

-- ---------------------------------------------------------------- 7. Privileges
revoke all on function public.scores_total(jsonb) from public, anon, authenticated;
revoke all on function public.judging_criteria(text, text) from public, anon, authenticated;
revoke all on function public.judge_save_scores(text, uuid, jsonb, text) from public, anon;
revoke all on function public.judge_teams(text) from public, anon;
revoke all on function public.admin_team_results(text) from public, anon;
revoke all on function public.admin_score_sheets(text) from public, anon;
grant execute on function public.judge_save_scores(text, uuid, jsonb, text) to authenticated;
grant execute on function public.judge_teams(text) to authenticated;
grant execute on function public.admin_team_results(text) to authenticated;
grant execute on function public.admin_score_sheets(text) to authenticated;

notify pgrst, 'reload schema';
commit;
