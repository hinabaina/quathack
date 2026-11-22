-- Регистрация участника и создание профиля выполняются в одной транзакции с auth.users.
begin;

-- Одна строка с расписанием регистрации (UTC+5).
create table if not exists public.registration_settings (
  id boolean primary key default true check (id),
  opens_at timestamptz not null,
  closes_at timestamptz not null
);

insert into public.registration_settings (opens_at, closes_at)
values ('2026-11-23 00:00:00+05', '2026-12-03 23:59:59+05')
on conflict (id) do nothing;

update public.registration_settings
set closes_at = '2026-12-03 23:59:59+05'
where id and closes_at = '2026-11-30 23:59:59+05';

alter table public.registration_settings enable row level security;
revoke all on public.registration_settings from public, anon, authenticated;
grant select on public.registration_settings to anon, authenticated;
grant update (opens_at, closes_at) on public.registration_settings to authenticated;

drop policy if exists "registration_settings_select_all" on public.registration_settings;
create policy "registration_settings_select_all"
  on public.registration_settings for select to anon, authenticated
  using (true);

drop policy if exists "registration_settings_update_admin" on public.registration_settings;
create policy "registration_settings_update_admin"
  on public.registration_settings for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Старые профили сохраняются. Заполненность новых полей проверяется при регистрации.
alter table public.profiles
  add column if not exists participation text check (participation in ('captain', 'member', 'solo')),
  add column if not exists preferred_role text check (preferred_role in ('backend', 'frontend', 'ml', 'design', 'pm')),
  add column if not exists consent_at timestamptz;

create or replace function public.enforce_participant_registration()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.registration_settings
    where id and now() between opens_at and closes_at
  ) then
    raise exception 'registration_closed';
  end if;

  if new.birth_date is null or
     extract(year from age(date '2026-12-01', new.birth_date)) not between 13 and 21 then
    raise exception 'age_out_of_range';
  end if;

  if new.consent_at is null then
    raise exception 'consent_required';
  end if;

  if new.phone is null or new.phone !~ '^\+7\d{10}$' then
    raise exception 'invalid_phone';
  end if;

  if new.participation is null or new.preferred_role is null then
    raise exception 'participation_required';
  end if;
  return new;
end;
$$;

-- PostgreSQL вызывает BEFORE-триггеры по алфавиту: сначала trg_profiles_role_guard.
drop trigger if exists trg_profiles_validate_registration on public.profiles;
create trigger trg_profiles_validate_registration
  before insert on public.profiles
  for each row when (new.role = 'participant')
  execute function public.enforce_participant_registration();

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
begin
  -- Учётным записям без регистрационных полей (например, созданным в Dashboard)
  -- профиль назначается отдельно. Неполную анкету проверяем как обычную регистрацию.
  if v_meta ?| array['full_name', 'birth_date', 'phone', 'school_or_university',
                     'participation', 'preferred_role', 'consent_at', 'registration_lang'] then
    insert into public.profiles (
      id, full_name, birth_date, phone, school_or_university, role,
      participation, preferred_role, consent_at
    ) values (
      new.id, trim(v_meta->>'full_name'), nullif(trim(v_meta->>'birth_date'), '')::date,
      trim(v_meta->>'phone'), trim(v_meta->>'school_or_university'), 'participant',
      nullif(v_meta->>'participation', ''), nullif(v_meta->>'preferred_role', ''),
      nullif(v_meta->>'consent_at', '')::timestamptz
    );
  end if;
  return new;
end;
$$;

-- Роль participant → captain меняет только триггер on_team_created (вложенный вызов триггера);
-- прямые изменения роли пользователем по-прежнему запрещены.
create or replace function public.enforce_profile_role_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    if tg_op = 'INSERT' then
      new.role := 'participant';
      new.judge_case_id := null;
    elsif tg_op = 'UPDATE' then
      if pg_trigger_depth() > 1 and old.role = 'participant' and new.role = 'captain'
         and new.judge_case_id is not distinct from old.judge_case_id then
        return new;
      end if;
      if new.role is distinct from old.role or new.judge_case_id is distinct from old.judge_case_id then
        raise exception 'Пользователю запрещено изменять собственную роль';
      end if;
    end if;
  end if;
  return new;
end;
$$;

notify pgrst, 'reload schema';
commit;
