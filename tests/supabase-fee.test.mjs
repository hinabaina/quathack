import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { parseEnv } from 'node:util';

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
const password = 'FeeTest-' + randomUUID();
const run = randomUUID();
const emailFor = (name) => `qt-fee-${run}-${name}@example.kz`;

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
    values ('${userId}', 'Fee Test ${name}', '2008-12-01', '+77001234567', 'Test School', 10, 'captain', 'captain', 'backend', now());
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

describe('Supabase team fee & receipts', { skip, concurrency: false }, () => {
  // Teams are created here as participants, so the free period stays open while the tests run;
  // the paid team is then moved past fee_free_until.
  let feeFreeUntil;
  let teamWindow; // new teams are closed on 26.12.2026, so the tests open their own window
  before(() => {
    feeFreeUntil = sql("select fee_free_until from public.registration_settings where id");
    teamWindow = JSON.parse(sql("select json_build_object('closes_at', closes_at, 'teams_close_at', teams_close_at) from public.registration_settings where id"));
    sql("update public.registration_settings set closes_at = now() + interval '1 day', teams_close_at = now() + interval '1 day' where id");
    sql("update public.registration_settings set fee_free_until = now() + interval '1 day' where id");
  });
  after(() => {
    if (feeFreeUntil) sql(`update public.registration_settings set fee_free_until = '${feeFreeUntil}' where id`);
    if (teamWindow) sql(`update public.registration_settings set closes_at = '${teamWindow.closes_at}', teams_close_at = '${teamWindow.teams_close_at}' where id`);
  });
  const teamIds = [];

  after(() => {
    for (const tid of teamIds) {
      sql(`delete from storage.objects where bucket_id = 'receipts' and name like '${tid}/%'`);
      sql(`delete from public.teams where id = '${tid}'`);
    }
    sql(`delete from auth.users where email like 'qt-fee-${run}-%@example.kz'`);
  });

  it('enforces team_fee_required, receipt storage RLS, payment workflow, and single active payment', async () => {
    const captain = await createConfirmedUser('captain', 'participant');
    const member = await createConfirmedUser('member', 'participant');
    const outsider = await createConfirmedUser('outsider', 'participant');
    const admin = await createConfirmedUser('admin', 'admin');
    const paidCaptain = await createConfirmedUser('paidcap', 'participant');

    const freeTeamId = randomUUID();
    const paidTeamId = randomUUID();
    teamIds.push(freeTeamId, paidTeamId);

    // 1. Free team created before fee_free_until -> team_fee_required = false
    const freeRes = await request('/rest/v1/teams', {
      method: 'POST',
      token: captain.token,
      body: { id: freeTeamId, name: 'Free Week Team', captain_id: captain.id },
    });
    assert.equal(freeRes.status, 201);
    sql(`update public.teams set created_at = now() - interval '1 day' where id = '${freeTeamId}'`);

    const freeFlag = await request('/rest/v1/rpc/team_fee_required', {
      method: 'POST',
      token: captain.token,
      body: { p_team_id: freeTeamId },
    });
    assert.equal(freeFlag.status, 200);
    assert.equal(freeFlag.data, false);

    // 2. Paid team created after fee_free_until -> team_fee_required = true
    const paidRes = await request('/rest/v1/teams', {
      method: 'POST',
      token: paidCaptain.token,
      body: { id: paidTeamId, name: 'Paid Week Team', captain_id: paidCaptain.id },
    });
    assert.equal(paidRes.status, 201);
    sql(`update public.teams set created_at = (select fee_free_until from public.registration_settings where id) + interval '1 day' where id = '${paidTeamId}'`);

    const paidFlag = await request('/rest/v1/rpc/team_fee_required', {
      method: 'POST',
      token: paidCaptain.token,
      body: { p_team_id: paidTeamId },
    });
    assert.equal(paidFlag.status, 200);
    assert.equal(paidFlag.data, true);

    // Join a non-captain member to paidTeamId
    const joinCode = sql(`select join_code from public.teams where id = '${paidTeamId}'`);
    const joinRes = await request('/rest/v1/rpc/join_team_by_code', {
      method: 'POST',
      token: member.token,
      body: { p_code: joinCode, p_role: 'frontend' },
    });
    assert.equal(joinRes.status, 200);

    // 3. Captain uploads receipt PNG to receipts/<team_id>/... -> 200
    const receiptPath = `${paidTeamId}/${Date.now()}-kaspi-receipt.png`;
    const uploadRes = await request(`/storage/v1/object/receipts/${receiptPath}`, {
      method: 'POST',
      token: paidCaptain.token,
      body: TINY_PNG,
      headers: { 'Content-Type': 'image/png' },
    });
    assert.equal(uploadRes.status, 200, `Captain upload failed: ${JSON.stringify(uploadRes.data)}`);

    // 4. Member and outsider cannot upload to paidTeamId folder and cannot read the receipt
    for (const [label, userToken] of [
      ['member', member.token],
      ['outsider', outsider.token],
    ]) {
      const badUpload = await request(`/storage/v1/object/receipts/${paidTeamId}/hack-${label}.png`, {
        method: 'POST',
        token: userToken,
        body: TINY_PNG,
        headers: { 'Content-Type': 'image/png' },
      });
      assert.ok([400, 403].includes(badUpload.status), `${label} upload unexpectedly returned ${badUpload.status}`);

      const badRead = await request(`/storage/v1/object/authenticated/receipts/${receiptPath}`, {
        method: 'GET',
        token: userToken,
      });
      assert.ok([400, 403, 404].includes(badRead.status), `${label} read unexpectedly returned ${badRead.status}`);
    }

    // 5. Admin can read (and create signed URL)
    const adminRead = await request(`/storage/v1/object/authenticated/receipts/${receiptPath}`, {
      method: 'GET',
      token: admin.token,
    });
    assert.equal(adminRead.status, 200);

    const adminSign = await request(`/storage/v1/object/sign/receipts/${receiptPath}`, {
      method: 'POST',
      token: admin.token,
      body: { expiresIn: 600 },
    });
    assert.equal(adminSign.status, 200);
    assert.ok(adminSign.data?.signedURL, 'Expected signedURL from storage sign endpoint');

    // 6. Captain inserts a pending payment with receipt_path -> 201
    const payInsert = await request('/rest/v1/payments', {
      method: 'POST',
      token: paidCaptain.token,
      body: {
        team_id: paidTeamId,
        receipt_path: receiptPath,
        amount_kzt: 3000,
        receipt_uploaded_at: new Date().toISOString(),
        status: 'pending',
      },
      headers: { Prefer: 'return=representation' },
    });
    assert.equal(payInsert.status, 201, `Payment insert failed: ${JSON.stringify(payInsert.data)}`);
    const paymentId = payInsert.data[0].id;

    // 7. Second active payment for the same team is rejected
    const duplicatePay = await request('/rest/v1/payments', {
      method: 'POST',
      token: paidCaptain.token,
      body: {
        team_id: paidTeamId,
        receipt_path: `${paidTeamId}/second.png`,
        amount_kzt: 3000,
        status: 'pending',
      },
    });
    assert.equal(duplicatePay.status, 409, `Expected 409 for second active payment, got ${duplicatePay.status}`);

    // 8. Captain cannot set status confirmed (on UPDATE or INSERT)
    const capConfirmUpdate = await request(`/rest/v1/payments?id=eq.${paymentId}`, {
      method: 'PATCH',
      token: paidCaptain.token,
      body: { status: 'confirmed' },
    });
    assert.ok([401, 403].includes(capConfirmUpdate.status), `Captain update to confirmed returned ${capConfirmUpdate.status}`);

    const capConfirmInsert = await request('/rest/v1/payments', {
      method: 'POST',
      token: paidCaptain.token,
      body: {
        team_id: freeTeamId,
        receipt_path: `${freeTeamId}/self.png`,
        status: 'confirmed',
      },
    });
    assert.ok([401, 403].includes(capConfirmInsert.status));

    // Member can read payment status in Cabinet, but cannot insert/update
    const memberReadPay = await request(`/rest/v1/payments?select=id,status&team_id=eq.${paidTeamId}`, {
      token: member.token,
    });
    assert.equal(memberReadPay.status, 200);
    assert.deepEqual(memberReadPay.data, [{ id: paymentId, status: 'pending' }]);

    // 9. Admin rejects -> captain submits new pending -> admin confirms -> team becomes paid
    const adminReject = await request(`/rest/v1/payments?id=eq.${paymentId}`, {
      method: 'PATCH',
      token: admin.token,
      body: {
        status: 'rejected',
        reviewed_by: admin.id,
        reviewed_at: new Date().toISOString(),
        review_note: 'Blurry receipt',
      },
    });
    assert.equal(adminReject.status, 204);

    // After rejection, captain can insert a new pending payment
    const newReceiptPath = `${paidTeamId}/${Date.now()}-kaspi-receipt-2.png`;
    const uploadRes2 = await request(`/storage/v1/object/receipts/${newReceiptPath}`, {
      method: 'POST',
      token: paidCaptain.token,
      body: TINY_PNG,
      headers: { 'Content-Type': 'image/png' },
    });
    assert.equal(uploadRes2.status, 200);

    const payInsert2 = await request('/rest/v1/payments', {
      method: 'POST',
      token: paidCaptain.token,
      body: {
        team_id: paidTeamId,
        receipt_path: newReceiptPath,
        amount_kzt: 3000,
        receipt_uploaded_at: new Date().toISOString(),
        status: 'pending',
      },
      headers: { Prefer: 'return=representation' },
    });
    assert.equal(payInsert2.status, 201);
    const paymentId2 = payInsert2.data[0].id;

    // Admin confirms -> team status becomes paid (via trg_payment_confirmed)
    const adminConfirm = await request(`/rest/v1/payments?id=eq.${paymentId2}`, {
      method: 'PATCH',
      token: admin.token,
      body: {
        status: 'confirmed',
        confirmed_by: admin.id,
        confirmed_at: new Date().toISOString(),
        reviewed_by: admin.id,
        reviewed_at: new Date().toISOString(),
        review_note: null,
      },
    });
    assert.equal(adminConfirm.status, 204);

    const teamAfter = await request(`/rest/v1/teams?select=status&id=eq.${paidTeamId}`, {
      token: paidCaptain.token,
    });
    assert.equal(teamAfter.status, 200);
    assert.deepEqual(teamAfter.data, [{ status: 'paid' }]);
  });
});
