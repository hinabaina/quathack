-- Security fixes from the round 17 review (findings 2-7). Idempotent; apply after every earlier migration.
-- 2. join_team_by_code: at most 10 failed code attempts per user per rolling hour, then 'rate_limited'.
-- 3. A pending join request reveals only the addressed side; list_teams hides private captains' names.
-- 5. Length limits for free-text columns, checked for new and changed values only (legacy rows keep working).
-- 6. payments: receipt_path must be inside the team folder; amount_kzt is set by the server.
-- 7. Legacy lobby (lobby_posts, list_active_lobby_posts, get_lobby_post_contact) is closed to anon/authenticated.
-- Finding 4 (CSV formulas) is fixed in src/lib/csv.js.

-- ---------------------------------------------------------------- 2. Join code brute force

create table if not exists public.join_code_failures (
  id bigint generated always as identity primary key,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  failed_at timestamptz not null default now()
);
create index if not exists idx_join_code_failures_profile on public.join_code_failures (profile_id, failed_at desc);
alter table public.join_code_failures enable row level security;
revoke all on public.join_code_failures from public, anon, authenticated;

-- A wrong code cannot raise an exception: that would roll back the recorded failure. It returns the same
-- error body PostgREST builds for `raise exception 'not_found'` (HTTP 400, code P0001), so clients see no change.
create or replace function public.join_team_by_code(p_code text, p_role text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me public.profiles := public.community_caller();
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_role text;
  v_team public.teams;
begin
  if not public.registration_window_open() then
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
  if exists (select 1 from public.team_members where profile_id = v_me.id) then
    raise exception 'already_in_team';
  end if;
  if (select count(*) from public.team_members where team_id = v_team.id) >= 4 then
    raise exception 'team_full';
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

revoke all on function public.join_team_by_code(text, text) from public, anon;
grant execute on function public.join_team_by_code(text, text) to authenticated;

-- ---------------------------------------------------------------- 3. Profile visibility through join requests

-- A pending request opens only the side it was addressed to: the captain sees a requester (kind 'request'),
-- an invited participant sees the inviting captain (kind 'invite').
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

-- The team catalog names a captain only when the profile is public, or to the captain, teammates and admins.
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
    t.captain_id,
    case
      when (cp.is_public and cp.role in ('participant', 'captain'))
        or t.captain_id = v_uid
        or v_admin
        or exists (select 1 from public.team_members m where m.team_id = t.id and m.profile_id = v_uid)
      then cp.full_name
    end,
    t.status, t.created_at, count(*) over ()
  from public.teams t
  join public.profiles cp on cp.id = t.captain_id
  where (t.status <> 'rejected' or v_admin)
    and (p_looking is null or t.looking_for_members = p_looking)
    and (nullif(btrim(p_role), '') is null or btrim(p_role) = any(t.needed_roles))
    and (v_query is null or t.name ilike v_query or t.description ilike v_query)
  order by t.looking_for_members desc, t.created_at desc, t.id
  limit least(greatest(coalesce(p_limit, 24), 1), 100)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

revoke all on function public.can_view_profile(uuid) from public, anon;
revoke all on function public.list_teams(text, boolean, text, integer, integer) from public, anon;
grant execute on function public.can_view_profile(uuid) to authenticated;
grant execute on function public.list_teams(text, boolean, text, integer, integer) to authenticated;

-- ---------------------------------------------------------------- 5. Free-text length limits

-- Trigger arguments are pairs: column name, max length. Only inserted or changed values are checked,
-- so a legacy row with a longer value can still be edited in its other columns.
create or replace function public.enforce_text_limits()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_new jsonb := to_jsonb(new);
  v_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) end;
  v_col text;
  v_value text;
begin
  for i in 0 .. tg_nargs / 2 - 1 loop
    v_col := tg_argv[i * 2];
    v_value := v_new ->> v_col;
    if v_value is not null
       and char_length(v_value) > tg_argv[i * 2 + 1]::integer
       and (tg_op = 'INSERT' or v_value is distinct from v_old ->> v_col) then
      raise exception 'text_too_long'
        using errcode = 'check_violation', detail = tg_table_name || '.' || v_col;
    end if;
  end loop;
  return new;
end;
$$;

revoke all on function public.enforce_text_limits() from public, anon, authenticated;

-- "zz" keeps these triggers after the normalizing BEFORE triggers (they fire in name order).
drop trigger if exists trg_zz_profiles_text_limits on public.profiles;
create trigger trg_zz_profiles_text_limits
  before insert or update on public.profiles
  for each row execute function public.enforce_text_limits('full_name', '120', 'school_or_university', '200', 'phone', '32');

drop trigger if exists trg_zz_payments_text_limits on public.payments;
create trigger trg_zz_payments_text_limits
  before insert or update on public.payments
  for each row execute function public.enforce_text_limits('kaspi_transaction_id', '100', 'receipt_path', '300', 'review_note', '1000');

drop trigger if exists trg_zz_submissions_text_limits on public.submissions;
create trigger trg_zz_submissions_text_limits
  before insert or update on public.submissions
  for each row execute function public.enforce_text_limits(
    'repo_url', '2000', 'video_url', '2000', 'pdf_url', '2000', 'demo_url', '2000', 'data_sources', '2000');

drop trigger if exists trg_zz_parental_consents_text_limits on public.parental_consents;
create trigger trg_zz_parental_consents_text_limits
  before insert or update on public.parental_consents
  for each row execute function public.enforce_text_limits('parent_name', '120', 'parent_contact', '200');

-- ---------------------------------------------------------------- 6. Payments

-- receipt_path must name a file inside the team's own folder (the folder storage policies already enforce
-- for uploads), without '..' segments. For client requests of non-admins amount_kzt comes from registration_settings.
create or replace function public.enforce_payment_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.receipt_path is not null
     and (tg_op = 'INSERT' or new.receipt_path is distinct from old.receipt_path or new.team_id is distinct from old.team_id)
     and (left(new.receipt_path, 37) <> new.team_id::text || '/'
          or char_length(new.receipt_path) = 37
          or new.receipt_path ~ '(^|/)\.\.(/|$)'
          or position(E'\\' in new.receipt_path) > 0) then
    raise exception 'invalid_receipt_path' using errcode = 'check_violation';
  end if;

  -- Client requests only (server-side SQL has no auth.uid()). A captain may only touch a pending payment (RLS),
  -- and a resubmitted receipt pays the current fee.
  if auth.uid() is not null and not public.is_admin() then
    new.amount_kzt := (select team_fee_kzt from public.registration_settings where id);
    new.amount := case when tg_op = 'UPDATE' then old.amount end;
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_payment_fields() from public, anon, authenticated;

drop trigger if exists trg_payments_fields on public.payments;
create trigger trg_payments_fields
  before insert or update on public.payments
  for each row execute function public.enforce_payment_fields();

-- ---------------------------------------------------------------- 7. Legacy lobby

-- /lobby redirects to /teams; the table and its functions stay for history but are closed to clients.
revoke all on public.lobby_posts from anon, authenticated;
revoke all on function public.list_active_lobby_posts() from public, anon, authenticated;
revoke all on function public.get_lobby_post_contact(uuid) from public, anon, authenticated;
