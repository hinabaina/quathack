-- Paid period: a team is created only together with its Kaspi receipt.
-- After registration_settings.fee_free_until a participant can no longer insert into public.teams directly;
-- the cabinet uploads the receipt to receipts/<new team id>/... first and then calls
-- create_team_with_receipt, which creates the team and its pending payment in one transaction.
-- Admin inserts and server-side SQL (form sync, admin tools: no auth.uid()) are not affected.
begin;

-- 1. A participant who may create a team may upload a receipt into the folder of a team id that does not exist yet.
create or replace function public.can_upload_new_team_receipt(p_team_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null
    and not exists (select 1 from public.teams where id = p_team_id)
    and exists (select 1 from public.profiles where id = auth.uid() and role in ('participant', 'captain'))
    and not exists (select 1 from public.team_members where profile_id = auth.uid());
$$;

revoke all on function public.can_upload_new_team_receipt(uuid) from public, anon;
grant execute on function public.can_upload_new_team_receipt(uuid) to authenticated;

drop policy if exists "receipts_insert_captain" on storage.objects;
create policy "receipts_insert_captain"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'receipts'
    and case
      when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then public.is_team_captain(((storage.foldername(name))[1])::uuid)
          or public.can_upload_new_team_receipt(((storage.foldername(name))[1])::uuid)
      else false
    end
  );

-- 2. Direct team inserts by participants stop at fee_free_until; only create_team_with_receipt passes.
create or replace function public.enforce_team_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    new.join_code := null;
    new.status := 'draft';
    -- Server-controlled fields: the fee depends on created_at.
    new.created_at := now();
    new.source := 'site';
    new.final_attendance := null;
    if not public.registration_window_open() then
      raise exception 'registration_closed';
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
    if new.case_id is not null and not (
      new.case_id in ('case1', 'case2')
      and exists (select 1 from public.registration_settings where id and cases_published)
    ) then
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
$$;

-- 3. Team + pending payment in one call. The receipt must already be uploaded by the same user.
create or replace function public.create_team_with_receipt(p_team_id uuid, p_name text, p_receipt_path text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if p_team_id is null or p_receipt_path is null
     or left(p_receipt_path, 37) <> p_team_id::text || '/'
     or not exists (
       select 1 from storage.objects
       where bucket_id = 'receipts' and name = p_receipt_path and owner_id = v_uid::text
     ) then
    raise exception 'receipt_required';
  end if;

  perform set_config('quatathon.receipt_team', p_team_id::text, true);
  insert into public.teams (id, name, captain_id, status)
  values (p_team_id, btrim(coalesce(p_name, '')), v_uid, 'draft');
  perform set_config('quatathon.receipt_team', '', true);

  insert into public.payments (team_id, receipt_path, receipt_uploaded_at, status)
  values (p_team_id, p_receipt_path, now(), 'pending');

  return p_team_id;
end;
$$;

revoke all on function public.create_team_with_receipt(uuid, text, text) from public, anon;
grant execute on function public.create_team_with_receipt(uuid, text, text) to authenticated;

commit;
