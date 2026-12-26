import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { parseEnv } from 'node:util';
import { toSignUpMetadata } from '../shared/registration.js';

async function localConfig() {
  let config;
  try {
    config = parseEnv(await readFile(new URL('../.work/local-supabase.env', import.meta.url), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return { skip: 'Local Supabase config .work/local-supabase.env is missing' };
    throw error;
  }

  const { VITE_SUPABASE_URL: api, VITE_SUPABASE_ANON_KEY: key, MAILPIT_URL: mailpit } = config;
  assert.equal(api, 'http://127.0.0.1:54321');
  assert.equal(mailpit, 'http://127.0.0.1:54324');
  assert.ok(key, 'Set the local anon key in .work/local-supabase.env');
  try {
    const health = await fetch(api + '/auth/v1/health', {
      headers: { apikey: key }, redirect: 'error', signal: AbortSignal.timeout(3000),
    });
    if (!health.ok) return { skip: `Local Supabase health check returned HTTP ${health.status}` };
  } catch {
    return { skip: 'Local Supabase is unreachable at ' + api };
  }
  return { api, key, mailpit };
}

const { api, key, mailpit, skip } = await localConfig();
const password = 'LocalTest-' + randomUUID();
const run = randomUUID();
const emailFor = (name) => `qt-${run}-${name}@example.kz`;

function sql(query) {
  return execFileSync('docker', [
    'exec', '-i', 'supabase_db_qt-supa', 'psql', '-U', 'postgres', '-X', '-v', 'ON_ERROR_STOP=1', '-tAc', query,
  ], { encoding: 'utf8' }).trim();
}

function getWindow() {
  return JSON.parse(sql('select row_to_json(s) from public.registration_settings s where id'));
}

function metadata() {
  return toSignUpMetadata({
    fullName: 'Test Participant', birthDate: '2008-12-01', phone: '+77001234567',
    school: 'Test School', grade: 10, participation: 'captain', role: 'backend',
  }, 'en');
}

async function request(path, { method = 'GET', body, token } = {}) {
  const response = await fetch(api + path, {
    method,
    headers: {
      apikey: key, ...(token && { Authorization: 'Bearer ' + token }),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(10000),
  });
  const text = await response.text();
  return { status: response.status, data: text ? JSON.parse(text) : null };
}

function signup(email, data) {
  return request('/auth/v1/signup', { method: 'POST', body: { email, password, data } });
}

function login(email) {
  return request('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } });
}

function userCount(email) {
  return Number(sql(`select count(*) from auth.users where lower(email) = '${email.toLowerCase()}'`));
}

async function mailJson(path) {
  const response = await fetch(mailpit + path, { redirect: 'error', signal: AbortSignal.timeout(5000) });
  assert.equal(response.status, 200);
  return response.json();
}

async function confirmEmail(email) {
  for (let attempt = 0; attempt < 40; attempt++) {
    const { messages } = await mailJson('/api/v1/messages');
    const message = messages.find(({ To }) => To.some(({ Address }) => Address === email));
    if (message) {
      const { HTML, Text } = await mailJson('/api/v1/message/' + encodeURIComponent(message.ID));
      const urls = `${HTML}\n${Text}`.match(/https?:\/\/[^\s"'<>]+/g) ?? [];
      const link = urls.map((url) => new URL(url.replaceAll('&amp;', '&')))
        .find((url) => url.origin === api && url.pathname === '/auth/v1/verify');
      assert.ok(link, 'Expected a local GoTrue confirmation link in Mailpit');
      const response = await fetch(link, { redirect: 'manual', signal: AbortSignal.timeout(5000) });
      assert.ok([302, 303].includes(response.status), `Email confirmation returned ${response.status}`);
      return;
    }
    await delay(250);
  }
  assert.fail('No confirmation email received in local Mailpit');
}

async function assertRejected(email, data, message) {
  const result = await signup(email, data);
  assert.equal(result.status, 500);
  assert.equal(result.data.code, 'P0001');
  assert.equal(result.data.message, message);
  assert.equal(userCount(email), 0);
}

describe('Supabase participant registration', { skip, concurrency: false }, () => {
  // These tests create teams as participants; keep the free period open while they run
  // (after fee_free_until a team is created only with a receipt, see supabase-receipt-first.test.mjs).
  let feeFreeUntil;
  let teamWindow; // new teams are closed on 26.12.2026, so the tests open their own window
  before(() => {
    feeFreeUntil = sql("select fee_free_until from public.registration_settings where id");
    teamWindow = JSON.parse(sql("select json_build_object('teams_close_at', teams_close_at) from public.registration_settings where id"));
    sql("update public.registration_settings set teams_close_at = now() + interval '1 day' where id");
    sql("update public.registration_settings set fee_free_until = now() + interval '1 day' where id");
  });
  after(() => {
    if (feeFreeUntil) sql(`update public.registration_settings set fee_free_until = '${feeFreeUntil}' where id`);
    if (teamWindow) sql(`update public.registration_settings set teams_close_at = '${teamWindow.teams_close_at}' where id`);
  });
  let originalWindow;

  before(() => {
    originalWindow = getWindow();
    sql("update public.registration_settings set opens_at = now() - interval '1 day', closes_at = now() + interval '1 day' where id");
  });

  after(() => {
    if (originalWindow) {
      sql(`update public.registration_settings set opens_at = '${originalWindow.opens_at}',
           closes_at = '${originalWindow.closes_at}' where id`);
    }
    sql(`delete from auth.users where email like 'qt-${run}-%@example.kz'`);
  });

  describe('captain signup', () => {
    const email = emailFor('captain');
    const data = metadata();
    const teamId = randomUUID();
    let id, token, unconfirmed, teamRequest;

    before(async () => {
      const created = await signup(email, data);
      assert.equal(created.status, 200);
      assert.ok(created.data.identities.length > 0);
      id = created.data.id;
      unconfirmed = await login(email);
      await confirmEmail(email);
      const confirmed = await login(email);
      assert.equal(confirmed.status, 200);
      assert.equal(confirmed.data.user.id, id);
      assert.ok(confirmed.data.access_token && confirmed.data.refresh_token);
      token = confirmed.data.access_token;
      teamRequest = {
        method: 'POST', token, body: { id: teamId, name: 'Grants test', captain_id: id },
      };

      // Local Supabase normally grants CRUD automatically. Exercise the migration
      // from the production baseline, limiting this reset to the portal tables.
      const migration = await readFile(new URL('../supabase/migrations/20261122_grants.sql', import.meta.url), 'utf8');
      sql(`revoke select, insert, update, delete on public.profiles, public.teams, public.team_members,
           public.payments, public.submissions, public.lobby_posts, public.parental_consents,
           public.registration_settings from anon, authenticated;
           grant select on public.registration_settings to anon, authenticated`);
      try {
        const denied = await request('/rest/v1/teams', teamRequest);
        assert.equal(denied.status, 403);
        assert.equal(denied.data.code, '42501');
        assert.match(denied.data.message, /permission denied for table teams/);
      } finally {
        sql(migration);
      }
      sql(migration);
      // Revoking table privileges also drops column privileges granted by later migrations:
      // re-run the (idempotent) migrations that follow 20261122_grants.sql to restore the real state.
      const dir = new URL('../supabase/migrations/', import.meta.url);
      const later = (await readdir(dir)).filter((f) => f.endsWith('.sql') && f > '20261122_grants.sql').sort();
      for (const file of later) {
        execFileSync('docker', ['exec', '-i', 'supabase_db_qt-supa', 'psql', '-U', 'postgres', '-X', '-q', '-v', 'ON_ERROR_STOP=1'],
          { input: await readFile(new URL(file, dir), 'utf8'), stdio: ['pipe', 'ignore', 'pipe'] });
      }
    });

    after(() => {
      // teams.captain_id restricts deletion of the test captain.
      sql(`delete from public.teams where id = '${teamId}'`);
    });

    it('creates the participant profile and grants portal access after email confirmation', async () => {
      assert.equal(userCount(email), 1);
      const profile = JSON.parse(sql(`select row_to_json(p) from public.profiles p where id = '${id}'`));
      assert.equal(profile.full_name, data.full_name);
      assert.equal(profile.birth_date, data.birth_date);
      assert.equal(profile.school_or_university, data.school_or_university);
      assert.equal(profile.grade, data.grade);
      assert.equal(profile.participation, 'captain');
      assert.equal(profile.preferred_role, data.preferred_role);
      assert.equal(profile.phone, data.phone);
      // consent_at is the server time of the sign-up, not the time sent by the form.
      assert.ok(Math.abs(Date.parse(profile.consent_at) - Date.now()) < 5 * 60 * 1000, profile.consent_at);
      assert.equal(profile.role, 'participant');
      assert.equal(unconfirmed.status, 400);
      assert.equal(unconfirmed.data.error_code, 'email_not_confirmed');
      const own = await request('/rest/v1/profiles?id=eq.' + id, { token });
      assert.equal(own.status, 200);
      assert.deepEqual(own.data.map((row) => row.id), [id]);
    });

    // GoTrue reports a duplicate in one of two ways depending on project settings:
    // 200 with empty identities (email+phone confirmation on) or 422 user_already_exists. The form handles both.
    it('confirmed email in another case is reported as duplicate and leaves one auth user', async () => {
      const duplicate = await signup(email.toUpperCase(), data);
      assert.equal(userCount(email), 1);
      const obfuscated = duplicate.status === 200 && Array.isArray(duplicate.data.identities) && duplicate.data.identities.length === 0;
      const explicit = duplicate.status === 422 && duplicate.data.error_code === 'user_already_exists';
      assert.ok(obfuscated || explicit, `Unexpected duplicate response: HTTP ${duplicate.status} (${duplicate.data.error_code})`);
    });

    it('a 15-year-old can register without parent fields and their profile is private', async () => {
      const minor = await signup(emailFor('minor'), { ...metadata(), birth_date: '2011-12-01' });
      assert.equal(minor.status, 200);
      assert.equal(sql(`select count(*) from public.profiles where id = '${minor.data.id}'`), '1');
      assert.equal(sql(`select count(*) from public.parental_consents where profile_id = '${minor.data.id}'`), '0');
      const other = await request('/rest/v1/profiles?id=eq.' + minor.data.id, { token });
      assert.equal(other.status, 200);
      assert.deepEqual(other.data, []);
    });

    it('restores captain team creation, member roster access and payment registration', async (t) => {
      const created = await request('/rest/v1/teams', teamRequest);
      assert.equal(created.status, 201);
      const team = await request('/rest/v1/teams?select=id,captain_id&id=eq.' + teamId, { token });
      assert.equal(team.status, 200);
      assert.deepEqual(team.data, [{ id: teamId, captain_id: id }]);
      const captain = await request('/rest/v1/profiles?select=role&id=eq.' + id, { token });
      assert.equal(captain.status, 200);
      assert.deepEqual(captain.data, [{ role: 'captain' }]);

      await t.test('a second user joins and reads the roster', async () => {
        const email = emailFor('member');
        const member = await signup(email, { ...metadata(), participation: 'member' });
        assert.equal(member.status, 200);
        await confirmEmail(email);
        const signedIn = await login(email);
        assert.equal(signedIn.status, 200);
        const token = signedIn.data.access_token;
        const code = sql(`select join_code from public.teams where id = '${teamId}'`);
        const joined = await request('/rest/v1/rpc/join_team_by_code', {
          method: 'POST', token, body: { p_code: code, p_role: 'backend' },
        });
        assert.equal(joined.status, 200);
        assert.equal(joined.data.team_id, teamId);
        const roster = await request('/rest/v1/rpc/get_team_roster?select=profile_id,role_in_team,is_captain&order=is_captain.desc', {
          method: 'POST', token, body: { p_team_id: teamId },
        });
        assert.equal(roster.status, 200);
        assert.deepEqual(roster.data, [
          { profile_id: id, role_in_team: 'pm', is_captain: true },
          { profile_id: member.data.id, role_in_team: 'backend', is_captain: false },
        ]);
        const privateProfile = await request('/rest/v1/profiles?id=eq.' + id, { token });
        assert.equal(privateProfile.status, 200);
        assert.deepEqual(privateProfile.data, []);
      });

      await t.test('the captain records and reads a pending payment', async () => {
        const payment = { team_id: teamId, kaspi_transaction_id: 'test-' + run };
        const created = await request('/rest/v1/payments', { method: 'POST', token, body: payment });
        assert.equal(created.status, 201);
        const saved = await request('/rest/v1/payments?select=team_id,kaspi_transaction_id,status&team_id=eq.' + teamId, { token });
        assert.equal(saved.status, 200);
        assert.deepEqual(saved.data, [{ ...payment, status: 'pending' }]);
      });
    });

    it('keeps the legacy lobby closed to signed-in users (20261225_security.sql)', async () => {
      const post = { id: randomUUID(), author_id: id, type: 'need_member', case_id: 'alur', text: 'Looking for a teammate' };
      const created = await request('/rest/v1/lobby_posts', { method: 'POST', token, body: post });
      assert.equal(created.status, 403);
      assert.equal(created.data.code, '42501');
      const feed = await request('/rest/v1/rpc/list_active_lobby_posts?select=id,text', { token });
      assert.equal(feed.status, 403);
      assert.equal(feed.data.code, '42501');
    });

    it('denies anonymous profile reads and team creation', async () => {
      const profiles = await request('/rest/v1/profiles');
      assert.ok([401, 403].includes(profiles.status));
      assert.equal(profiles.data.code, '42501');
      const denied = await request('/rest/v1/teams', {
        method: 'POST', body: { ...teamRequest.body, id: randomUUID() },
      });
      assert.ok([401, 403].includes(denied.status));
      assert.equal(denied.data.code, '42501');
    });
  });

  for (const [grade, age, birthDate] of [
    [7, 12, '2014-12-26'], [7, 13, '2013-12-01'], [12, 19, '2007-12-26'],
  ]) {
    it(`allows grade ${grade} at age ${age} and stores school education`, async () => {
      const email = emailFor(`grade${grade}-age${age}`);
      const data = toSignUpMetadata({
        fullName: 'Test Student', birthDate, phone: '+77001234567',
        school: 'School 7', grade, participation: 'solo', role: 'frontend',
      }, 'en');
      const created = await signup(email, data);
      assert.equal(created.status, 200);
      assert.equal(userCount(email), 1);
      const profile = JSON.parse(sql(`select row_to_json(p) from public.profiles p where id = '${created.data.id}'`));
      assert.equal(profile.education_level, 'school');
      assert.equal(profile.grade, grade);
      assert.equal(profile.birth_date, birthDate);
    });
  }

  for (const [name, changes, message] of [
    ['missing-grade', { grade: undefined }, 'grade_required'],
    ['grade-13', { grade: 13 }, 'grade_required'],
    ['grade-6', { grade: 6 }, 'grade_required'],
    ['age-7', { birth_date: '2018-12-27' }, 'invalid_birth_date'],
    ['age-26', { birth_date: '2000-12-26' }, 'invalid_birth_date'],
    ['age-30', { birth_date: '1996-12-01' }, 'invalid_birth_date'],
    ['college', { education_level: 'college', grade: null, course: 2 }, 'education_not_allowed'],
    ['university', { education_level: 'university', grade: null, course: 1 }, 'education_not_allowed'],
    ['missing-birth-date', { birth_date: undefined }, 'invalid_birth_date'],
    ['missing-consent', { consent_at: undefined }, 'consent_required'],
    ['bad-phone', { phone: '87001234567' }, 'invalid_phone'],
    ['missing-phone', { phone: undefined }, 'invalid_phone'],
    ['missing-participation', { participation: undefined }, 'participation_required'],
  ]) {
    it(`rejects ${name} and rolls back the auth user`, async () => {
      await assertRejected(emailFor(name), { ...metadata(), ...changes }, message);
    });
  }

  it('rejects signup after closing and rolls back the auth user', async () => {
    const { closes_at } = getWindow();
    try {
      sql("update public.registration_settings set closes_at = now() - interval '1 minute' where id");
      await assertRejected(emailFor('closed'), metadata(), 'registration_closed');
    } finally {
      sql(`update public.registration_settings set closes_at = '${closes_at}' where id`);
    }
  });

  it('allows a dashboard-style account without registration metadata or a profile', async () => {
    const email = emailFor('dashboard');
    const created = await signup(email);
    assert.equal(created.status, 200);
    assert.equal(userCount(email), 1);
    assert.equal(sql(`select count(*) from public.profiles where id = '${created.data.id}'`), '0');
  });

  it('publishes the registration window and rejects anonymous changes', async () => {
    const original = getWindow();
    const read = await request('/rest/v1/registration_settings');
    assert.equal(read.status, 200);
    assert.deepEqual(read.data, [original]);
    const write = await request('/rest/v1/registration_settings?id=eq.true', {
      method: 'PATCH', body: { closes_at: '2000-01-01T00:00:00Z' },
    });
    assert.ok([401, 403].includes(write.status), `Anonymous update returned ${write.status}`);
    assert.deepEqual(getWindow(), original);
  });
});
