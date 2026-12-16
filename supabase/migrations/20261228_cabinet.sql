-- Compare imported names with the current roster without exposing private profile handles.
begin;

create or replace function public.roster_name_parts(p_name text)
returns text[]
language sql immutable strict
set search_path = pg_catalog
as $$
  select array_agg(word order by word)
  from regexp_split_to_table(replace(lower(p_name), 'ё', 'е'), '[[:space:]]+') as word
  where word <> '';
$$;

revoke all on function public.roster_name_parts(text) from public, anon, authenticated;

create or replace function public.pending_team_members(p_team_id uuid)
returns table (id uuid, full_name text, telegram text, school text)
language sql stable security definer
set search_path = pg_catalog
as $$
  select e.id, e.full_name, e.telegram, e.school
  from public.team_expected_members e
  where e.team_id = p_team_id
    and (public.is_admin() or public.is_team_member(p_team_id))
    and not exists (
      select 1
      from public.team_members m join public.profiles p on p.id = m.profile_id
      where m.team_id = e.team_id
        and (
          -- Both columns store bare handles (without @ or URL prefixes).
          lower(p.telegram) = lower(e.telegram)
          or public.roster_name_parts(p.full_name) = public.roster_name_parts(e.full_name)
        )
    )
  order by e.position;
$$;

revoke all on function public.pending_team_members(uuid) from public, anon;
grant execute on function public.pending_team_members(uuid) to authenticated;

-- Preserve the team protections from 20261219. A captain may fill an empty case on
-- a legacy submission once, after publication and before the submission deadline.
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
      if new.case_id is null or not (
        new.case_id in ('case1', 'case2')
        and exists (select 1 from public.registration_settings where id and cases_published)
      ) then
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

notify pgrst, 'reload schema';
commit;
