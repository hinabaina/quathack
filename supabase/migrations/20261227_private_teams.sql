-- Team composition is confidential. A participant sees only people without a team in the catalog,
-- never other teams, their captains or rosters; members see their own team; admins see everything.
-- Pending join requests and invitations keep access to the team they concern.
-- Idempotent; runs after the previous migrations.

begin;

-- True when the profile belongs to a team (as a member or as its captain).
create or replace function public.in_any_team(p_profile uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.team_members m where m.profile_id = p_profile)
      or exists (select 1 from public.teams t where t.captain_id = p_profile);
$$;

-- A public profile is open to other participants only while its owner has no team.
create or replace function public.can_view_profile(p_target uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null and (
    p_target = auth.uid()
    or public.is_admin()
    or exists (
      select 1 from public.profiles p
      where p.id = p_target and p.is_public and p.role in ('participant', 'captain')
        and not public.in_any_team(p.id)
    )
    or exists (
      select 1
      from public.team_members a
      join public.team_members b on b.team_id = a.team_id
      where a.profile_id = auth.uid() and b.profile_id = p_target
    )
    or exists (
      select 1
      from public.team_join_requests r
      join public.teams t on t.id = r.team_id
      where r.status = 'pending'
        and ((r.kind = 'request' and t.captain_id = auth.uid() and r.profile_id = p_target)
          or (r.kind = 'invite' and r.profile_id = auth.uid() and t.captain_id = p_target))
    )
  );
$$;

-- Catalog: participants without a team; the team columns are filled only for admins.
create or replace function public.list_people(
  p_query text default null,
  p_role text default null,
  p_city text default null,
  p_looking boolean default null,
  p_limit integer default 24,
  p_offset integer default 0
)
returns table (
  id uuid, full_name text, city text, school_or_university text, education_level text, grade smallint,
  course smallint, preferred_role text, skills text[], bio text, telegram text, github text, instagram text,
  looking_for_team boolean, team_id uuid, team_name text, total_count bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_admin boolean := public.is_admin();
  v_query text := '%' || public.escape_like(left(nullif(btrim(p_query), ''), 100)) || '%';
  v_city text := '%' || public.escape_like(left(nullif(btrim(p_city), ''), 60)) || '%';
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  return query
  select
    pr.id, pr.full_name, pr.city, pr.school_or_university,
    coalesce(pr.education_level, 'school'), pr.grade, pr.course, pr.preferred_role,
    pr.skills, pr.bio, pr.telegram, pr.github, pr.instagram, pr.looking_for_team,
    case when v_admin then tm.team_id end,
    case when v_admin then t.name end,
    count(*) over ()
  from public.profiles pr
  left join public.team_members tm on tm.profile_id = pr.id
  left join public.teams t on t.id = tm.team_id
  where pr.is_public
    and pr.role in ('participant', 'captain')
    and (v_admin or not public.in_any_team(pr.id))
    and (nullif(btrim(p_role), '') is null or pr.preferred_role = btrim(p_role))
    and (p_looking is null or pr.looking_for_team = p_looking)
    and (v_city is null or pr.city ilike v_city)
    and (
      v_query is null
      or pr.full_name ilike v_query
      or pr.school_or_university ilike v_query
      or pr.city ilike v_query
      or pr.bio ilike v_query
      or array_to_string(pr.skills, ' ') ilike v_query
    )
  order by pr.looking_for_team desc, pr.created_at desc, pr.id
  limit least(greatest(coalesce(p_limit, 24), 1), 100)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

-- Person card: the team is named only to the person, teammates and admins.
create or replace function public.get_person(p_id uuid)
returns table (
  id uuid, full_name text, city text, school_or_university text, education_level text, grade smallint,
  course smallint, preferred_role text, skills text[], bio text, telegram text, github text, instagram text,
  looking_for_team boolean, team_id uuid, team_name text, is_public boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  v_admin boolean := public.is_admin();
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  if not exists (
    select 1 from public.profiles pr
    where pr.id = p_id
      and (pr.id = v_uid or pr.role in ('participant', 'captain'))
      and public.can_view_profile(pr.id)
  ) then
    raise exception 'not_found';
  end if;

  return query
  select
    pr.id, pr.full_name, pr.city, pr.school_or_university,
    coalesce(pr.education_level, 'school'), pr.grade, pr.course, pr.preferred_role,
    pr.skills, pr.bio, pr.telegram, pr.github, pr.instagram, pr.looking_for_team,
    case when pr.id = v_uid or v_admin or public.is_team_member(tm.team_id) then tm.team_id end,
    case when pr.id = v_uid or v_admin or public.is_team_member(tm.team_id) then t.name end,
    pr.is_public
  from public.profiles pr
  left join public.team_members tm on tm.profile_id = pr.id
  left join public.teams t on t.id = tm.team_id
  where pr.id = p_id;
end;
$$;

-- Team catalog: admins see every team, everyone else only the team they belong to.
create or replace function public.list_teams(
  p_query text default null,
  p_looking boolean default null,
  p_role text default null,
  p_limit integer default 24,
  p_offset integer default 0
)
returns table (
  id uuid, name text, description text, case_id text, looking_for_members boolean, needed_roles text[],
  member_count integer, captain_id uuid, captain_name text, status text, created_at timestamptz, total_count bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  v_admin boolean := public.is_admin();
  v_query text := '%' || public.escape_like(left(nullif(btrim(p_query), ''), 100)) || '%';
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  return query
  select
    t.id, t.name, t.description, t.case_id, t.looking_for_members, t.needed_roles,
    (select count(*)::integer from public.team_members m where m.team_id = t.id),
    t.captain_id, cp.full_name,
    t.status, t.created_at, count(*) over ()
  from public.teams t
  join public.profiles cp on cp.id = t.captain_id
  where (v_admin
      or t.captain_id = v_uid
      or exists (select 1 from public.team_members m where m.team_id = t.id and m.profile_id = v_uid))
    and (t.status <> 'rejected' or v_admin)
    and (p_looking is null or t.looking_for_members = p_looking)
    and (nullif(btrim(p_role), '') is null or btrim(p_role) = any(t.needed_roles))
    and (v_query is null or t.name ilike v_query or t.description ilike v_query)
  order by t.looking_for_members desc, t.created_at desc, t.id
  limit least(greatest(coalesce(p_limit, 24), 1), 100)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

-- Team page: members, admins and the other side of a pending request or invitation.
create or replace function public.get_team_public(p_id uuid)
returns table (
  id uuid, name text, description text, case_id text, looking_for_members boolean, needed_roles text[],
  member_count integer, captain_id uuid, captain_name text, status text, created_at timestamptz,
  join_code text, is_member boolean, is_captain boolean, my_request jsonb, members jsonb
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  v_admin boolean := public.is_admin();
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  if not exists (
    select 1 from public.teams t
    where t.id = p_id
      and (v_admin
        or public.is_team_member(t.id)
        or t.captain_id = v_uid
        or (t.status <> 'rejected' and exists (
          select 1 from public.team_join_requests r
          where r.team_id = t.id and r.profile_id = v_uid and r.status = 'pending')))
  ) then
    raise exception 'not_found';
  end if;

  return query
  select
    t.id, t.name, t.description, t.case_id, t.looking_for_members, t.needed_roles,
    (select count(*)::integer from public.team_members m where m.team_id = t.id),
    t.captain_id,
    case when public.can_view_profile(t.captain_id) then cp.full_name end,
    t.status, t.created_at,
    case when public.is_team_member(t.id) or v_admin then t.join_code end,
    public.is_team_member(t.id),
    t.captain_id = v_uid,
    (
      select jsonb_build_object('id', r.id, 'kind', r.kind, 'status', r.status, 'created_at', r.created_at)
      from public.team_join_requests r
      where r.team_id = t.id and r.profile_id = v_uid and r.status = 'pending'
      limit 1
    ),
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', m.profile_id,
          'full_name', case when public.can_view_profile(m.profile_id) then mp.full_name end,
          'role_in_team', m.role_in_team,
          'is_captain', m.profile_id = t.captain_id
        )
        order by (m.profile_id = t.captain_id) desc, m.created_at, m.profile_id
      )
      from public.team_members m
      join public.profiles mp on mp.id = m.profile_id
      where m.team_id = t.id
    ), '[]'::jsonb)
  from public.teams t
  join public.profiles cp on cp.id = t.captain_id
  where t.id = p_id;
end;
$$;

revoke all on function public.in_any_team(uuid) from public, anon, authenticated;
revoke all on function public.can_view_profile(uuid) from public, anon;
revoke all on function public.list_people(text, text, text, boolean, integer, integer) from public, anon;
revoke all on function public.get_person(uuid) from public, anon;
revoke all on function public.list_teams(text, boolean, text, integer, integer) from public, anon;
revoke all on function public.get_team_public(uuid) from public, anon;
grant execute on function public.can_view_profile(uuid) to authenticated;
grant execute on function public.list_people(text, text, text, boolean, integer, integer) to authenticated;
grant execute on function public.get_person(uuid) to authenticated;
grant execute on function public.list_teams(text, boolean, text, integer, integer) to authenticated;
grant execute on function public.get_team_public(uuid) to authenticated;

commit;

notify pgrst, 'reload schema';
