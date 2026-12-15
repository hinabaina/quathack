import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, describe, it } from 'node:test';
import { parseEnv } from 'node:util';

// Integration tests for supabase/migrations/20261218_form_import.sql on the local Supabase stack:
// imported (Google Forms) profiles, completing them later, optional preferred role, expected members.

async function localSkip() {
  try {
    const config = parseEnv(await readFile(new URL('../.work/local-supabase.env', import.meta.url), 'utf8'));
    const health = await fetch(config.VITE_SUPABASE_URL + '/auth/v1/health', {
      headers: { apikey: config.VITE_SUPABASE_ANON_KEY }, signal: AbortSignal.timeout(3000),
    });
    return health.ok ? undefined : 'Local Supabase is not healthy';
  } catch {
    return 'Local Supabase is unreachable or not configured';
  }
}

const skip = await localSkip();

function psql(query) {
  return execFileSync('docker', [
    'exec', '-i', 'supabase_db_qt-supa', 'psql', '-U', 'postgres', '-X', '-v', 'ON_ERROR_STOP=1', '-tAc', query,
  ], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}

// Runs statements in a transaction that is always rolled back; returns the first error or null.
function errorOf(statements) {
  try {
    psql(`begin; ${statements}; rollback;`);
  } catch (error) {
    const match = /ERROR:\s+(.+)/.exec(String(error.stderr));
    if (match) return match[1].trim();
    throw error;
  }
  return null;
}

const ids = [];
function authUser() {
  const id = randomUUID();
  ids.push(id);
  psql(`insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
        values ('${id}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
                'qt-form-${id}@example.kz', '{}', now(), now())`);
  return id;
}
// Acts as the signed-in user `id` inside the current transaction.
const asUser = (id) => `set local role authenticated;
  select set_config('request.jwt.claim.sub', '${id}', true),
         set_config('request.jwt.claims', '{"sub":"${id}","role":"authenticated"}', true)`;
const importedProfile = (id, extra = '') => `insert into public.profiles (id, full_name, school_or_university, role, participation, consent_at, source${extra ? ', ' + extra.split('=')[0] : ''})
  values ('${id}', 'Импорт Тест', 'Школа №1', 'participant', 'captain', now(), 'google_form'${extra ? ', ' + extra.split('=')[1] : ''})`;

describe('Supabase Google Forms import', { skip, concurrency: false }, () => {
  after(() => {
    if (!ids.length) return;
    const list = ids.map((i) => `'${i}'`).join(',');
    psql(`delete from public.teams where captain_id in (${list})`);
    psql(`delete from auth.users where id in (${list})`);
  });

  it('creates an imported profile without birth date, education, phone or role', () => {
    const id = authUser();
    psql(importedProfile(id));
    const row = psql(`select source || '|' || coalesce(birth_date::text, '-') || '|' || coalesce(phone, '-') || '|' || coalesce(education_level, '-') from public.profiles where id = '${id}'`);
    assert.equal(row, 'google_form|-|-|-');
  });

  it('site profiles still require a birth date, a phone and education', () => {
    const id = authUser();
    const base = `insert into public.profiles (id, full_name, school_or_university, role, participation, consent_at`;
    assert.match(errorOf(`${base}, phone, grade) values ('${id}', 'Сайт Тест', 'Школа', 'participant', 'solo', now(), '+77001234567', 9)`), /invalid_birth_date|profiles_participant_fields_check/);
    assert.match(errorOf(`${base}, birth_date, grade) values ('${id}', 'Сайт Тест', 'Школа', 'participant', 'solo', now(), '2010-01-01', 9)`), /invalid_phone|profiles_participant_fields_check/);
    assert.match(errorOf(`${base}, birth_date, phone) values ('${id}', 'Сайт Тест', 'Школа', 'participant', 'solo', now(), '2010-01-01', '+77001234567')`), /grade_required/);
  });

  it('preferred role is optional; participation is still required', () => {
    const id = authUser();
    const base = `insert into public.profiles (id, full_name, school_or_university, role, consent_at, phone, birth_date, grade`;
    assert.equal(errorOf(`${base}, participation) values ('${id}', 'Без Роли', 'Школа', 'participant', now(), '+77001234567', '2010-01-01', 9, 'solo')`), null);
    assert.match(errorOf(`${base}) values ('${id}', 'Без Роли', 'Школа', 'participant', now(), '+77001234567', '2010-01-01', 9)`), /participation_required/);
  });

  it('the owner completes the imported profile with the usual checks', () => {
    const id = authUser();
    psql(importedProfile(id));
    const update = (set) => errorOf(`${asUser(id)}; update public.profiles set ${set} where id = '${id}'`);
    assert.match(update(`birth_date = '2018-12-27'`), /invalid_birth_date/);
    assert.match(update(`birth_date = '2000-12-26'`), /invalid_birth_date/);
    assert.match(update(`education_level = 'school'`), /grade_required/);
    assert.match(update(`education_level = 'college', course = 2`), /education_not_allowed/);
    assert.match(update(`phone = '87001234567'`), /invalid_phone/);
    psql(`begin; ${asUser(id)}; update public.profiles set birth_date = '2014-12-26', education_level = 'school',
      grade = 7, phone = '+77001234567', preferred_role = 'ml' where id = '${id}'; commit;`);
    assert.equal(psql(`select birth_date, grade, phone, preferred_role from public.profiles where id = '${id}'`),
      '2014-12-26|7|+77001234567|ml');
    assert.equal(update('birth_date = null'), 'invalid_birth_date');
    assert.equal(update('grade = null, education_level = null'), 'grade_required');
  });

  it('users cannot change their own source or create imported profiles', () => {
    const id = authUser();
    psql(importedProfile(id));
    assert.match(errorOf(`${asUser(id)}; update public.profiles set source = 'site' where id = '${id}'`), /source_locked/);
    const other = authUser();
    assert.match(errorOf(`${asUser(other)}; ${importedProfile(other)}`), /source_locked|row-level security/);
  });

  it('expected members are visible to the team and admins only', () => {
    const captain = authUser();
    psql(importedProfile(captain));
    const teamId = psql(`insert into public.teams (name, captain_id, source, final_attendance) values ('Импорт ${captain.slice(0, 6)}', '${captain}', 'google_form', 'all') returning id`).split('\n')[0];
    psql(`insert into public.team_expected_members (team_id, position, full_name, telegram, school, city)
          values ('${teamId}', 2, 'Участник Второй', 'second_member', 'Школа', 'Ақтөбе')`);
    const outsider = authUser();
    psql(`insert into public.profiles (id, full_name, school_or_university, role, participation, consent_at, phone, birth_date, grade)
          values ('${outsider}', 'Чужой', 'Школа', 'participant', 'solo', now(), '+77001234567', '2010-01-01', 9)`);
    const seen = (uid) => psql(`begin; ${asUser(uid)}; select count(*) from public.team_expected_members where team_id = '${teamId}'; rollback;`).split('\n').find((l) => /^\d+$/.test(l));
    assert.equal(seen(captain), '1');
    assert.equal(seen(outsider), '0');
    assert.match(errorOf(`${asUser(captain)}; insert into public.team_expected_members (team_id, position, full_name) values ('${teamId}', 3, 'Не админ')`), /permission denied|row-level security/);
    assert.equal(psql(`select source || '|' || final_attendance from public.teams where id = '${teamId}'`), 'google_form|all');
  });
});
