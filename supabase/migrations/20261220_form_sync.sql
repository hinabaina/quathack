-- Two-way sync between the Google Forms response sheet and the site (round 13).
--   * integration_secrets: sha256 of the shared token the sheet's Apps Script sends (the token itself
--     is never stored). No API role can read the table.
--   * form_sync_application(p_token, p_application): called by the sheet on every form submission
--     (and for a full re-sync). Creates the captain account (email confirmed, generated password),
--     the profile (source 'google_form'), the team and the expected members. For an existing
--     account it creates the team when the person has none, and updates the team name, final
--     attendance and expected members when the team came from the form. The generated password is
--     returned only when the account is created.
--   * form_sync_export(p_token): one row per person (captains, members, expected members, people
--     without a team) for the "Сайт" sheet tab.
-- Both functions are callable with the anon key but do nothing without the right token.
-- Idempotent; runs after 20261219_hardening.sql.

begin;

create table if not exists public.integration_secrets (
  name text primary key,
  token_hash text not null check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);
alter table public.integration_secrets enable row level security;
revoke all on public.integration_secrets from public, anon, authenticated;

-- The original team date determines the fee. Track later submissions separately
-- so retrying an older sheet row cannot undo a more recent application.
create table if not exists public.form_sync_submissions (
  team_id uuid primary key references public.teams(id) on delete cascade,
  submitted_at timestamptz not null
);
alter table public.form_sync_submissions enable row level security;
revoke all on public.form_sync_submissions from public, anon, authenticated;

create or replace function public.form_sync_require(p_token text)
returns void
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if p_token is null or octet_length(p_token) > 4096 or char_length(p_token) < 32 or not exists (
    select 1 from public.integration_secrets
    where name = 'google_forms'
      and token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
  ) then
    raise exception 'forbidden';
  end if;
end;
$$;

-- 10 characters from an alphabet without look-alike characters, at least one letter and one digit.
create or replace function public.generate_password()
returns text
language plpgsql
volatile
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  v_bytes bytea;
  v_password text;
begin
  loop
    v_bytes := extensions.gen_random_bytes(10);
    v_password := '';
    for i in 0..9 loop
      v_password := v_password || substr(v_alphabet, 1 + get_byte(v_bytes, i) % length(v_alphabet), 1);
    end loop;
    exit when v_password ~ '[A-Za-z]' and v_password ~ '[0-9]';
  end loop;
  return v_password;
end;
$$;

create or replace function public.form_sync_clean(p_value text, p_max integer)
returns text
language sql
immutable
set search_path = pg_catalog, public, pg_temp
as $$
  select nullif(left(btrim(regexp_replace(coalesce(p_value, ''), '\s+', ' ', 'g')), p_max), '');
$$;

-- Kazakhstan number as +7XXXXXXXXXX, or null.
create or replace function public.form_sync_phone(p_value text)
returns text
language sql
immutable
set search_path = pg_catalog, public, pg_temp
as $$
  select case when m is null then null else '+7' || m[1] end
  from (select regexp_match(regexp_replace(coalesce(p_value, ''), '[\s()-]', '', 'g'),
                            '^(?:\+7|8|7)(\d{10})$') as m) x;
$$;

-- Telegram nickname without @ or t.me/, or null when it is not a valid nickname.
create or replace function public.form_sync_handle(p_value text, p_min integer)
returns text
language sql
immutable
set search_path = pg_catalog, public, pg_temp
as $$
  select case when h ~ ('^[A-Za-z0-9_]{' || p_min || ',32}$') then h end
  from (select regexp_replace(regexp_replace(regexp_replace(btrim(coalesce(p_value, '')),
          '^https?://(www\.)?t\.me/', '', 'i'), '^@+', ''), '/.*$', '') as h) x;
$$;

create or replace function public.form_sync_application(p_token text, p_application jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public, pg_temp
as $$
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
    insert into public.teams (name, captain_id, status, source, final_attendance, created_at)
    values (v_team_name, v_uid, 'draft', 'google_form', v_final, v_submitted)
    returning * into v_team;
  elsif v_team.captain_id = v_uid and v_team.source = 'google_form' then
    if v_submitted < coalesce((select submitted_at from public.form_sync_submissions
                               where team_id = v_team.id), v_team.created_at) then
      return jsonb_build_object('status', 'existing', 'email', v_email, 'team_code', v_team.join_code);
    end if;
    update public.teams set name = v_team_name, final_attendance = v_final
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
$$;

create or replace function public.form_sync_export(p_token text)
returns table (
  team_name text,
  team_code text,
  team_source text,
  team_status text,
  fee_required boolean,
  payment_status text,
  member_kind text,
  full_name text,
  email text,
  phone text,
  telegram text,
  school text,
  study text,
  city text,
  registered_on_site boolean,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  perform public.form_sync_require(p_token);
  return query
  with pay as (
    select distinct on (p.team_id) p.team_id, p.status
    from public.payments p
    order by p.team_id, p.created_at desc, p.id
  ),
  people as (
    select
      t.name, t.join_code, t.source, t.status,
      public.team_fee_required(t.id) as fee, pay.status as pay_status,
      case when t.captain_id = pr.id then 'captain' else 'member' end as kind,
      pr.full_name, u.email::text, pr.phone, pr.telegram, pr.school_or_university,
      case
        when pr.education_level = 'school' or (pr.education_level is null and pr.grade is not null)
          then pr.grade || ' класс'
        when pr.education_level in ('college', 'university')
          then (case pr.education_level when 'college' then 'колледж' else 'вуз' end) || ', ' || pr.course || ' курс'
      end as study,
      pr.city, true as on_site, pr.created_at, pr.id
    from public.teams t
    join public.team_members tm on tm.team_id = t.id
    join public.profiles pr on pr.id = tm.profile_id
    join auth.users u on u.id = pr.id
    left join pay on pay.team_id = t.id
    union all
    select
      t.name, t.join_code, t.source, t.status,
      public.team_fee_required(t.id), pay.status,
      'expected', e.full_name, null, null, e.telegram, e.school, null, e.city, false, e.created_at, e.id
    from public.team_expected_members e
    join public.teams t on t.id = e.team_id
    left join pay on pay.team_id = t.id
    union all
    select
      null, null, null, null, null, null,
      'no_team', pr.full_name, u.email::text, pr.phone, pr.telegram, pr.school_or_university,
      case
        when pr.education_level = 'school' or (pr.education_level is null and pr.grade is not null)
          then pr.grade || ' класс'
        when pr.education_level in ('college', 'university')
          then (case pr.education_level when 'college' then 'колледж' else 'вуз' end) || ', ' || pr.course || ' курс'
      end,
      pr.city, true, pr.created_at, pr.id
    from public.profiles pr
    join auth.users u on u.id = pr.id
    where pr.role in ('participant', 'captain')
      and not exists (select 1 from public.team_members tm where tm.profile_id = pr.id)
  )
  select r.name, r.join_code, r.source, r.status, r.fee, r.pay_status, r.kind, r.full_name,
         r.email, r.phone, r.telegram, r.school_or_university, r.study, r.city, r.on_site, r.created_at
  from people r
  order by r.name nulls last, r.join_code, case r.kind when 'captain' then 0 when 'member' then 1 when 'expected' then 2 else 3 end, r.full_name, r.id;
end;
$$;

revoke all on function public.form_sync_require(text) from public, anon, authenticated;
revoke all on function public.generate_password() from public, anon, authenticated;
revoke all on function public.form_sync_clean(text, integer), public.form_sync_phone(text),
  public.form_sync_handle(text, integer) from public, anon, authenticated;
revoke all on function public.form_sync_application(text, jsonb) from public, authenticated;
revoke all on function public.form_sync_export(text) from public, authenticated;
grant execute on function public.form_sync_application(text, jsonb) to anon;
grant execute on function public.form_sync_export(text) to anon;

commit;

notify pgrst, 'reload schema';
