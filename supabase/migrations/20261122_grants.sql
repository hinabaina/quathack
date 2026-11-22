begin;

-- Table privileges for the portal API. RLS policies decide which rows are accessible.
revoke select, insert, update, delete on
  public.profiles, public.teams, public.team_members, public.payments,
  public.submissions, public.lobby_posts, public.parental_consents, public.registration_settings
  from anon, authenticated;

grant select, insert, update on
  public.profiles, public.teams, public.payments, public.submissions, public.parental_consents
  to authenticated;
grant select, insert, delete on public.team_members to authenticated;
grant select, insert, update, delete on public.lobby_posts to authenticated;

grant select on public.registration_settings to anon, authenticated;
grant update (opens_at, closes_at) on public.registration_settings to authenticated;

notify pgrst, 'reload schema';

commit;
