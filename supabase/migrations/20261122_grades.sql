-- Переход на отбор школьников 7–12 классов: обязательное поле grade (7–12)
-- и санитарная проверка даты рождения (возраст от 8 до 25 лет на 2026-12-01).
begin;

alter table public.profiles
  add column if not exists grade smallint check (grade between 7 and 12);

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

notify pgrst, 'reload schema';

commit;
