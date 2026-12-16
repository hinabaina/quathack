-- Login emails of participants for the admin registrations search (profiles has no email column;
-- the address lives in auth.users). Admins only; organizers, judges and staff are not listed.
-- Idempotent; runs after the previous migrations.

begin;

create or replace function public.admin_participant_emails()
returns table (id uuid, email text)
language plpgsql
stable
security definer
set search_path = pg_catalog
as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  return query
  select p.id, u.email::text
  from public.profiles p
  join auth.users u on u.id = p.id
  where p.role in ('participant', 'captain');
end;
$$;

revoke all on function public.admin_participant_emails() from public, anon;
grant execute on function public.admin_participant_emails() to authenticated;

commit;

notify pgrst, 'reload schema';
