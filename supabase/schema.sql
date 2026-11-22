-- =============================================================================
-- QUATATHON 2026 — Supabase PostgreSQL Schema & Row Level Security (RLS)
-- =============================================================================
-- ВАЖНО перед запуском:
-- 1. В Supabase Dashboard -> Authentication -> Providers -> Email
--    включите "Confirm email" (подтверждение email при регистрации).
-- 2. В функции public.submission_deadline() ниже замените дату-заглушку
--    [ДЕДЛАЙН_СДАЧИ] на утверждённый дедлайн (совпадающий с src/config.js).
-- 3. Ключ service_role НИКОГДА не добавляйте во фронтенд (.env).
-- =============================================================================

create extension if not exists pgcrypto;

-- -----------------------------------------------------------------------------
-- 1. Единая точка хранения дедлайна сдачи в БД ([ДЕДЛАЙН_СДАЧИ])
-- -----------------------------------------------------------------------------
create or replace function public.submission_deadline()
returns timestamptz
language sql
stable
as $$
  -- [ДЕДЛАЙН_СДАЧИ]: замените на утверждённую дату (UTC+5, время Казахстана)
  select '2026-12-07T23:59:59+05:00'::timestamptz;
$$;

-- -----------------------------------------------------------------------------
-- 2. Таблицы
-- -----------------------------------------------------------------------------

-- 2.1 Профили участников
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null check (length(trim(full_name)) >= 2),
  birth_date date not null,
  phone text not null check (length(trim(phone)) >= 6),
  school_or_university text not null check (length(trim(school_or_university)) >= 2),
  grade smallint check (grade between 7 and 12),
  role text not null default 'participant'
    check (role in ('participant', 'captain', 'judge', 'admin')),
  judge_case_id text
    check (judge_case_id is null or judge_case_id in ('olzha', 'alur')),
  created_at timestamptz not null default now(),
  participation text check (participation in ('captain', 'member', 'solo')),
  preferred_role text check (preferred_role in ('backend', 'frontend', 'ml', 'design', 'pm')),
  consent_at timestamptz
);

-- 2.2 Команды
create table if not exists public.teams (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) >= 2 and char_length(name) <= 80),
  case_id text not null check (case_id in ('olzha', 'alur')),
  captain_id uuid not null references public.profiles(id) on delete restrict,
  status text not null default 'draft'
    check (status in ('draft', 'paid', 'submitted', 'finalist', 'rejected')),
  created_at timestamptz not null default now()
);

-- 2.3 Состав команд (от 2 до 4 участников; 1 участник — 1 команда)
create table if not exists public.team_members (
  team_id uuid not null references public.teams(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  role_in_team text not null
    check (role_in_team in ('backend', 'frontend', 'ml', 'design', 'pm')),
  created_at timestamptz not null default now(),
  unique (team_id, profile_id),
  unique (profile_id)
);

-- 2.4 Оплаты (чек Kaspi в Storage или legacy Kaspi transaction ID)
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  kaspi_transaction_id text,
  amount numeric(12, 2),
  amount_kzt integer,
  receipt_path text,
  receipt_uploaded_at timestamptz,
  status text not null default 'pending',
  confirmed_by uuid references public.profiles(id) on delete set null,
  confirmed_at timestamptz,
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz not null default now(),
  constraint payments_kaspi_transaction_id_check
    check (kaspi_transaction_id is null or length(trim(kaspi_transaction_id)) >= 3),
  constraint payments_status_check
    check (status in ('pending', 'confirmed', 'rejected')),
  constraint payments_receipt_or_tx_check
    check (
      (kaspi_transaction_id is not null and length(trim(kaspi_transaction_id)) >= 3)
      or (receipt_path is not null and length(trim(receipt_path)) > 0)
    )
);

create unique index if not exists idx_payments_one_active_per_team
  on public.payments (team_id)
  where (status in ('pending', 'confirmed'));

-- 2.5 Сдачи проектов (строго ссылками https://, без Storage)
create table if not exists public.submissions (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null unique references public.teams(id) on delete cascade,
  repo_url text not null check (repo_url ~ '^https://'),
  video_url text not null check (video_url ~ '^https://'),
  pdf_url text not null check (pdf_url ~ '^https://'),
  demo_url text check (demo_url is null or demo_url = '' or demo_url ~ '^https://'),
  description text not null check (char_length(description) <= 500),
  data_sources text not null default '',
  self_made_confirmed boolean not null check (self_made_confirmed = true),
  links_verified boolean not null default false,
  verified_by uuid references public.profiles(id) on delete set null,
  verified_at timestamptz,
  submitted_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2.6 Лобби команд («Ищу команду» / «Ищу участника»)
create table if not exists public.lobby_posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles(id) on delete cascade,
  team_id uuid references public.teams(id) on delete set null,
  type text not null check (type in ('need_team', 'need_member')),
  case_id text not null check (case_id in ('olzha', 'alur')),
  skills text[] not null default '{}',
  text text not null check (length(trim(text)) > 0 and char_length(text) <= 300),
  created_at timestamptz not null default now(),
  is_active boolean not null default true
);

-- Не больше одной активной записи в лобби на пользователя
create unique index if not exists lobby_posts_one_active_per_author
  on public.lobby_posts (author_id)
  where (is_active = true);

-- 2.7 Архив согласий родителей, полученных ранее
create table if not exists public.parental_consents (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  parent_name text not null check (length(trim(parent_name)) >= 2),
  parent_contact text not null check (length(trim(parent_contact)) >= 5),
  confirmed_at timestamptz not null default now()
);

-- 2.8 Одна строка с расписанием регистрации и параметрами взноса (UTC+5).
create table if not exists public.registration_settings (
  id boolean primary key default true check (id),
  opens_at timestamptz not null,
  closes_at timestamptz not null,
  team_fee_kzt integer not null default 4000,
  fee_free_until timestamptz not null default '2026-11-29 23:59:59+05'
);

insert into public.registration_settings (opens_at, closes_at, team_fee_kzt, fee_free_until)
values ('2026-11-23 00:00:00+05', '2026-12-03 23:59:59+05', 4000, '2026-11-29 23:59:59+05')
on conflict (id) do nothing;

update public.registration_settings
set closes_at = '2026-12-03 23:59:59+05'
where id and closes_at = '2026-11-30 23:59:59+05';

-- Индексы для частых запросов
create index if not exists idx_teams_captain on public.teams(captain_id);
create index if not exists idx_team_members_team on public.team_members(team_id);
create index if not exists idx_payments_team on public.payments(team_id);
create index if not exists idx_lobby_posts_active on public.lobby_posts(is_active, created_at desc);

-- -----------------------------------------------------------------------------
-- 3. Вспомогательные SECURITY DEFINER функции (исключают рекурсию в RLS)
-- -----------------------------------------------------------------------------

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  );
$$;

create or replace function public.is_team_member(p_team_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.team_members
    where team_id = p_team_id and profile_id = auth.uid()
  );
$$;

create or replace function public.is_team_captain(p_team_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.teams
    where id = p_team_id and captain_id = auth.uid()
  );
$$;

create or replace function public.is_judge_for_team(p_team_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles pr
    join public.teams t on t.id = p_team_id
    where pr.id = auth.uid()
      and pr.role = 'judge'
      and pr.judge_case_id = t.case_id
  );
$$;

create or replace function public.team_member_count(p_team_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::integer
  from public.team_members
  where team_id = p_team_id;
$$;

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

-- -----------------------------------------------------------------------------
-- 4. Триггеры целостности и безопасности
-- -----------------------------------------------------------------------------

-- 4.1 Запрет самостоятельной смены роли пользователем (роль при регистрации всегда 'participant')
create or replace function public.enforce_profile_role_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Если запрос идёт не от admin и не из доверенного системного контекста (auth.uid() is not null)
  if auth.uid() is not null and not public.is_admin() then
    if tg_op = 'INSERT' then
      new.role := 'participant';
      new.judge_case_id := null;
    elsif tg_op = 'UPDATE' then
      -- participant → captain выполняет только триггер on_team_created (вложенный вызов)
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

drop trigger if exists trg_profiles_role_guard on public.profiles;
create trigger trg_profiles_role_guard
  before insert or update on public.profiles
  for each row execute function public.enforce_profile_role_guard();

-- 4.1.1 Правила регистрации участников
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

  if new.grade is null or new.grade not between 7 and 12 then
    raise exception 'grade_required';
  end if;

  if new.birth_date is null or
     extract(year from age(date '2026-12-01', new.birth_date)) not between 8 and 25 then
    raise exception 'invalid_birth_date';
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

-- 4.1.2 Автоматическое создание профиля при регистрации в auth.users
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
  if v_meta ?| array['full_name', 'birth_date', 'phone', 'school_or_university', 'grade',
                     'participation', 'preferred_role', 'consent_at', 'registration_lang'] then
    insert into public.profiles (
      id, full_name, birth_date, phone, school_or_university, grade, role,
      participation, preferred_role, consent_at
    ) values (
      new.id, trim(v_meta->>'full_name'), nullif(trim(v_meta->>'birth_date'), '')::date,
      trim(v_meta->>'phone'), trim(v_meta->>'school_or_university'),
      nullif(trim(v_meta->>'grade'), '')::smallint, 'participant',
      nullif(v_meta->>'participation', ''), nullif(v_meta->>'preferred_role', ''),
      nullif(v_meta->>'consent_at', '')::timestamptz
    );
  end if;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

-- 4.2 Автоматическое добавление капитана в team_members при создании команды
--     и повышение роли с 'participant' до 'captain' (не затрагивая admin/judge)
create or replace function public.on_team_created()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.team_members (team_id, profile_id, role_in_team)
  values (new.id, new.captain_id, 'pm')
  on conflict (team_id, profile_id) do nothing;

  update public.profiles
  set role = 'captain'
  where id = new.captain_id and role = 'participant';

  return new;
end;
$$;

drop trigger if exists trg_team_created on public.teams;
create trigger trg_team_created
  after insert on public.teams
  for each row execute function public.on_team_created();

-- 4.3 Ограничение максимума участников команды (не более 4 человек)
create or replace function public.enforce_team_max_members()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  current_cnt integer;
begin
  select count(*) into current_cnt
  from public.team_members
  where team_id = new.team_id;

  if current_cnt >= 4 then
    raise exception 'В команде может быть не более 4 участников';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_team_max_members on public.team_members;
create trigger trg_team_max_members
  before insert on public.team_members
  for each row execute function public.enforce_team_max_members();

-- 4.4 Проверка состава команды (от 2 до 4 человек) при сдаче проекта и защита admin-полей
create or replace function public.enforce_submission_rules()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  cnt integer;
begin
  new.updated_at := now();

  -- Обычный капитан не может менять поля ручной проверки администратором
  if auth.uid() is not null and not public.is_admin() then
    if tg_op = 'INSERT' then
      new.links_verified := false;
      new.verified_by := null;
      new.verified_at := null;
    elsif tg_op = 'UPDATE' then
      new.links_verified := old.links_verified;
      new.verified_by := old.verified_by;
      new.verified_at := old.verified_at;
    end if;

    -- Команда должна состоять из 2–4 участников
    cnt := public.team_member_count(new.team_id);
    if cnt < 2 or cnt > 4 then
      raise exception 'Для сдачи проекта в команде должно быть от 2 до 4 участников';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_submission_rules on public.submissions;
create trigger trg_submission_rules
  before insert or update on public.submissions
  for each row execute function public.enforce_submission_rules();

-- 4.5 Обновление статуса команды на 'submitted' после первой сдачи
create or replace function public.on_submission_saved()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.teams
  set status = 'submitted'
  where id = new.team_id and status in ('draft', 'paid');
  return new;
end;
$$;

drop trigger if exists trg_submission_saved on public.submissions;
create trigger trg_submission_saved
  after insert on public.submissions
  for each row execute function public.on_submission_saved();

-- 4.6 Обновление статуса команды на 'paid' при подтверждении оплаты администратором
create or replace function public.on_payment_confirmed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'confirmed' and (old.status is distinct from 'confirmed') then
    update public.teams
    set status = 'paid'
    where id = new.team_id and status = 'draft';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_payment_confirmed on public.payments;
create trigger trg_payment_confirmed
  after update on public.payments
  for each row execute function public.on_payment_confirmed();

-- -----------------------------------------------------------------------------
-- 5. Безопасные RPC-функции для клиентского интерфейса
-- -----------------------------------------------------------------------------

-- 5.1 Присоединение участника к команде по ID команды (проверка лимита 2–4 и уникальности)
create or replace function public.join_team_by_id(
  p_team_id uuid,
  p_role_in_team text default 'backend'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_team record;
  v_cnt integer;
begin
  if v_uid is null then
    raise exception 'Требуется авторизация';
  end if;

  if p_role_in_team not in ('backend', 'frontend', 'ml', 'design', 'pm') then
    raise exception 'Некорректная роль в команде';
  end if;

  select id, name, case_id, status into v_team
  from public.teams
  where id = p_team_id;

  if not found then
    raise exception 'Команда с таким ID не найдена';
  end if;

  if exists (select 1 from public.team_members where profile_id = v_uid) then
    raise exception 'Вы уже состоите в команде';
  end if;

  select count(*) into v_cnt
  from public.team_members
  where team_id = p_team_id;

  if v_cnt >= 4 then
    raise exception 'В команде уже максимум участников (4)';
  end if;

  insert into public.team_members (team_id, profile_id, role_in_team)
  values (p_team_id, v_uid, p_role_in_team);

  return jsonb_build_object(
    'team_id', v_team.id,
    'name', v_team.name,
    'case_id', v_team.case_id
  );
end;
$$;

-- 5.2 Получение имён участников своей команды без ослабления RLS таблицы profiles
create or replace function public.get_team_roster(p_team_id uuid)
returns table (
  profile_id uuid,
  full_name text,
  role_in_team text,
  is_captain boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select
    tm.profile_id,
    pr.full_name,
    tm.role_in_team,
    (t.captain_id = tm.profile_id) as is_captain
  from public.team_members tm
  join public.profiles pr on pr.id = tm.profile_id
  join public.teams t on t.id = tm.team_id
  where tm.team_id = p_team_id
    and (public.is_team_member(p_team_id) or public.is_admin());
$$;

-- 5.3 Раскрытие контакта автора записи в лобби ТОЛЬКО для авторизованных пользователей
create or replace function public.get_lobby_post_contact(p_post_id uuid)
returns table (
  author_name text,
  phone text,
  school_or_university text
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Для просмотра контакта необходимо войти в аккаунт';
  end if;

  return query
  select pr.full_name, pr.phone, pr.school_or_university
  from public.lobby_posts lp
  join public.profiles pr on pr.id = lp.author_id
  where lp.id = p_post_id and lp.is_active = true;
end;
$$;

-- 5.4 Публичная лента лобби (без телефонов — контакты только по кнопке «Показать контакт»)
create or replace function public.list_active_lobby_posts()
returns table (
  id uuid,
  author_id uuid,
  author_name text,
  team_id uuid,
  type text,
  case_id text,
  skills text[],
  text text,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    lp.id,
    lp.author_id,
    pr.full_name as author_name,
    lp.team_id,
    lp.type,
    lp.case_id,
    lp.skills,
    lp.text,
    lp.created_at
  from public.lobby_posts lp
  join public.profiles pr on pr.id = lp.author_id
  where lp.is_active = true
  order by lp.created_at desc;
$$;

-- -----------------------------------------------------------------------------
-- 6. ROW LEVEL SECURITY (RLS) — включено на ВСЕХ таблицах
-- -----------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.teams enable row level security;
alter table public.team_members enable row level security;
alter table public.payments enable row level security;
alter table public.submissions enable row level security;
alter table public.lobby_posts enable row level security;
alter table public.parental_consents enable row level security;

-- ---- registration_settings ----
alter table public.registration_settings enable row level security;
revoke all on public.registration_settings from public, anon, authenticated;

drop policy if exists "registration_settings_select_all" on public.registration_settings;
create policy "registration_settings_select_all"
  on public.registration_settings for select to anon, authenticated
  using (true);

drop policy if exists "registration_settings_update_admin" on public.registration_settings;
create policy "registration_settings_update_admin"
  on public.registration_settings for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- ---- profiles ----
drop policy if exists "profiles_select_own_or_admin" on public.profiles;
create policy "profiles_select_own_or_admin"
  on public.profiles for select
  using (id = auth.uid() or public.is_admin());

drop policy if exists "profiles_insert_own_participant" on public.profiles;
create policy "profiles_insert_own_participant"
  on public.profiles for insert
  with check (id = auth.uid() and role = 'participant' and judge_case_id is null);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
  on public.profiles for update
  using (id = auth.uid())
  with check (id = auth.uid());

-- ---- teams ----
drop policy if exists "teams_select_member_or_admin" on public.teams;
create policy "teams_select_member_or_admin"
  on public.teams for select
  using (
    captain_id = auth.uid()
    or public.is_team_member(id)
    or public.is_admin()
    or public.is_judge_for_team(id)
  );

drop policy if exists "teams_insert_captain" on public.teams;
create policy "teams_insert_captain"
  on public.teams for insert
  with check (
    captain_id = auth.uid()
    and status = 'draft'
  );

drop policy if exists "teams_update_captain_or_admin" on public.teams;
create policy "teams_update_captain_or_admin"
  on public.teams for update
  using (captain_id = auth.uid() or public.is_admin())
  with check (
    public.is_admin()
    or (captain_id = auth.uid() and status in ('draft', 'paid', 'submitted'))
  );

-- ---- team_members ----
drop policy if exists "team_members_select_member_or_admin" on public.team_members;
create policy "team_members_select_member_or_admin"
  on public.team_members for select
  using (public.is_team_member(team_id) or public.is_admin());

drop policy if exists "team_members_insert_captain" on public.team_members;
create policy "team_members_insert_captain"
  on public.team_members for insert
  with check (public.is_team_captain(team_id));

drop policy if exists "team_members_delete_captain_or_self_or_admin" on public.team_members;
create policy "team_members_delete_captain_or_self_or_admin"
  on public.team_members for delete
  using (
    public.is_team_captain(team_id)
    or profile_id = auth.uid()
    or public.is_admin()
  );

-- ---- payments ----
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

-- ---- submissions ----
drop policy if exists "submissions_select_team_admin_judge" on public.submissions;
create policy "submissions_select_team_admin_judge"
  on public.submissions for select
  using (
    public.is_team_member(team_id)
    or public.is_admin()
    or public.is_judge_for_team(team_id)
  );

drop policy if exists "submissions_insert_captain_before_deadline" on public.submissions;
create policy "submissions_insert_captain_before_deadline"
  on public.submissions for insert
  with check (
    public.is_team_captain(team_id)
    and now() < public.submission_deadline()
  );

drop policy if exists "submissions_update_captain_before_deadline_or_admin" on public.submissions;
create policy "submissions_update_captain_before_deadline_or_admin"
  on public.submissions for update
  using (
    (public.is_team_captain(team_id) and now() < public.submission_deadline())
    or public.is_admin()
  )
  with check (
    (public.is_team_captain(team_id) and now() < public.submission_deadline())
    or public.is_admin()
  );

-- ---- lobby_posts ----
drop policy if exists "lobby_posts_select_authenticated" on public.lobby_posts;
create policy "lobby_posts_select_authenticated"
  on public.lobby_posts for select
  using (auth.uid() is not null);

drop policy if exists "lobby_posts_insert_author" on public.lobby_posts;
create policy "lobby_posts_insert_author"
  on public.lobby_posts for insert
  with check (author_id = auth.uid());

drop policy if exists "lobby_posts_update_author" on public.lobby_posts;
create policy "lobby_posts_update_author"
  on public.lobby_posts for update
  using (author_id = auth.uid() or public.is_admin())
  with check (author_id = auth.uid() or public.is_admin());

drop policy if exists "lobby_posts_delete_author" on public.lobby_posts;
create policy "lobby_posts_delete_author"
  on public.lobby_posts for delete
  using (author_id = auth.uid() or public.is_admin());

-- ---- parental_consents ----
drop policy if exists "parental_consents_select_admin_only" on public.parental_consents;
create policy "parental_consents_select_admin_only"
  on public.parental_consents for select
  using (public.is_admin());

drop policy if exists "parental_consents_insert_own" on public.parental_consents;
create policy "parental_consents_insert_own"
  on public.parental_consents for insert
  with check (profile_id = auth.uid());

drop policy if exists "parental_consents_update_admin_only" on public.parental_consents;
create policy "parental_consents_update_admin_only"
  on public.parental_consents for update
  using (public.is_admin())
  with check (public.is_admin());

-- =============================================================================
-- 7. НАЗНАЧЕНИЕ АДМИНИСТРАТОРА ВРУЧНУЮ (выполнять отдельно в SQL Editor)
-- =============================================================================
-- В интерфейсе сайта нет способа выдать роль admin.
-- Чтобы назначить администратора, выполните вручную (заменив email):
--
-- update public.profiles
-- set role = 'admin'
-- where id = (
--   select id from auth.users where email = 'admin@example.com' limit 1
-- );
--
-- Чтобы назначить члена жюри на конкретный кейс ('olzha' или 'alur'):
--
-- update public.profiles
-- set role = 'judge', judge_case_id = 'olzha'
-- where id = (
--   select id from auth.users where email = 'judge@example.com' limit 1
-- );

-- Table privileges for the portal API. RLS policies decide which rows are accessible.
revoke select, insert, update, delete on
  public.profiles, public.teams, public.team_members, public.payments,
  public.submissions, public.lobby_posts, public.parental_consents, public.registration_settings
  from anon, authenticated;

grant select, insert, update on
  public.profiles, public.teams, public.payments, public.submissions, public.parental_consents
  to authenticated;
grant select, insert, delete on public.team_members to authenticated;
grant select, insert, update, delete on public.lobby_posts to authenticated;

grant select on public.registration_settings to anon, authenticated;
grant update (opens_at, closes_at) on public.registration_settings to authenticated;

revoke all on function public.team_fee_required(uuid) from public;
grant execute on function public.team_fee_required(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 8. Хранилище чеков оплаты (private bucket 'receipts')
-- -----------------------------------------------------------------------------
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
