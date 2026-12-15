-- A project can be submitted only after the team has chosen a case (cases are published at the
-- start of the online stage). Without this, a team that submitted early could no longer choose
-- a case, because the case is locked once a submission exists (20261219_hardening.sql).
-- Admins are not limited. Idempotent; runs after the previous migrations.

begin;

create or replace function public.enforce_submission_case()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null and not public.is_admin()
     and not exists (select 1 from public.teams where id = new.team_id and case_id is not null) then
    raise exception 'case_required';
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_submission_case() from public, anon, authenticated;

drop trigger if exists trg_submissions_require_case on public.submissions;
create trigger trg_submissions_require_case
  before insert or update on public.submissions
  for each row execute function public.enforce_submission_case();

commit;

notify pgrst, 'reload schema';
