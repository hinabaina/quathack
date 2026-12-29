-- A member of the team chooses the case while the team has none: without a case the project cannot be
-- submitted, and the captain may be away. Changing a chosen case stays with the captain (enforce_team_update).
-- Idempotent; runs after 20270108_members_submit.sql.
begin;

create or replace function public.choose_team_case(p_case_id text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_case text;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if p_case_id is null or not public.case_selectable(p_case_id) or now() >= public.submission_deadline() then
    raise exception 'not_eligible';
  end if;
  -- "case_id is null" is checked again under the row lock: of two choices made at once only the first one counts.
  update public.teams t set case_id = p_case_id
  where t.case_id is null and t.status in ('draft', 'paid', 'submitted')
    and exists (select 1 from public.team_members m where m.team_id = t.id and m.profile_id = auth.uid())
  returning t.case_id into v_case;
  if v_case is null then
    raise exception 'not_eligible';
  end if;
  return v_case;
end;
$$;
comment on function public.choose_team_case(text) is 'Any member of a team without a case chooses it; a chosen case is changed only by the captain.';

revoke all on function public.choose_team_case(text) from public, anon;
grant execute on function public.choose_team_case(text) to authenticated;

commit;
