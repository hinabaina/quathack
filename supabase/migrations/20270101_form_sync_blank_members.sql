-- Form sync: member fields that hold a one-character placeholder ("." or "-") are ignored instead of rejecting
-- the whole application with invalid_members. A real application was rejected this way on 2026-12-17
-- (member 4 was "."), so the captain had no account. Everything else in form_sync_application is unchanged
-- (taken from the live definition, which already has the admin-deleted-team handling). Idempotent.

begin;

CREATE OR REPLACE FUNCTION public.form_sync_application(p_token text, p_application jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare
  a jsonb := coalesce(p_application, '{}'::jsonb);
  v_email text;
  v_name text;
  v_team_name text;
  v_school text;
  v_submitted timestamptz;
  v_final text;
  v_uid uuid;
  v_password text;
  v_status text;
  v_team public.teams;
  v_role text;
  v_members jsonb;
begin
  perform public.form_sync_require(p_token);

  if jsonb_typeof(a) <> 'object' or octet_length(a::text) > 20480 then
    raise exception 'invalid_application';
  end if;
  v_members := coalesce(a->'members', '[]'::jsonb);
  if jsonb_typeof(v_members) <> 'array' then
    raise exception 'invalid_members';
  end if;
  -- A placeholder such as "." or "-" in an optional member field means "no member": it must not reject
  -- the whole application (the captain would be left without an account).
  v_members := coalesce((
    select jsonb_agg(m order by n)
    from jsonb_array_elements(v_members) with ordinality as e(m, n)
    where not (jsonb_typeof(m) = 'object' and coalesce(char_length(public.form_sync_clean(m->>'full_name', 120)), 0) < 2)
  ), '[]'::jsonb);
  if jsonb_array_length(v_members) > 3 or exists (
    select 1 from jsonb_array_elements(v_members) m
    where coalesce(m->>'position', '') !~ '^[2-4]$'
       or coalesce(char_length(public.form_sync_clean(m->>'full_name', 120)), 0) < 2
  ) or (select count(distinct m->>'position') from jsonb_array_elements(v_members) m) <> jsonb_array_length(v_members) then
    raise exception 'invalid_members';
  end if;
  v_email := lower(btrim(coalesce(a->>'email', '')));
  v_name := public.form_sync_clean(a->>'full_name', 80);
  v_team_name := public.form_sync_clean(a->>'team_name', 80);
  v_school := public.form_sync_clean(a->>'school', 120);

  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]{2,}$' or char_length(v_email) > 254 then
    raise exception 'invalid_email';
  end if;
  if v_name is null or char_length(v_name) < 2 then
    raise exception 'invalid_name';
  end if;
  v_team_name := coalesce(v_team_name, left('Команда ' || v_name, 80));
  begin
    v_submitted := (a->>'submitted_at')::timestamptz;
  exception when data_exception then
    raise exception 'invalid_submitted_at';
  end;
  if not isfinite(v_submitted) then
    raise exception 'invalid_submitted_at';
  end if;
  v_submitted := least(coalesce(v_submitted, now()), now());
  v_final := case
    when a->>'final_attendance' ~* 'вся|all' then 'all'
    when a->>'final_attendance' ~* 'част|part' then 'part'
  end;

  -- Serialize duplicate submissions even before the first account exists.
  perform pg_advisory_xact_lock(hashtextextended(v_email, 0));
  select id into v_uid from auth.users where lower(email) = v_email order by created_at limit 1;
  if v_uid is null then
    v_uid := gen_random_uuid();
    v_password := public.generate_password();
    insert into auth.users (
      id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change,
      email_change_token_current, phone_change, phone_change_token, reauthentication_token
    ) values (
      v_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_email,
      extensions.crypt(v_password, extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now(),
      '', '', '', '', '', '', '', ''
    );
    insert into auth.identities (provider_id, user_id, identity_data, provider, created_at, updated_at)
    values (v_uid::text, v_uid,
            jsonb_build_object('sub', v_uid::text, 'email', v_email, 'email_verified', true, 'phone_verified', false),
            'email', now(), now());
    v_status := 'created';
  else
    v_status := 'existing';
  end if;

  if not exists (select 1 from public.profiles where id = v_uid) then
    insert into public.profiles (
      id, full_name, school_or_university, city, telegram, phone, role, participation,
      consent_at, source, looking_for_team
    ) values (
      v_uid, v_name, case when char_length(v_school) >= 2 then v_school
                        else coalesce('Школа ' || v_school, 'Не указано') end,
      public.form_sync_clean(a->>'city', 60), public.form_sync_handle(a->>'telegram', 5),
      public.form_sync_phone(a->>'phone'), 'participant', 'captain', v_submitted, 'google_form', false
    );
  end if;

  select role into v_role from public.profiles where id = v_uid;
  select t.* into v_team
  from public.teams t join public.team_members tm on tm.team_id = t.id
  where tm.profile_id = v_uid for update of t;

  if v_team.id is null then
    if v_role not in ('participant', 'captain') then
      return jsonb_build_object('status', 'not_participant', 'email', v_email, 'team_code', null);
    end if;
    if exists (select 1 from public.admin_team_deletions d
               where (d.captain_id = v_uid or v_uid = any(d.member_ids)) and v_submitted <= d.deleted_at) then
      return jsonb_build_object('status', 'deleted_by_admin', 'email', v_email, 'team_code', null);
    end if;
    insert into public.teams (name, captain_id, status, source, final_attendance, created_at)
    values (v_team_name, v_uid, 'draft', 'google_form', v_final, v_submitted)
    returning * into v_team;
  elsif v_team.captain_id = v_uid and v_team.source = 'google_form' then
    if v_submitted < coalesce((select submitted_at from public.form_sync_submissions
                               where team_id = v_team.id), v_team.created_at) then
      return jsonb_build_object('status', 'existing', 'email', v_email, 'team_code', v_team.join_code);
    end if;
    update public.teams set final_attendance = v_final
    where id = v_team.id
    returning * into v_team;
    if v_status = 'existing' then
      v_status := 'updated';
    end if;
  else
    -- The person registered on the site and already belongs to a team: leave it as it is.
    return jsonb_build_object('status', 'in_site_team', 'email', v_email, 'team_code', null);
  end if;

  insert into public.form_sync_submissions (team_id, submitted_at) values (v_team.id, v_submitted)
  on conflict (team_id) do update set submitted_at = excluded.submitted_at;

  delete from public.team_expected_members e where e.team_id = v_team.id and not exists (
    select 1 from jsonb_array_elements(v_members) m where (m->>'position')::smallint = e.position
  );
  insert into public.team_expected_members (team_id, position, full_name, telegram, school, city)
  select v_team.id, (m->>'position')::smallint, public.form_sync_clean(m->>'full_name', 120),
         public.form_sync_handle(m->>'telegram', 3), public.form_sync_clean(m->>'school', 200),
         public.form_sync_clean(m->>'city', 80)
  from jsonb_array_elements(v_members) m
  on conflict (team_id, position) do update set
    full_name = excluded.full_name, telegram = excluded.telegram, school = excluded.school, city = excluded.city;

  return jsonb_strip_nulls(jsonb_build_object(
    'status', v_status, 'email', v_email, 'password', v_password, 'team_code', v_team.join_code
  ));
end;
$function$;

commit;

notify pgrst, 'reload schema';
