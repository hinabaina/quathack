import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';
import { parseEnv } from 'node:util';
import { resultsText } from '../src/i18n/results.js';

// Integration tests for supabase/migrations/20270110_team_results.sql on the local Supabase stack.
async function localConfig() {
  try {
    const env = parseEnv(await readFile(new URL('../.work/local-supabase.env', import.meta.url), 'utf8'));
    assert.equal(env.VITE_SUPABASE_URL, 'http://127.0.0.1:54321');
    const health = await fetch(env.VITE_SUPABASE_URL + '/auth/v1/health', {
      headers: { apikey: env.VITE_SUPABASE_ANON_KEY }, signal: AbortSignal.timeout(3000),
    });
    return health.ok ? { api: env.VITE_SUPABASE_URL, key: env.VITE_SUPABASE_ANON_KEY } : { skip: 'Local Supabase is not healthy' };
  } catch (error) {
    if (error instanceof assert.AssertionError) throw error;
    return { skip: 'Local Supabase is not available' };
  }
}
const { api, key, skip } = await localConfig();
const run = randomUUID().slice(0, 8);
const password = 'TeamResult-' + randomUUID();
const psql = (query) => execFileSync('docker', [
  'exec', '-i', 'supabase_db_qt-supa', 'psql', '-U', 'postgres', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-tAc', query,
], { encoding: 'utf8' }).trim();
async function request(path, { body, token, method = body ? 'POST' : 'GET' } = {}) {
  const r = await fetch(api + path, {
    method,
    headers: { apikey: key, 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    body: body && JSON.stringify(body),
  });
  return { status: r.status, data: await r.json().catch(() => null) };
}
const result = (token, round = 'online') => request('/rest/v1/rpc/my_team_result', { body: { p_round: round }, token });

it('result texts exist in all three languages', () => {
  const keys = Object.keys(resultsText.ru).sort();
  for (const lang of ['kz', 'en']) assert.deepEqual(Object.keys(resultsText[lang]).sort(), keys);
});

describe('Published team results', { skip, concurrency: false }, () => {
  const users = {};
  const teams = {};
  let published;
  const setPublished = (value) => psql(`update public.judging_settings set results_published = ${value} where round = 'online'`);

  before(async () => {
    published = psql(`select results_published from public.judging_settings where round = 'online'`) === 't';
    for (const name of ['one', 'two', 'three']) {
      const email = `qt-res-${run}-${name}@example.kz`;
      const created = await request('/auth/v1/signup', { body: { email, password } });
      const id = created.data.id ?? created.data.user?.id;
      psql(`update auth.users set email_confirmed_at = now() where id = '${id}';
            insert into public.profiles (id, full_name, birth_date, phone, school_or_university, grade, role, participation, preferred_role, consent_at)
            values ('${id}', 'Result ${name}', '2010-06-01', '+77001234567', 'Test School', 10, 'captain', 'captain', 'backend', now());`);
      teams[name] = psql(`insert into public.teams (name, case_id, captain_id) values ('RES ${run} ${name}', 'case2', '${id}') returning id`);
      const session = await request('/auth/v1/token?grant_type=password', { body: { email, password } });
      users[name] = { id, token: session.data.access_token };
    }
    for (const [name, place, total] of [['one', 1, 96.75], ['two', 2, 33]]) {
      psql(`insert into public.team_results (round, team_id, case_id, place, teams_count, total, scores, feedback)
            values ('online', '${teams[name]}', 'case2', ${place}, 2, ${total}, '{"tech": 24.5}', 'Feedback ${name}')`);
    }
  });
  after(() => {
    setPublished(published);
    psql(`delete from public.teams where name like 'RES ${run} %'; delete from auth.users where email like 'qt-res-${run}-%'`);
  });

  it('shows nothing before publication', async () => {
    setPublished(false);
    assert.deepEqual(await result(users.one.token), { status: 200, data: [] });
  });

  it('shows a team only its own result after publication', async () => {
    setPublished(true);
    const { data } = await result(users.one.token);
    assert.equal(data.length, 1);
    assert.deepEqual([data[0].place, data[0].teams_count, data[0].total, data[0].feedback], [1, 2, 96.75, 'Feedback one']);
    assert.ok(Array.isArray(data[0].criteria) && data[0].criteria.length > 0);
    assert.equal((await result(users.two.token)).data[0].feedback, 'Feedback two');
    assert.deepEqual((await result(users.three.token)).data, [], 'a team without a result gets no row');
    assert.deepEqual((await result(users.one.token, 'final')).data, []);
  });

  it('keeps the table and the function closed for everyone else', async () => {
    assert.ok([401, 403].includes((await result()).status));
    assert.ok([401, 403].includes((await request('/rest/v1/team_results?select=*', { token: users.one.token })).status));
    assert.ok([401, 403].includes((await request('/rest/v1/team_results?select=*')).status));
  });
});
