-- Published result of every judged team: place, total, points per criterion and one common comment of the jury.
--   * public.team_results is filled by the organizers after the jury has approved the ranking;
--   * nobody reads the table through the API: my_team_result returns only the caller's own team, and only
--     while judging_settings.results_published is true for the round;
--   * sheets and comments of single judges stay closed (regulations, 6.7).
-- Idempotent; runs after 20270109_members_choose_case.sql.
begin;

create table if not exists public.team_results (
  round text not null check (round in ('online', 'final')),
  team_id uuid not null references public.teams(id) on delete cascade,
  case_id text not null,
  place smallint not null check (place > 0),
  teams_count smallint not null,
  total numeric(5, 2) not null check (total between 0 and 100),
  scores jsonb not null check (jsonb_typeof(scores) = 'object'),
  feedback text not null check (char_length(feedback) between 1 and 3000),
  -- Equal total and equal first two criteria: the place was decided by comparing the works directly.
  compared boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (round, team_id),
  check (place <= teams_count)
);

alter table public.team_results enable row level security;
revoke all on public.team_results from public, anon, authenticated;

drop trigger if exists trg_zz_history on public.team_results;
create trigger trg_zz_history after insert or update or delete on public.team_results
  for each row execute function public.log_change();

create or replace function public.my_team_result(p_round text)
returns table (
  case_id text,
  place smallint,
  teams_count smallint,
  total numeric,
  scores jsonb,
  criteria jsonb,
  feedback text,
  compared boolean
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
  -- Not published yet and not judged look the same: no row.
  return query
  select r.case_id, r.place, r.teams_count, r.total, r.scores,
         public.judging_criteria(r.case_id, p_round), r.feedback, r.compared
  from public.team_results r
  join public.team_members m on m.team_id = r.team_id and m.profile_id = auth.uid()
  where r.round = p_round
    and exists (select 1 from public.judging_settings s where s.round = p_round and s.results_published);
end;
$$;

revoke all on function public.my_team_result(text) from public, anon;
grant execute on function public.my_team_result(text) to authenticated;

notify pgrst, 'reload schema';
commit;
