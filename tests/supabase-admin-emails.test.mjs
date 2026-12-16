import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, describe, it } from 'node:test';
import { parseEnv } from 'node:util';

// Tests for supabase/migrations/20261226_admin_emails.sql on the local Supabase stack:
// participant login emails for the admin search, admins only, staff accounts excluded.

async function localSkip() {
  try {
    const config = parseEnv(await readFile(new URL('../.work/local-supabase.env', import.meta.url), 'utf8'));
    if (config.VITE_SUPABASE_URL !== 'http://127.0.0.1:54321') return 'Local Supabase only';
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
    'exec', '-i', 'supabase_db_qt-supa', 'psql', '-U', 'postgres', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-tAc', query,
  ], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}
const lastLine = (text) => text.split('\n').filter(Boolean).pop();
const asUser = (id) => `set local role authenticated;
  select set_config('request.jwt.claim.sub', '${id}', true),
         set_config('request.jwt.claims', '{"sub":"${id}","role":"authenticated"}', true)`;
const inRollback = (statements) => lastLine(psql(`begin; ${statements}; rollback;`));

const ids = [];
function account(role) {
  const id = randomUUID();
  ids.push(id);
  psql(`insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
        values ('${id}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
                'qt-mail-${id}@example.kz', '{}', now(), now());
        insert into public.profiles (id, full_name, school_or_university, role, participation, consent_at, phone,
                                     birth_date, grade)
        values ('${id}', 'Mail ${id.slice(0, 8)}', 'Школа', 'participant', 'solo', '2026-12-14 10:00+05',
                '+77001234567', '2010-01-01', 9)`);
  if (role !== 'participant') psql(`update public.profiles set role = '${role}' where id = '${id}'`);
  return id;
}
const emailsAs = (user) => inRollback(`${asUser(user)};
  select coalesce(string_agg(email, ' '), '') from public.admin_participant_emails()`);

describe('Admin participant emails', { skip, concurrency: false }, () => {
  after(() => {
    if (ids.length) psql(`delete from auth.users where id in (${ids.map((i) => `'${i}'`).join(',')})`);
  });

  it('returns participant and captain emails to an admin, without staff accounts', () => {
    const participant = account('participant');
    const captain = account('captain');
    const judge = account('judge');
    const staff = account('staff');
    const admin = account('admin');
    const list = emailsAs(admin);
    assert.ok(!list.includes(`qt-mail-${staff}@example.kz`));
    assert.ok(list.includes(`qt-mail-${participant}@example.kz`));
    assert.ok(list.includes(`qt-mail-${captain}@example.kz`));
    assert.ok(!list.includes(`qt-mail-${judge}@example.kz`));
    assert.ok(!list.includes(`qt-mail-${admin}@example.kz`));
  });

  it('refuses non-admin roles and anonymous callers', () => {
    for (const role of ['participant', 'captain', 'staff', 'judge']) {
      const user = account(role);
      assert.throws(() => emailsAs(user), /forbidden/);
    }
    assert.throws(() => inRollback(`set local role anon; select count(*) from public.admin_participant_emails()`),
      /permission denied/);
  });
});
