import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { parseEnv } from 'node:util';

// Tests for supabase/migrations/20270102_team_receipt_first.sql: after fee_free_until a participant
// creates a team only through create_team_with_receipt, with a receipt uploaded first.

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
const password = 'RcpTest-' + randomUUID();
const run = randomUUID();
const emailFor = (name) => `qt-rcp-${run}-${name}@example.kz`;

// Minimal valid 1x1 transparent PNG (68 bytes)
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

function sql(query) {
  return execFileSync(
    'docker',
    ['exec', '-i', 'supabase_db_qt-supa', 'psql', '-U', 'postgres', '-X', '-v', 'ON_ERROR_STOP=1', '-tAc', query],
    { encoding: 'utf8' },
  ).trim();
}

async function request(path, { method = 'GET', body, token, headers = {} } = {}) {
  const isRaw = Buffer.isBuffer(body) || body instanceof Uint8Array;
  const response = await fetch(api + path, {
    method,
    headers: {
      apikey: key,
      ...(token && { Authorization: 'Bearer ' + token }),
      ...(!isRaw && body !== undefined && { 'Content-Type': 'application/json' }),
      ...headers,
    },
    body: body === undefined ? undefined : isRaw ? body : JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  const text = await response.text();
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
      const link = urls
        .map((url) => new URL(url.replaceAll('&amp;', '&')))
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

async function createConfirmedUser(name, role = 'participant') {
  const email = emailFor(name);
  // Dashboard-style signup (no user_metadata) avoids touching registration_settings concurrently
  // with tests/supabase-registration.test.mjs when `node --test tests/` runs files in parallel.
  const created = await request('/auth/v1/signup', {
    method: 'POST',
    body: { email, password },
  });
  assert.equal(created.status, 200, `signup failed for ${name}: ${JSON.stringify(created.data)}`);
  const userId = created.data.id;
  await confirmEmail(email);

  // Insert profile via SQL (using temporary role='captain' to bypass registration window trigger, then set target role).
  sql(`
    insert into public.profiles (id, full_name, birth_date, phone, school_or_university, grade, role, participation, preferred_role, consent_at)
    values ('${userId}', 'Receipt Test ${name}', '2008-12-01', '+77001234567', 'Test School', 10, 'captain', 'captain', 'backend', now());
    update public.profiles set role = '${role}' where id = '${userId}';
  `);

  const signedIn = await request('/auth/v1/token?grant_type=password', {
    method: 'POST',
    body: { email, password },
  });
  assert.equal(signedIn.status, 200);
  return {
    id: userId,
    email,
    token: signedIn.data.access_token,
  };
}

describe('Supabase receipt-first team creation', { skip, concurrency: false }, () => {
  let feeFreeUntil;
  let teamWindow; // new teams are closed on 26.12.2026, so the tests open their own window
  const teamIds = [];
  before(() => {
    feeFreeUntil = sql('select fee_free_until from public.registration_settings where id');
    teamWindow = JSON.parse(sql("select json_build_object('closes_at', closes_at, 'teams_close_at', teams_close_at) from public.registration_settings where id"));
    sql("update public.registration_settings set closes_at = now() + interval '1 day', teams_close_at = now() + interval '1 day' where id");
    sql("update public.registration_settings set fee_free_until = now() - interval '1 minute' where id");
  });
  after(() => {
    if (feeFreeUntil) sql(`update public.registration_settings set fee_free_until = '${feeFreeUntil}' where id`);
    if (teamWindow) sql(`update public.registration_settings set closes_at = '${teamWindow.closes_at}', teams_close_at = '${teamWindow.teams_close_at}' where id`);
    for (const tid of teamIds) {
      sql(`delete from storage.objects where bucket_id = 'receipts' and name like '${tid}/%'`);
      sql(`delete from public.teams where id = '${tid}'`);
    }
    sql(`delete from auth.users where email like 'qt-rcp-${run}-%@example.kz'`);
  });

  const upload = (user, path) => request(`/storage/v1/object/receipts/${path}`, {
    method: 'POST', token: user.token, body: TINY_PNG, headers: { 'Content-Type': 'image/png' },
  });
  const create = (user, teamId, name, path) => request('/rest/v1/rpc/create_team_with_receipt', {
    method: 'POST', token: user.token, body: { p_team_id: teamId, p_name: name, p_receipt_path: path },
  });

  it('refuses a team without a receipt and creates it with one, together with a pending payment', async () => {
    const captain = await createConfirmedUser('captain');
    const other = await createConfirmedUser('other');
    const teamId = randomUUID();
    teamIds.push(teamId);
    const path = `${teamId}/1-receipt.png`;

    // Direct insert, as the old cabinet did: refused in the paid period.
    const direct = await request('/rest/v1/teams', {
      method: 'POST', token: captain.token, body: { name: 'No Receipt Team', captain_id: captain.id },
    });
    assert.equal(direct.status, 400);
    assert.equal(direct.data.message, 'receipt_required');

    // The RPC without an uploaded file, or with a path outside the team folder: refused.
    assert.equal((await create(captain, teamId, 'Receipt Team', path)).data.message, 'receipt_required');
    assert.equal((await create(captain, teamId, 'Receipt Team', `${randomUUID()}/1-receipt.png`)).data.message, 'receipt_required');

    // Upload into the folder of a team id that does not exist yet.
    const up = await upload(captain, path);
    assert.equal(up.status, 200, JSON.stringify(up.data));

    // Someone else cannot create a team with this receipt.
    assert.equal((await create(other, teamId, 'Stolen Receipt', path)).data.message, 'receipt_required');

    const made = await create(captain, teamId, '  Receipt Team  ', path);
    assert.equal(made.status, 200, JSON.stringify(made.data));
    assert.equal(made.data, teamId);

    const row = JSON.parse(sql(`select json_build_object(
        'name', t.name, 'captain', t.captain_id, 'status', t.status, 'source', t.source,
        'fee', public.team_fee_required(t.id),
        'member', exists (select 1 from public.team_members m where m.team_id = t.id and m.profile_id = t.captain_id),
        'role', (select role from public.profiles where id = t.captain_id),
        'pay', (select json_agg(json_build_object('status', p.status, 'path', p.receipt_path, 'amount', p.amount_kzt))
                from public.payments p where p.team_id = t.id))
      from public.teams t where t.id = '${teamId}'`));
    const fee = Number(sql('select team_fee_kzt from public.registration_settings where id'));
    assert.deepEqual(row, {
      name: 'Receipt Team', captain: captain.id, status: 'draft', source: 'site', fee: true, member: true, role: 'captain',
      pay: [{ status: 'pending', path, amount: fee }],
    });
  });

  it('does not let a team member or another user upload into a foreign or second team folder', async () => {
    const captain = await createConfirmedUser('cap2');
    const outsider = await createConfirmedUser('outsider');
    const teamId = randomUUID();
    teamIds.push(teamId);
    assert.equal((await upload(captain, `${teamId}/1-r.png`)).status, 200);
    assert.equal((await create(captain, teamId, 'Second Receipt Team', `${teamId}/1-r.png`)).status, 200);

    // The team exists now: only its captain writes into its folder.
    assert.notEqual((await upload(outsider, `${teamId}/2-r.png`)).status, 200);
    // A captain already in a team cannot start another one.
    const next = randomUUID();
    teamIds.push(next);
    assert.notEqual((await upload(captain, `${next}/1-r.png`)).status, 200);
    sql(`insert into storage.objects (bucket_id, name, owner_id) values ('receipts', '${next}/1-r.png', '${captain.id}')`);
    assert.equal((await create(captain, next, 'Another Team', `${next}/1-r.png`)).data.message, 'already_in_team');
  });

  it('keeps direct creation open during the free period', async () => {
    const captain = await createConfirmedUser('free');
    sql("update public.registration_settings set fee_free_until = now() + interval '1 day' where id");
    try {
      const res = await request('/rest/v1/teams', {
        method: 'POST', token: captain.token, body: { name: 'Free Period Team', captain_id: captain.id },
      });
      assert.equal(res.status, 201, JSON.stringify(res.data));
      teamIds.push(sql(`select id from public.teams where captain_id = '${captain.id}'`));
    } finally {
      sql("update public.registration_settings set fee_free_until = now() - interval '1 minute' where id");
    }
  });
});
