-- Any member of the team saves the submission of the online stage, not only the captain: the captain may be
-- away when the project is ready. The other rules stay as they are: the deadline, 2-4 members, a chosen case,
-- link verification only by organizers. Who saved what is kept in change_history (actor).
-- The case is still chosen by the captain. Idempotent; runs after 20270107_safety_net.sql.
begin;

drop policy if exists "submissions_insert_captain_before_deadline" on public.submissions;
drop policy if exists "submissions_insert_member_before_deadline" on public.submissions;
create policy "submissions_insert_member_before_deadline"
  on public.submissions for insert
  with check (
    public.is_team_member(team_id)
    and now() < public.submission_deadline()
  );

drop policy if exists "submissions_update_captain_before_deadline_or_admin" on public.submissions;
drop policy if exists "submissions_update_member_before_deadline_or_admin" on public.submissions;
create policy "submissions_update_member_before_deadline_or_admin"
  on public.submissions for update
  using (
    (public.is_team_member(team_id) and now() < public.submission_deadline())
    or public.is_admin()
  )
  with check (
    (public.is_team_member(team_id) and now() < public.submission_deadline())
    or public.is_admin()
  );

commit;
