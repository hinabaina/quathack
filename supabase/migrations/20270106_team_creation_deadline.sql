-- New teams and team line-ups get separate deadlines.
--   * teams_close_at: after it participants cannot create new teams (26.12.2026 23:59:59, UTC+5);
--   * closes_at: until it people register, join a team by code, by request or by invitation, and leave a team.
--     It moves to the submission deadline of the online stage.
-- Admins and server-side SQL are not limited, as before. Idempotent; runs after 20270105_registration_until_26.sql.
begin;

alter table public.registration_settings add column if not exists teams_close_at timestamptz;
comment on column public.registration_settings.teams_close_at is 'New teams are accepted until this moment; null means closes_at.';

update public.registration_settings set teams_close_at = closes_at
where id and teams_close_at is null;
-- Only the announced date is moved; a date set by an admin stays.
update public.registration_settings set closes_at = submission_deadline
where id and closes_at = '2026-12-26 23:59:59+05' and submission_deadline > closes_at;

create or replace function public.team_creation_open()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.registration_settings
    where id and now() between opens_at and least(closes_at, coalesce(teams_close_at, closes_at))
  );
$$;

-- Same as in 20270103_cases.sql; the window check is now team_creation_open().
create or replace function public.enforce_team_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is not null and not public.is_admin() then
    new.join_code := null;
    new.status := 'draft';
    -- Server-controlled fields: the fee depends on created_at.
    new.created_at := now();
    new.source := 'site';
    new.final_attendance := null;
    if not public.team_creation_open() then
      raise exception 'team_creation_closed';
    end if;
    if not exists (
      select 1 from public.profiles
      where id = new.captain_id and role in ('participant', 'captain')
    ) then
      raise exception 'not_eligible';
    end if;
    if exists (select 1 from public.team_members where profile_id = new.captain_id) then
      raise exception 'already_in_team';
    end if;
    if new.case_id is not null and not public.case_selectable(new.case_id) then
      raise exception 'not_eligible';
    end if;
    -- Paid period: the receipt comes first (set only inside create_team_with_receipt for this team id).
    if exists (select 1 from public.registration_settings where id and now() > fee_free_until)
       and current_setting('quatathon.receipt_team', true) is distinct from new.id::text then
      raise exception 'receipt_required';
    end if;
  end if;

  new.description := nullif(btrim(new.description), '');
  new.needed_roles := array(
    select r from unnest(array['backend', 'frontend', 'ml', 'design', 'pm']) with ordinality as u(r, pos)
    where r = any(coalesce(new.needed_roles, '{}')) order by pos
  );
  if new.join_code is null then
    new.join_code := public.generate_join_code();
  end if;
  return new;
end;
$function$;

-- Same as in 20270102_team_receipt_first.sql, and no receipt of a new team once new teams are closed.
create or replace function public.can_upload_new_team_receipt(p_team_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null
    and public.team_creation_open()
    and not exists (select 1 from public.teams where id = p_team_id)
    and exists (select 1 from public.profiles where id = auth.uid() and role in ('participant', 'captain'))
    and not exists (select 1 from public.team_members where profile_id = auth.uid());
$$;

commit;

notify pgrst, 'reload schema';
