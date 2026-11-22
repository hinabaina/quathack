-- Team application fee (4 000 KZT after 2026-11-29 23:59:59+05) and Kaspi receipt uploads.
begin;

-- 1. registration_settings: fee amount and free-week cutoff
alter table public.registration_settings
  add column if not exists team_fee_kzt integer not null default 4000,
  add column if not exists fee_free_until timestamptz not null default '2026-11-29 23:59:59+05';

insert into public.registration_settings (opens_at, closes_at, team_fee_kzt, fee_free_until)
values ('2026-11-23 00:00:00+05', '2026-12-03 23:59:59+05', 4000, '2026-11-29 23:59:59+05')
on conflict (id) do nothing;

-- 2. payments: receipt upload columns, optional kaspi_transaction_id, rejection status
alter table public.payments
  add column if not exists amount_kzt integer,
  add column if not exists receipt_path text,
  add column if not exists receipt_uploaded_at timestamptz,
  add column if not exists reviewed_at timestamptz,
  add column if not exists reviewed_by uuid references public.profiles(id) on delete set null,
  add column if not exists review_note text;

alter table public.payments
  alter column kaspi_transaction_id drop not null;

do $$
declare
  v_constraint text;
begin
  for v_constraint in
    select c.conname
    from pg_constraint c
    where c.conrelid = 'public.payments'::regclass
      and c.contype = 'c'
      and (
        pg_get_constraintdef(c.oid) ilike '%kaspi_transaction_id%'
        or pg_get_constraintdef(c.oid) ilike '%status%'
        or c.conname in (
          'payments_kaspi_transaction_id_check',
          'payments_status_check',
          'payments_receipt_or_tx_check'
        )
      )
  loop
    execute format('alter table public.payments drop constraint if exists %I', v_constraint);
  end loop;
end
$$;

alter table public.payments
  add constraint payments_kaspi_transaction_id_check
    check (kaspi_transaction_id is null or length(trim(kaspi_transaction_id)) >= 3),
  add constraint payments_status_check
    check (status in ('pending', 'confirmed', 'rejected')),
  add constraint payments_receipt_or_tx_check
    check (
      (kaspi_transaction_id is not null and length(trim(kaspi_transaction_id)) >= 3)
      or (receipt_path is not null and length(trim(receipt_path)) > 0)
    );

-- At most one active (pending or confirmed) payment per team; rejected rows stay in history.
create unique index if not exists idx_payments_one_active_per_team
  on public.payments (team_id)
  where (status in ('pending', 'confirmed'));

-- Payments RLS: team members/captain and admins can read; captain creates/updates own pending; admins confirm/reject.
drop policy if exists "payments_select_captain_or_admin" on public.payments;
drop policy if exists "payments_select_team_or_admin" on public.payments;
create policy "payments_select_team_or_admin"
  on public.payments for select to authenticated
  using (
    public.is_team_captain(team_id)
    or public.is_team_member(team_id)
    or public.is_admin()
  );

drop policy if exists "payments_insert_captain" on public.payments;
create policy "payments_insert_captain"
  on public.payments for insert to authenticated
  with check (
    public.is_team_captain(team_id)
    and status = 'pending'
    and confirmed_by is null
    and confirmed_at is null
    and reviewed_by is null
    and reviewed_at is null
    and review_note is null
  );

drop policy if exists "payments_update_captain_pending" on public.payments;
create policy "payments_update_captain_pending"
  on public.payments for update to authenticated
  using (
    public.is_team_captain(team_id)
    and status = 'pending'
  )
  with check (
    public.is_team_captain(team_id)
    and status = 'pending'
    and confirmed_by is null
    and confirmed_at is null
    and reviewed_by is null
    and reviewed_at is null
    and review_note is null
  );

drop policy if exists "payments_update_admin_only" on public.payments;
create policy "payments_update_admin_only"
  on public.payments for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Explicit table GRANTs required on SQL-provisioned production projects.
grant select on public.registration_settings to anon, authenticated;
grant select, insert, update on public.payments to authenticated;

-- 3. Helper: whether a team requires an application fee (created after fee_free_until).
create or replace function public.team_fee_required(p_team_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.teams t
    join public.registration_settings rs on rs.id
    where t.id = p_team_id
      and t.created_at > rs.fee_free_until
  );
$$;

revoke all on function public.team_fee_required(uuid) from public;
grant execute on function public.team_fee_required(uuid) to authenticated;

-- 4. Private Storage bucket for receipts (<= 5 MB, jpg/png/webp/heic or pdf).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'receipts',
  'receipts',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf']
)
on conflict (id) do nothing;

drop policy if exists "receipts_select_captain_or_admin" on storage.objects;
create policy "receipts_select_captain_or_admin"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'receipts'
    and (
      public.is_admin()
      or case
        when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          then public.is_team_captain(((storage.foldername(name))[1])::uuid)
        else false
      end
    )
  );

drop policy if exists "receipts_insert_captain" on storage.objects;
create policy "receipts_insert_captain"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'receipts'
    and case
      when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then public.is_team_captain(((storage.foldername(name))[1])::uuid)
      else false
    end
  );

drop policy if exists "receipts_update_captain" on storage.objects;
create policy "receipts_update_captain"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'receipts'
    and case
      when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then public.is_team_captain(((storage.foldername(name))[1])::uuid)
      else false
    end
  )
  with check (
    bucket_id = 'receipts'
    and case
      when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then public.is_team_captain(((storage.foldername(name))[1])::uuid)
      else false
    end
  );

drop policy if exists "receipts_delete_captain" on storage.objects;
create policy "receipts_delete_captain"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'receipts'
    and case
      when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then public.is_team_captain(((storage.foldername(name))[1])::uuid)
      else false
    end
  );

notify pgrst, 'reload schema';

commit;
