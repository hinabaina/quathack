import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { parseEnv } from 'node:util';

// Integration tests for supabase/migrations/20261215_community.sql on the local Supabase stack.
// Registration window changes are made only inside rolled-back SQL transactions, so this file does not
// disturb tests/supabase-registration.test.mjs when `node --test tests/` runs files in parallel.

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
const password = 'CommunityTest-' + randomUUID();
const run = randomUUID();
const emailFor = (name) => `qt-com-${run}-${name}@example.kz`;
const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function psql(query) {
  return execFileSync('docker', [
    'exec', '-i', 'supabase_db_qt-supa', 'psql', '-U', 'postgres', '-X', '-v', 'ON_ERROR_STOP=1', '-tAc', query,
  ], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}

// Runs statements in a transaction that is always rolled back and returns the first error message.
function sqlErrorInRollback(statements) {
  try {
    psql(`begin; ${statements}; rollback;`);
  } catch (error) {
    const match = /ERROR:\s+(.+)/.exec(String(error.stderr));
    if (match) return match[1].trim();
    throw error;
  }
  return null;
}

// Prefix that makes the rest of a rolled-back transaction run as the given signed-in user.
function asUser(id) {
  const claims = JSON.stringify({ sub: id, role: 'authenticated' });
  return `select set_config('request.jwt.claims', '${claims}', true),
                 set_config('request.jwt.claim.sub', '${id}', true);
          set local role authenticated`;
}

const CLOSE_WINDOW = "update public.registration_settings set closes_at = now() - interval '1 minute' where id";

// RPC and team table responses are kept to check that phones and emails never leak.
const responses = [];

async function request(path, { method = 'GET', body, token, headers = {} } = {}) {
  const response = await fetch(api + path, {
    method,
    headers: {
      apikey: key,
      ...(token && { Authorization: 'Bearer ' + token }),
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  const text = await response.text();
  // Own-profile reads legitimately return the user's phone, so only shared data is recorded.
  if (/^\/rest\/v1\/(rpc|teams|team_members|team_join_requests)\b/.test(path)) {
    responses.push(`${method} ${path}: ${text}`);
  }
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  return { status: response.status, data };
}

const rpc = (name, body = {}, token) => request('/rest/v1/rpc/' + name, { method: 'POST', body, token });

function assertRpcError(result, code) {
  assert.equal(result.status, 400, `Expected ${code}, got HTTP ${result.status}: ${JSON.stringify(result.data)}`);
  assert.equal(result.data.code, 'P0001');
  assert.equal(result.data.message, code);
}

function assertDenied(result) {
  assert.ok([401, 403].includes(result.status), `Expected 401/403, got ${result.status}: ${JSON.stringify(result.data)}`);
  assert.equal(result.data.code, '42501');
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

// Confirmed account with a participant profile. The profile is inserted with SQL (role 'captain' first,
// so the registration-window trigger is not involved), then switched to 'participant'.
async function createParticipant(name, { isPublic = true, looking = false, role = 'backend' } = {}) {
  const email = emailFor(name);
  const phone = '+7701' + String(randomInt(1_000_000, 9_999_999));
  const created = await request('/auth/v1/signup', { method: 'POST', body: { email, password } });
  assert.equal(created.status, 200, `signup failed for ${name}: ${JSON.stringify(created.data)}`);
  const id = created.data.id;
  await confirmEmail(email);
  psql(`
    insert into public.profiles (id, full_name, birth_date, phone, school_or_university, grade, education_level,
      role, participation, preferred_role, consent_at, city, skills, telegram, is_public, looking_for_team)
    values ('${id}', 'Community ${name} ${run.slice(0, 8)}', '2010-05-05', '${phone}', 'Test School 7', 10, 'school',
      'captain', 'solo', '${role}', now(), 'Aktobe', array['python', 'figma'], 'tg_${name}_user', ${isPublic}, ${looking});
    update public.profiles set role = 'participant' where id = '${id}';
  `);
  const signedIn = await request('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } });
  assert.equal(signedIn.status, 200);
  return { id, email, phone, name: `Community ${name} ${run.slice(0, 8)}`, token: signedIn.data.access_token };
}

describe('Supabase community: catalog, teams, requests and invitations', { skip, concurrency: false }, () => {
  // These tests create teams as participants; keep the free period open while they run
  // (after fee_free_until a team is created only with a receipt, see supabase-receipt-first.test.mjs).
  let feeFreeUntil;
  let teamWindow; // new teams are closed on 26.12.2026, so the tests open their own window
  before(() => {
    feeFreeUntil = psql("select fee_free_until from public.registration_settings where id");
    teamWindow = JSON.parse(psql("select json_build_object('closes_at', closes_at, 'teams_close_at', teams_close_at, 'cases_publish_at', cases_publish_at) from public.registration_settings where id"));
    psql("update public.registration_settings set closes_at = now() + interval '1 day', teams_close_at = now() + interval '1 day', cases_publish_at = now() + interval '1 day' where id");
    psql("update public.registration_settings set fee_free_until = now() + interval '1 day' where id");
  });
  after(() => {
    if (feeFreeUntil) psql(`update public.registration_settings set fee_free_until = '${feeFreeUntil}' where id`);
    if (teamWindow) psql(`update public.registration_settings set closes_at = '${teamWindow.closes_at}', teams_close_at = '${teamWindow.teams_close_at}', cases_publish_at = '${teamWindow.cases_publish_at}' where id`);
  });
  const users = {};
  const teams = {};

  before(async () => {
    for (const name of ['cap', 'm1', 'm2', 'm3', 'solo', 'cap2', 'outsider']) {
      users[name] = await createParticipant(name, { looking: name === 'solo' });
    }
    users.hidden = await createParticipant('hidden', { isPublic: false, looking: true });
  });

  after(() => {
    psql(`delete from public.teams where captain_id in (
            select id from auth.users where email like 'qt-com-${run}-%@example.kz')`);
    psql(`delete from auth.users where email like 'qt-com-${run}-%@example.kz'`);
  });

  it('anonymous visitors get only public_stats numbers', async () => {
    const stats = await rpc('public_stats');
    assert.equal(stats.status, 200);
    assert.equal(stats.data.length, 1);
    const row = stats.data[0];
    assert.deepEqual(Object.keys(row).sort(), ['looking_for_team', 'participants', 'teams']);
    for (const value of Object.values(row)) assert.equal(typeof value, 'number');
    assert.ok(row.participants >= 8);
    assert.ok(row.looking_for_team >= 2);

    for (const [name, body] of [
      ['list_people', {}],
      ['get_person', { p_id: users.cap.id }],
      ['list_teams', {}],
      ['get_team_public', { p_id: randomUUID() }],
      ['list_my_requests', {}],
      ['request_to_join', { p_team_id: randomUUID() }],
      ['join_team_by_code', { p_code: 'ABCDEF' }],
      ['list_active_lobby_posts', {}],
      ['get_team_roster', { p_team_id: randomUUID() }],
    ]) {
      assertDenied(await rpc(name, body));
    }
  });

  it('lists public participants to signed-in users and hides private profiles', async () => {
    const people = await rpc('list_people', { p_query: run.slice(0, 8), p_limit: 100 }, users.outsider.token);
    assert.equal(people.status, 200);
    const ids = people.data.map((row) => row.id);
    for (const name of ['cap', 'm1', 'm2', 'm3', 'solo', 'cap2', 'outsider']) assert.ok(ids.includes(users[name].id), name);
    assert.ok(!ids.includes(users.hidden.id));
    assert.equal(people.data[0].total_count, 7);
    assert.deepEqual(Object.keys(people.data[0]).sort(), [
      'bio', 'city', 'course', 'education_level', 'full_name', 'github', 'grade', 'id', 'instagram',
      'looking_for_team', 'preferred_role', 'school_or_university', 'skills', 'team_id', 'team_name',
      'telegram', 'total_count',
    ]);

    const looking = await rpc('list_people', { p_query: run.slice(0, 8), p_looking: true }, users.outsider.token);
    assert.deepEqual(looking.data.map((row) => row.id), [users.solo.id]);
    const bySkill = await rpc('list_people', { p_query: 'FIGMA', p_city: 'aktob', p_role: 'backend', p_limit: 100 }, users.outsider.token);
    assert.ok(bySkill.data.some((row) => row.id === users.m1.id));
    const page = await rpc('list_people', { p_query: run.slice(0, 8), p_limit: 2, p_offset: 2 }, users.outsider.token);
    assert.equal(page.data.length, 2);
    assert.deepEqual(page.data.map((row) => row.id), ids.slice(2, 4));
    const wildcard = await rpc('list_people', { p_query: '%_' }, users.outsider.token);
    assert.equal(wildcard.status, 200);
    assert.ok(!wildcard.data.some((row) => row.id === users.cap.id));

    assertRpcError(await rpc('get_person', { p_id: users.hidden.id }, users.outsider.token), 'not_found');
    const self = await rpc('get_person', { p_id: users.hidden.id }, users.hidden.token);
    assert.equal(self.status, 200);
    assert.equal(self.data[0].id, users.hidden.id);
    assert.equal(self.data[0].is_public, false);
    const other = await rpc('get_person', { p_id: users.cap.id }, users.outsider.token);
    assert.equal(other.status, 200);
    assert.equal(other.data[0].telegram, 'tg_cap_user');
    assert.equal(other.data[0].education_level, 'school');
  });

  it('creates teams without a case and generates a join code visible only to members', async () => {
    const created = await request('/rest/v1/teams?select=id,name,case_id,status,looking_for_members', {
      method: 'POST', token: users.cap.token, headers: { Prefer: 'return=representation' },
      body: { name: 'Community A ' + run.slice(0, 6), captain_id: users.cap.id, status: 'paid', join_code: 'AAAAAA' },
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    teams.a = created.data[0];
    assert.equal(teams.a.case_id, null);
    assert.equal(teams.a.status, 'draft');
    const asCaptain = await rpc('get_team_public', { p_id: teams.a.id }, users.cap.token);
    assert.equal(asCaptain.status, 200);
    assert.equal(asCaptain.data[0].is_captain, true);
    teams.a.join_code = asCaptain.data[0].join_code;
    assert.match(teams.a.join_code, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
    assert.notEqual(teams.a.join_code, 'AAAAAA');
    assert.equal(teams.a.looking_for_members, true);

    const withCase = await request('/rest/v1/teams', {
      method: 'POST', token: users.cap2.token,
      body: { name: 'Legacy case team', captain_id: users.cap2.id, case_id: 'olzha' },
    });
    assertRpcError(withCase, 'not_eligible');

    const second = await request('/rest/v1/teams?select=id', {
      method: 'POST', token: users.cap2.token, headers: { Prefer: 'return=representation' },
      body: { name: 'Community B ' + run.slice(0, 6), captain_id: users.cap2.id },
    });
    assert.equal(second.status, 201);
    teams.b = second.data[0];

    // Teams are confidential: outsiders neither list nor open them; a captain sees only the own team.
    assertRpcError(await rpc('get_team_public', { p_id: teams.a.id }, users.outsider.token), 'not_found');
    assert.equal(asCaptain.data[0].member_count, 1);
    assert.deepEqual(asCaptain.data[0].members, [
      { id: users.cap.id, full_name: users.cap.name, role_in_team: 'pm', is_captain: true },
    ]);

    const list = await rpc('list_teams', { p_query: run.slice(0, 6) }, users.outsider.token);
    assert.equal(list.status, 200);
    assert.deepEqual(list.data, []);
    const own = await rpc('list_teams', { p_query: run.slice(0, 6) }, users.cap.token);
    assert.deepEqual(own.data.map((row) => row.id), [teams.a.id]);
    assert.ok(own.data.every((row) => !('join_code' in row)));
    assert.equal(own.data[0].captain_name, users.cap.name);

    const captain = await request('/rest/v1/profiles?select=role,looking_for_team&id=eq.' + users.cap.id, { token: users.cap.token });
    assert.deepEqual(captain.data, [{ role: 'captain', looking_for_team: false }]);
  });

  it('denies direct reads of the join code even to the captain', async () => {
    const direct = await request('/rest/v1/teams?select=join_code&id=eq.' + teams.a.id, { token: users.cap.token });
    assertDenied(direct);
    assert.match(direct.data.message, /permission denied for table teams/);
  });

  it('captains cannot change protected team fields or insert members directly', async () => {
    const patch = await request('/rest/v1/teams?select=status,description&id=eq.' + teams.a.id, {
      method: 'PATCH', token: users.cap.token, headers: { Prefer: 'return=representation' },
      body: { status: 'paid', join_code: 'BBBBBB', description: '  Building an AI helper  ' },
    });
    assert.equal(patch.status, 200);
    assert.equal(patch.data[0].status, 'draft');
    const team = await rpc('get_team_public', { p_id: teams.a.id }, users.cap.token);
    assert.equal(team.data[0].join_code, teams.a.join_code);
    assert.equal(patch.data[0].description, 'Building an AI helper');

    const caseBeforePublication = await request('/rest/v1/teams?id=eq.' + teams.a.id, {
      method: 'PATCH', token: users.cap.token, body: { case_id: 'case1' },
    });
    assertRpcError(caseBeforePublication, 'not_eligible');

    const directMember = await request('/rest/v1/team_members', {
      method: 'POST', token: users.cap.token,
      body: { team_id: teams.a.id, profile_id: users.outsider.id, role_in_team: 'backend' },
    });
    assertDenied(directMember);

    const directRequest = await request('/rest/v1/team_join_requests', {
      method: 'POST', token: users.m1.token,
      body: { team_id: teams.a.id, profile_id: users.m1.id, kind: 'request' },
    });
    assertDenied(directRequest);

    // Joining by team UUID is gone: team ids are public in the catalog, join codes are not.
    const byId = await rpc('join_team_by_id', { p_team_id: teams.a.id, p_role_in_team: 'backend' }, users.outsider.token);
    assert.equal(byId.status, 404);
    assert.equal(byId.data.code, 'PGRST202');
  });

  it('request -> captain accepts -> member joins and other pending requests are cancelled', async () => {
    const toB = await rpc('request_to_join', { p_team_id: teams.b.id, p_message: 'Hi B' }, users.m1.token);
    assert.equal(toB.status, 200);
    const toA = await rpc('request_to_join', { p_team_id: teams.a.id, p_message: '  I know Python  ' }, users.m1.token);
    assert.equal(toA.status, 200);
    assert.equal(toA.data.kind, 'request');
    assert.equal(toA.data.status, 'pending');
    assertRpcError(await rpc('request_to_join', { p_team_id: teams.a.id }, users.m1.token), 'duplicate_request');

    const incoming = await rpc('list_my_requests', {}, users.cap.token);
    assert.equal(incoming.status, 200);
    const row = incoming.data.find((item) => item.id === toA.data.id);
    assert.equal(row.direction, 'incoming');
    assert.equal(row.profile_name, users.m1.name);
    assert.equal(row.message, 'I know Python');
    const outgoing = await rpc('list_my_requests', {}, users.m1.token);
    assert.deepEqual(outgoing.data.map((item) => item.direction), ['outgoing', 'outgoing']);

    const seen = await request('/rest/v1/team_join_requests?select=id', { token: users.outsider.token });
    assert.deepEqual(seen.data, []);
    assertRpcError(await rpc('respond_join_request', { p_request_id: toA.data.id, p_accept: true }, users.outsider.token), 'not_found');
    assertRpcError(await rpc('respond_join_request', { p_request_id: toA.data.id, p_accept: true }, users.m1.token), 'not_captain');
    assertRpcError(await rpc('cancel_join_request', { p_request_id: toA.data.id }, users.outsider.token), 'not_found');

    const accepted = await rpc('respond_join_request', { p_request_id: toA.data.id, p_accept: true }, users.cap.token);
    assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
    assert.equal(accepted.data.status, 'accepted');
    assertRpcError(await rpc('respond_join_request', { p_request_id: toA.data.id, p_accept: false }, users.cap.token), 'not_found');

    const team = await rpc('get_team_public', { p_id: teams.a.id }, users.m1.token);
    assert.equal(team.data[0].member_count, 2);
    assert.equal(team.data[0].is_member, true);
    assert.equal(team.data[0].join_code, teams.a.join_code);
    assert.equal(psql(`select status from public.team_join_requests where id = '${toB.data.id}'`), 'cancelled');
    assert.equal(psql(`select role_in_team from public.team_members where profile_id = '${users.m1.id}'`), 'backend');
  });

  it('invitation -> invited person accepts; strangers and the captain cannot answer it', async () => {
    const invite = await rpc('invite_to_team', { p_profile_id: users.m2.id, p_message: 'Join us' }, users.cap.token);
    assert.equal(invite.status, 200, JSON.stringify(invite.data));
    assert.equal(invite.data.kind, 'invite');
    assertRpcError(await rpc('invite_to_team', { p_profile_id: users.m2.id }, users.cap.token), 'duplicate_request');
    assertRpcError(await rpc('invite_to_team', { p_profile_id: users.m2.id }, users.m1.token), 'not_captain');
    assertRpcError(await rpc('invite_to_team', { p_profile_id: users.hidden.id }, users.cap.token), 'not_found');

    const inbox = await rpc('list_my_requests', {}, users.m2.token);
    const row = inbox.data.find((item) => item.id === invite.data.id);
    assert.equal(row.direction, 'incoming');
    assert.equal(row.team_name, teams.a.name);

    assertRpcError(await rpc('respond_join_request', { p_request_id: invite.data.id, p_accept: true }, users.outsider.token), 'not_found');
    assertRpcError(await rpc('respond_join_request', { p_request_id: invite.data.id, p_accept: true }, users.cap.token), 'not_eligible');
    assertRpcError(await rpc('cancel_join_request', { p_request_id: invite.data.id }, users.m2.token), 'not_eligible');

    const accepted = await rpc('respond_join_request', { p_request_id: invite.data.id, p_accept: true }, users.m2.token);
    assert.equal(accepted.status, 200);
    assert.equal(psql(`select team_id from public.team_members where profile_id = '${users.m2.id}'`), teams.a.id);
  });

  it('declines and cancels pending requests', async () => {
    const request1 = await rpc('request_to_join', { p_team_id: teams.b.id }, users.solo.token);
    assert.equal(request1.status, 200);
    const cancelled = await rpc('cancel_join_request', { p_request_id: request1.data.id }, users.solo.token);
    assert.equal(cancelled.data.status, 'cancelled');
    const request2 = await rpc('request_to_join', { p_team_id: teams.b.id }, users.solo.token);
    assert.equal(request2.status, 200);
    const declined = await rpc('respond_join_request', { p_request_id: request2.data.id, p_accept: false }, users.cap2.token);
    assert.equal(declined.data.status, 'declined');
    assert.equal(psql(`select count(*) from public.team_members where profile_id = '${users.solo.id}'`), '0');
  });

  it('joins by code (case and separators ignored) and enforces the 4-member limit', async () => {
    assertRpcError(await rpc('join_team_by_code', { p_code: 'ZZZZZZ' }, users.m3.token), 'not_found');
    const pending = await rpc('request_to_join', { p_team_id: teams.a.id }, users.solo.token);
    assert.equal(pending.status, 200);
    const code = teams.a.join_code;
    const joined = await rpc('join_team_by_code', {
      p_code: ` ${code.slice(0, 3).toLowerCase()}-${code.slice(3)} `, p_role: 'design',
    }, users.m3.token);
    assert.equal(joined.status, 200, JSON.stringify(joined.data));
    assert.equal(joined.data.team_id, teams.a.id);
    assert.equal(psql(`select role_in_team from public.team_members where profile_id = '${users.m3.id}'`), 'design');

    const full = await rpc('get_team_public', { p_id: teams.a.id }, users.cap.token);
    assert.equal(full.data[0].member_count, 4);
    assert.equal(full.data[0].looking_for_members, false);
    assert.equal(psql(`select status from public.team_join_requests where id = '${pending.data.id}'`), 'cancelled');

    assertRpcError(await rpc('join_team_by_code', { p_code: code }, users.solo.token), 'team_full');
    assertRpcError(await rpc('request_to_join', { p_team_id: teams.a.id }, users.solo.token), 'team_full');
    assertRpcError(await rpc('invite_to_team', { p_profile_id: users.solo.id }, users.cap.token), 'team_full');
    const looking = await rpc('update_team_profile', { p_looking: true }, users.cap.token);
    assert.equal(looking.data.looking_for_members, false);
  });

  it('keeps one person in one team', async () => {
    const codeB = psql(`select join_code from public.teams where id = '${teams.b.id}'`);
    assertRpcError(await rpc('join_team_by_code', { p_code: codeB }, users.m1.token), 'already_in_team');
    assertRpcError(await rpc('request_to_join', { p_team_id: teams.b.id }, users.m1.token), 'already_in_team');
    // A member of another team is invisible to other captains, so the invitation finds no one.
    assertRpcError(await rpc('invite_to_team', { p_profile_id: users.m1.id }, users.cap2.token), 'not_found');
    const ownTeam = await request('/rest/v1/teams', {
      method: 'POST', token: users.m1.token, body: { name: 'Second team', captain_id: users.m1.id },
    });
    assertRpcError(ownTeam, 'already_in_team');
  });

  it('after teams_close_at new teams are refused while people still join and leave', () => {
    const closeTeams = "update public.registration_settings set teams_close_at = now() - interval '1 minute' where id";
    const codeB = psql(`select join_code from public.teams where id = '${teams.b.id}'`);
    const run1 = (user, statement) => sqlErrorInRollback(`${closeTeams}; ${asUser(user.id)}; ${statement}`);
    assert.equal(run1(users.outsider, `insert into public.teams (name, captain_id) values ('Late team', '${users.outsider.id}')`), 'team_creation_closed');
    assert.equal(run1(users.outsider, `do $$ begin if public.can_upload_new_team_receipt(gen_random_uuid()) then raise exception 'receipt allowed'; end if; end $$`), null);
    assert.equal(run1(users.solo, `select public.join_team_by_code('${codeB}')`), null);
    assert.equal(run1(users.solo, `select public.request_to_join('${teams.b.id}')`), null);
    assert.equal(run1(users.cap2, `select public.invite_to_team('${users.outsider.id}')`), null);
    assert.equal(run1(users.m3, 'select public.leave_team()'), null);
    assert.equal(run1(users.cap, `select public.remove_team_member('${users.m3.id}')`), null);
  });

  it('team composition does not change after closes_at', () => {
    const code = teams.a.join_code;
    const codeB = psql(`select join_code from public.teams where id = '${teams.b.id}'`);
    const pendingInvite = psql(`insert into public.team_join_requests (team_id, profile_id, kind)
      values ('${teams.b.id}', '${users.solo.id}', 'invite') returning id`).split('\n')[0];
    for (const [user, statement] of [
      [users.solo, `select public.join_team_by_code('${codeB}')`],
      [users.solo, `select public.request_to_join('${teams.b.id}')`],
      [users.solo, `select public.respond_join_request('${pendingInvite}', true)`],
      [users.cap2, `select public.invite_to_team('${users.outsider.id}')`],
      [users.m3, 'select public.leave_team()'],
      [users.cap, `select public.remove_team_member('${users.m3.id}')`],
      [users.outsider, `insert into public.teams (name, captain_id) values ('Late team', '${users.outsider.id}')`],
    ]) {
      const expected = statement.startsWith('insert into public.teams') ? 'team_creation_closed' : 'registration_closed';
      assert.equal(sqlErrorInRollback(`${CLOSE_WINDOW}; ${asUser(user.id)}; ${statement}`), expected, statement);
    }
    // Direct deletes of team rows are not allowed at all (leave_team / remove_team_member do it).
    assert.equal(sqlErrorInRollback(`${asUser(users.m3.id)}; delete from public.team_members where profile_id = '${users.m3.id}'`),
      'permission denied for table team_members');
    // Declining is still possible; the same calls succeed while the window is open.
    assert.equal(sqlErrorInRollback(`${CLOSE_WINDOW}; ${asUser(users.solo.id)};
      select public.respond_join_request('${pendingInvite}', false)`), null);
    assert.equal(sqlErrorInRollback(`${asUser(users.solo.id)}; select public.join_team_by_code('${codeB}')`), null);
    assert.equal(sqlErrorInRollback(`${asUser(users.m3.id)}; select public.leave_team()`), null);
    assert.equal(code, teams.a.join_code);
    psql(`delete from public.team_join_requests where id = '${pendingInvite}'`);
  });

  it('captain cannot leave while members remain; captain removes a member; a member leaves', async () => {
    assertRpcError(await rpc('leave_team', {}, users.cap.token), 'not_eligible');
    const directLeave = await request(`/rest/v1/team_members?profile_id=eq.${users.cap.id}`, {
      method: 'DELETE', token: users.cap.token,
    });
    assert.equal(directLeave.status, 403, JSON.stringify(directLeave.data));
    assert.equal(directLeave.data.code, '42501');
    assertRpcError(await rpc('remove_team_member', { p_profile_id: users.m2.id }, users.m1.token), 'not_captain');
    assertRpcError(await rpc('remove_team_member', { p_profile_id: users.cap.id }, users.cap.token), 'not_eligible');
    assertRpcError(await rpc('remove_team_member', { p_profile_id: users.outsider.id }, users.cap.token), 'not_found');

    const removed = await rpc('remove_team_member', { p_profile_id: users.m3.id }, users.cap.token);
    assert.equal(removed.status, 200);
    const left = await rpc('leave_team', {}, users.m2.token);
    assert.deepEqual(left.data, { team_id: teams.a.id, team_deleted: false });
    assertRpcError(await rpc('leave_team', {}, users.m2.token), 'not_found');
    const team = await rpc('get_team_public', { p_id: teams.a.id }, users.cap.token);
    assert.deepEqual(team.data[0].members.map((member) => member.id), [users.cap.id, users.m1.id]);
  });

  it('a captain alone leaves: the team is deleted and the role returns to participant', async () => {
    const left = await rpc('leave_team', {}, users.cap2.token);
    assert.equal(left.status, 200, JSON.stringify(left.data));
    assert.deepEqual(left.data, { team_id: teams.b.id, team_deleted: true });
    assert.equal(psql(`select count(*) from public.teams where id = '${teams.b.id}'`), '0');
    assert.equal(psql(`select role from public.profiles where id = '${users.cap2.id}'`), 'participant');
    assertRpcError(await rpc('get_team_public', { p_id: teams.b.id }, users.cap2.token), 'not_found');
  });

  it('captain edits the team profile and regenerates the join code', async () => {
    const updated = await rpc('update_team_profile', {
      p_description: 'AI for farmers', p_looking: true, p_needed_roles: ['ml', 'design', 'ml', 'chef'],
    }, users.cap.token);
    assert.equal(updated.status, 200);
    assert.deepEqual(updated.data, {
      id: teams.a.id, description: 'AI for farmers', looking_for_members: true, needed_roles: ['ml', 'design'],
    });
    assertRpcError(await rpc('update_team_profile', { p_description: 'x' }, users.m1.token), 'not_captain');
    const byRole = await rpc('list_teams', { p_role: 'ml', p_looking: true, p_query: run.slice(0, 6) }, users.cap.token);
    assert.deepEqual(byRole.data.map((row) => row.id), [teams.a.id]);

    const regenerated = await rpc('regenerate_join_code', {}, users.cap.token);
    assert.equal(regenerated.status, 200);
    assert.match(regenerated.data, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
    assert.notEqual(regenerated.data, teams.a.join_code);
    assertRpcError(await rpc('regenerate_join_code', {}, users.m1.token), 'not_captain');
    assertRpcError(await rpc('join_team_by_code', { p_code: teams.a.join_code }, users.solo.token), 'not_found');
    teams.a.join_code = regenerated.data;
  });

  it('a hidden profile is visible to its own team, not to others', async () => {
    const joined = await rpc('join_team_by_code', { p_code: teams.a.join_code }, users.hidden.token);
    assert.equal(joined.status, 200);
    assertRpcError(await rpc('get_team_public', { p_id: teams.a.id }, users.outsider.token), 'not_found');
    const asTeammate = await rpc('get_team_public', { p_id: teams.a.id }, users.m1.token);
    assert.equal(asTeammate.data[0].members.find((member) => member.id === users.hidden.id).full_name, users.hidden.name);
    assertRpcError(await rpc('get_person', { p_id: users.hidden.id }, users.outsider.token), 'not_found');
    assert.equal((await rpc('get_person', { p_id: users.hidden.id }, users.m1.token)).status, 200);
    assert.equal(psql(`select looking_for_team from public.profiles where id = '${users.hidden.id}'`), 'f');
  });

  it('own profile updates are normalized and validated like the database rules', async () => {
    const ok = await request('/rest/v1/profiles?id=eq.' + users.solo.id, {
      method: 'PATCH', token: users.solo.token, headers: { Prefer: 'return=representation' },
      body: {
        telegram: '@solo_player', github: 'solo-dev', instagram: 'solo.player', city: '  Актобе  ',
        skills: [' React ', 'react', 'SQL', ''], bio: ' Hello ', education_level: 'school', grade: 12, course: 2,
      },
    });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    const saved = ok.data[0];
    assert.equal(saved.telegram, 'solo_player');
    assert.equal(saved.city, 'Актобе');
    assert.deepEqual(saved.skills, ['React', 'SQL']);
    assert.equal(saved.bio, 'Hello');
    assert.equal(saved.grade, 12);
    assert.equal(saved.course, null);

    for (const body of [
      { telegram: 'abc' }, { github: 'bad name' }, { instagram: 'no spaces here' },
      { skills: Array.from({ length: 11 }, (_, index) => 'skill' + index) }, { bio: 'x'.repeat(301) },
      { city: 'x'.repeat(61) },
    ]) {
      const bad = await request('/rest/v1/profiles?id=eq.' + users.solo.id, { method: 'PATCH', token: users.solo.token, body });
      assert.equal(bad.status, 400, JSON.stringify(body));
      assert.equal(bad.data.code, '23514', JSON.stringify(bad.data));
    }
    const college = await request('/rest/v1/profiles?id=eq.' + users.solo.id, {
      method: 'PATCH', token: users.solo.token, body: { education_level: 'college', course: 1 },
    });
    assertRpcError(college, 'education_not_allowed');
    const noGrade = await request('/rest/v1/profiles?id=eq.' + users.solo.id, {
      method: 'PATCH', token: users.solo.token, body: { education_level: 'school', grade: null },
    });
    assertRpcError(noGrade, 'grade_required');
    const tooOld = await request('/rest/v1/profiles?id=eq.' + users.solo.id, {
      method: 'PATCH', token: users.solo.token, body: { birth_date: '2000-12-26' },
    });
    assertRpcError(tooOld, 'invalid_birth_date');
  });

  it('registration checks age 8–25 on 2026-12-26 and requires a school grade', () => {
    const signupIn = (meta) => sqlErrorInRollback(`
      update public.registration_settings set opens_at = now() - interval '1 day', closes_at = now() + interval '1 day' where id;
      insert into auth.users (id, email, raw_user_meta_data)
      values ('${randomUUID()}', '${emailFor('age-' + randomUUID().slice(0, 8))}', '${JSON.stringify({
        full_name: 'Age Check', phone: '+77001234567', school_or_university: 'School 1',
        participation: 'solo', preferred_role: 'ml', consent_at: new Date().toISOString(),
        education_level: 'school', grade: 9, ...meta,
      })}'::jsonb)`);
    assert.equal(signupIn({ birth_date: '2018-12-26' }), null);
    assert.equal(signupIn({ birth_date: '2000-12-27' }), null);
    assert.equal(signupIn({ birth_date: '2018-12-27' }), 'invalid_birth_date');
    assert.equal(signupIn({ birth_date: '2000-12-26' }), 'invalid_birth_date');
    assert.equal(signupIn({ birth_date: undefined }), 'invalid_birth_date');
    assert.equal(signupIn({ birth_date: '2010-01-01', grade: undefined }), 'grade_required');
    assert.equal(signupIn({ birth_date: '2010-01-01', grade: 6 }), 'grade_required');
    assert.equal(signupIn({ birth_date: '2008-01-01', education_level: 'university', grade: undefined }), 'education_not_allowed');
    assert.equal(signupIn({ birth_date: '2008-01-01', education_level: 'college', grade: undefined, course: 5 }), 'education_not_allowed');
    assert.equal(signupIn({ birth_date: '2008-01-01', education_level: 'university', grade: undefined, course: 1 }), 'education_not_allowed');
    assert.equal(signupIn({ birth_date: '2008-01-01', education_level: 'gymnasium' }).includes('profiles_education_level_check'), true);
  });

  it('never returns phone numbers or emails from any RPC or table read', () => {
    assert.ok(responses.length > 50);
    const all = responses.join('\n');
    for (const user of Object.values(users)) {
      assert.ok(!all.includes(user.phone.slice(2)), `phone of ${user.name} leaked`);
      assert.ok(!all.includes(user.email), `email of ${user.name} leaked`);
    }
    for (const line of responses.filter((item) => /list_people|list_teams|public_stats/.test(item))) {
      assert.ok(!line.includes(users.hidden.name), 'hidden profile name leaked in a catalog');
    }
    assert.match(users.cap.id, uuidRe);
  });
});
