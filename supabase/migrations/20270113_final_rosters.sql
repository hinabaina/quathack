-- Finalist teams may change their line-up before the final: someone cannot come, a speaker joins.
--   * open for a finalist team until its presentation_until; everybody else stays under registration_settings;
--   * people join by the team code; a member of a team that is not in the final moves from it, its captain hands it over;
--   * a person without an account registers only by the link of a finalist team (the code comes with the form);
--   * the captain hands over the captaincy, removes members; members leave; still at most 4 people;
--   * people who were in the team during the online stage keep their certificate after leaving.
-- Idempotent; runs after 20270112_certificates.sql.
begin;

create or replace function public.final_roster_open(p_team_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.final_teams f join public.teams t on t.id = f.team_id
    where f.team_id = p_team_id and t.status = 'finalist' and now() < f.presentation_until
  );
$$;

-- The registration page of a captain's link asks before sign-in whether the code still opens a finalist team.
create or replace function public.final_invite_open(p_code text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.teams t where t.join_code = upper(btrim(p_code)) and public.final_roster_open(t.id));
$$;

-- Until when people can join finalist teams; null when it is over.
create or replace function public.final_rosters_until()
returns timestamptz
language sql
stable
security definer
set search_path = public
as $$
  select max(f.presentation_until) from public.final_teams f where public.final_roster_open(f.team_id);
$$;

-- Certificates of people who left a team with an online result.
create table if not exists public.kept_certificates (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('finalist', 'participant')),
  team_id uuid,
  created_at timestamptz not null default now()
);
alter table public.kept_certificates enable row level security;
revoke all on public.kept_certificates from public, anon, authenticated;

create or replace function public.keep_certificate()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Only those who took part in the online stage: joining the final and leaving again gives nothing.
  -- A deleted account or team finds no row here and keeps nothing.
  insert into public.kept_certificates as k (profile_id, kind, team_id)
  select p.id, case when t.status = 'finalist' then 'finalist' else 'participant' end, t.id
  from public.profiles p, public.teams t
  where p.id = old.profile_id and t.id = old.team_id and old.created_at < public.submission_deadline()
    and exists (select 1 from public.team_results r where r.team_id = t.id and r.round = 'online')
  on conflict (profile_id) do update set kind = excluded.kind, team_id = excluded.team_id
    where k.kind = 'participant';
  return null;
end;
$$;
drop trigger if exists trg_team_member_keep_certificate on public.team_members;
create trigger trg_team_member_keep_certificate after delete on public.team_members
  for each row execute function public.keep_certificate();

create or replace function public.certificate_for(p_user_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'kind', c.kind,
    'name', (
      select string_agg(
        case when w = lower(w) or (w = upper(w) and char_length(w) > 2) then initcap(w) else w end, ' ' order by n)
      from regexp_split_to_table(btrim(normalize(p.full_name, NFC)), '\s+') with ordinality as words(w, n)
    )
  )
  from public.profiles p
  join public.judging_settings s on s.round = 'online' and s.results_published
  cross join lateral (
    select x.kind from (
      select case when t.status = 'finalist' then 'finalist' else 'participant' end as kind
      from public.team_members m
      join public.teams t on t.id = m.team_id
      join public.team_results r on r.team_id = t.id and r.round = 'online'
      where m.profile_id = p.id
      union all
      select k.kind from public.kept_certificates k where k.profile_id = p.id
    ) x
    order by (x.kind = 'finalist') desc
    limit 1
  ) c
  where p.id = p_user_id and btrim(p.full_name) <> '';
$$;

-- The role in the profile follows the captaincy.
create or replace function public.on_team_captain_changed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.profiles set role = 'captain' where id = new.captain_id and role = 'participant';
  update public.profiles set role = 'participant'
  where id = old.captain_id and role = 'captain' and not exists (select 1 from public.teams where captain_id = old.captain_id);
  return null;
end;
$$;
drop trigger if exists trg_team_captain_changed on public.teams;
create trigger trg_team_captain_changed after update of captain_id on public.teams
  for each row when (old.captain_id is distinct from new.captain_id) execute function public.on_team_captain_changed();

create or replace function public.enforce_team_max_members()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform 1 from public.teams where id = new.team_id for update;
  if not found then
    raise exception 'not_found';
  end if;

  if auth.uid() is not null and not public.is_admin()
     and not public.registration_window_open() and not public.final_roster_open(new.team_id) then
    raise exception 'registration_closed';
  end if;

  if exists (select 1 from public.team_members where profile_id = new.profile_id) then
    raise exception 'already_in_team';
  end if;

  if (select count(*) from public.team_members where team_id = new.team_id) >= 4 then
    raise exception 'team_full';
  end if;

  return new;
end;
$$;

create or replace function public.enforce_team_member_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Set only inside leave_for_final, for the person who moves to a finalist team.
  if current_setting('quatathon.final_move', true) = old.profile_id::text then
    return old;
  end if;
  if auth.uid() is not null and not public.is_admin() then
    if not public.registration_window_open() and not public.final_roster_open(old.team_id) then
      raise exception 'registration_closed';
    end if;
    if exists (select 1 from public.teams where id = old.team_id and captain_id = old.profile_id)
       and exists (
         select 1 from public.team_members
         where team_id = old.team_id and profile_id <> old.profile_id
       ) then
      raise exception 'not_eligible';
    end if;
  end if;
  return old;
end;
$$;

-- Takes the person out of a team that is not in the final. Called only by join_team_by_code.
create or replace function public.leave_for_final(p_profile_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_team public.teams;
  v_next uuid;
begin
  select t.* into v_team
  from public.team_members m join public.teams t on t.id = m.team_id
  where m.profile_id = p_profile_id
  for update of t;
  if v_team.status = 'finalist' then
    raise exception 'already_in_team';
  end if;

  perform set_config('quatathon.final_move', p_profile_id::text, true);
  if v_team.captain_id = p_profile_id then
    select profile_id into v_next from public.team_members
    where team_id = v_team.id and profile_id <> p_profile_id
    order by created_at, profile_id limit 1;
    if v_next is not null then
      update public.teams set captain_id = v_next where id = v_team.id;
      delete from public.team_members where team_id = v_team.id and profile_id = p_profile_id;
    elsif exists (select 1 from public.payments where team_id = v_team.id)
       or exists (select 1 from public.submissions where team_id = v_team.id)
       or exists (select 1 from public.team_results where team_id = v_team.id) then
      raise exception 'captain_alone';
    else
      -- The same as leave_team: an empty draft of one person goes with this person.
      delete from public.teams where id = v_team.id;
      update public.profiles set role = 'participant' where id = p_profile_id and role = 'captain';
    end if;
  else
    delete from public.team_members where team_id = v_team.id and profile_id = p_profile_id;
  end if;
  perform set_config('quatathon.final_move', '', true);
end;
$$;

create or replace function public.join_team_by_code(p_code text, p_role text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me public.profiles := public.community_caller();
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_open boolean := public.registration_window_open();
  v_final boolean;
  v_role text;
  v_team public.teams;
begin
  if not v_open and public.final_rosters_until() is null then
    raise exception 'registration_closed';
  end if;

  v_role := coalesce(nullif(btrim(p_role), ''), v_me.preferred_role, 'backend');
  if v_role not in ('backend', 'frontend', 'ml', 'design', 'pm') then
    raise exception 'not_eligible';
  end if;

  -- Serialize attempts of one user so parallel requests cannot all pass the counter.
  perform pg_advisory_xact_lock(hashtextextended('join_team_by_code:' || v_me.id::text, 0));
  if (select count(*) from public.join_code_failures
      where profile_id = v_me.id and failed_at > now() - interval '1 hour') >= 10 then
    raise exception 'rate_limited';
  end if;

  if char_length(v_code) = 6 then
    select * into v_team from public.teams where join_code = v_code for update;
  end if;
  if v_team.id is null or v_team.status = 'rejected' then
    delete from public.join_code_failures where profile_id = v_me.id and failed_at < now() - interval '1 day';
    insert into public.join_code_failures (profile_id) values (v_me.id);
    perform set_config('response.status', '400', true);
    return jsonb_build_object('code', 'P0001', 'message', 'not_found', 'details', null, 'hint', null);
  end if;
  v_final := public.final_roster_open(v_team.id);
  if not v_open and not v_final then
    raise exception 'registration_closed';
  end if;
  if exists (select 1 from public.team_members where profile_id = v_me.id)
     and (not v_final or exists (select 1 from public.team_members where profile_id = v_me.id and team_id = v_team.id)) then
    raise exception 'already_in_team';
  end if;
  if (select count(*) from public.team_members where team_id = v_team.id) >= 4 then
    raise exception 'team_full';
  end if;
  if exists (select 1 from public.team_members where profile_id = v_me.id) then
    perform public.leave_for_final(v_me.id);
  end if;

  update public.team_join_requests
  set status = 'accepted', responded_at = now()
  where team_id = v_team.id and profile_id = v_me.id and status = 'pending';

  insert into public.team_members (team_id, profile_id, role_in_team)
  values (v_team.id, v_me.id, v_role);

  return jsonb_build_object('team_id', v_team.id, 'name', v_team.name, 'case_id', v_team.case_id);
exception
  when unique_violation then
    raise exception 'already_in_team';
end;
$$;

create or replace function public.leave_team()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_team public.teams;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  select t.* into v_team
  from public.team_members m
  join public.teams t on t.id = m.team_id
  where m.profile_id = v_uid;
  if not found then
    raise exception 'not_found';
  end if;
  if not public.registration_window_open() and not public.final_roster_open(v_team.id) then
    raise exception 'registration_closed';
  end if;
  perform 1 from public.teams where id = v_team.id for update;

  if v_team.captain_id = v_uid then
    if exists (select 1 from public.team_members where team_id = v_team.id and profile_id <> v_uid)
       or exists (select 1 from public.payments where team_id = v_team.id)
       or exists (select 1 from public.submissions where team_id = v_team.id)
       or exists (select 1 from public.final_teams where team_id = v_team.id) then
      raise exception 'not_eligible';
    end if;
    delete from public.teams where id = v_team.id;
    update public.profiles set role = 'participant' where id = v_uid and role = 'captain';
    return jsonb_build_object('team_id', v_team.id, 'team_deleted', true);
  end if;

  delete from public.team_members where team_id = v_team.id and profile_id = v_uid;
  return jsonb_build_object('team_id', v_team.id, 'team_deleted', false);
end;
$$;

create or replace function public.remove_team_member(p_profile_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_team public.teams;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_team from public.teams where captain_id = v_uid for update;
  if not found then
    raise exception 'not_captain';
  end if;
  if not public.registration_window_open() and not public.final_roster_open(v_team.id) then
    raise exception 'registration_closed';
  end if;
  if p_profile_id = v_uid then
    raise exception 'not_eligible';
  end if;

  delete from public.team_members where team_id = v_team.id and profile_id = p_profile_id;
  if not found then
    raise exception 'not_found';
  end if;
  return jsonb_build_object('team_id', v_team.id, 'profile_id', p_profile_id);
end;
$$;

-- The captain of a finalist team makes another member the captain, for example when the captain cannot come.
create or replace function public.transfer_captain(p_profile_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_team public.teams;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_team from public.teams where captain_id = v_uid for update;
  if not found then
    raise exception 'not_captain';
  end if;
  if not public.final_roster_open(v_team.id) then
    raise exception 'registration_closed';
  end if;
  if p_profile_id is not distinct from v_uid then
    raise exception 'not_eligible';
  end if;
  if not exists (select 1 from public.team_members where team_id = v_team.id and profile_id = p_profile_id) then
    raise exception 'not_found';
  end if;
  update public.teams set captain_id = p_profile_id where id = v_team.id;
  return jsonb_build_object('team_id', v_team.id, 'captain_id', p_profile_id);
end;
$$;

create or replace function public.enforce_participant_registration()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.registration_window_open() and not exists (
    select 1 from auth.users u
    where u.id = new.id and public.final_invite_open(u.raw_user_meta_data->>'invite_code')
  ) then
    raise exception 'registration_closed';
  end if;

  if new.consent_at is null then
    raise exception 'consent_required';
  end if;

  if new.phone is null and new.source = 'google_form' then
    null;
  elsif new.phone is null or new.phone !~ '^\+7\d{10}$' then
    raise exception 'invalid_phone';
  end if;

  if new.participation is null then
    raise exception 'participation_required';
  end if;
  return new;
end;
$$;

-- The same list with the people of every team; "joined" marks those who came after the online stage.
create or replace function public.admin_finals()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'team_id', t.id, 'name', t.name, 'case_id', t.case_id, 'status', t.status, 'place', r.place,
      'captain', c.full_name, 'phone', c.phone,
      'attending', f.attending, 'answer_until', f.answer_until, 'answered_at', f.answered_at, 'answered_by', a.full_name,
      'presentation_url', f.presentation_url, 'presentation_at', f.presentation_at,
      'repo_url', s.repo_url,
      'members', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'id', p.id, 'name', p.full_name, 'joined', case when m.created_at >= public.submission_deadline() then m.created_at end
        ) order by p.id <> t.captain_id, m.created_at, p.full_name), '[]'::jsonb)
        from public.team_members m join public.profiles p on p.id = m.profile_id
        where m.team_id = t.id
      )
    ) order by t.case_id, r.place nulls last, t.name)
    from public.final_teams f
    join public.teams t on t.id = f.team_id
    left join public.team_results r on r.team_id = t.id and r.round = 'online'
    left join public.profiles c on c.id = t.captain_id
    left join public.profiles a on a.id = f.answered_by
    left join public.submissions s on s.team_id = t.id
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.final_roster_open(uuid) from public, anon, authenticated;
revoke all on function public.leave_for_final(uuid) from public, anon, authenticated;
revoke all on function public.keep_certificate() from public, anon, authenticated;
revoke all on function public.on_team_captain_changed() from public, anon, authenticated;
revoke all on function public.final_invite_open(text) from public;
revoke all on function public.final_rosters_until() from public, anon;
revoke all on function public.transfer_captain(uuid) from public, anon;
grant execute on function public.final_invite_open(text) to anon, authenticated;
grant execute on function public.final_rosters_until() to authenticated;
grant execute on function public.transfer_captain(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
