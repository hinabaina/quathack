import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';
import { parseEnv } from 'node:util';
import { finalText } from '../src/i18n/final.js';

// Integration tests for supabase/migrations/20270111_final_teams.sql on the local Supabase stack.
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
const password = 'Final-' + randomUUID();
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
const rpc = (name, token, body = {}) => request('/rest/v1/rpc/' + name, { body, token });

it('final texts exist in all three languages', () => {
  const keys = (o) => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? keys(v).map((x) => `${k}.${x}`) : k)).sort();
  for (const lang of ['kz', 'en']) assert.deepEqual(keys(finalText[lang]), keys(finalText.ru));
});

describe('Finalist teams', { skip, concurrency: false }, () => {
  const users = {};
  const teams = {};
  const url = 'https://example.kz/slides.pdf';

  before(async () => {
    for (const name of ['one', 'two', 'mate', 'admin']) {
      const email = `qt-fin-${run}-${name}@example.kz`;
      const created = await request('/auth/v1/signup', { body: { email, password } });
      const id = created.data.id ?? created.data.user?.id;
      psql(`update auth.users set email_confirmed_at = now() where id = '${id}';
            insert into public.profiles (id, full_name, birth_date, phone, school_or_university, grade, role, participation, preferred_role, consent_at)
            values ('${id}', 'Final ${name}', '2010-06-01', '+77001234567', 'Test School', 10, '${name === 'admin' ? 'admin' : 'captain'}', 'captain', 'backend', now());`);
      if (name === 'one' || name === 'two') {
        teams[name] = psql(`insert into public.teams (name, case_id, captain_id) values ('FIN ${run} ${name}', 'case2', '${id}') returning id`);
      }
      const session = await request('/auth/v1/token?grant_type=password', { body: { email, password } });
      users[name] = { id, token: session.data.access_token };
    }
    psql(`insert into public.team_members (team_id, profile_id, role_in_team) values ('${teams.one}', '${users.mate.id}', 'frontend');
          update public.teams set status = 'finalist' where id = '${teams.one}';
          insert into public.final_teams (team_id, answer_until, presentation_until)
          values ('${teams.one}', now() + interval '1 day', now() + interval '2 days');`);
  });
  after(() => {
    psql(`delete from public.teams where name like 'FIN ${run} %'; delete from auth.users where email like 'qt-fin-${run}-%'`);
  });

  it('shows the final only to members of a finalist team', async () => {
    for (const name of ['one', 'mate']) {
      const { data } = await rpc('my_final', users[name].token);
      assert.deepEqual([data.attending, data.answer_open, data.presentation_open, data.presentation_url], [null, true, true, null]);
    }
    assert.equal((await rpc('my_final', users.two.token)).data, null);
    assert.ok([401, 403].includes((await rpc('my_final')).status));
  });

  it('takes the presentation only after the team has confirmed that it comes', async () => {
    assert.match((await rpc('send_final_presentation', users.one.token, { p_url: url })).data.message, /not_eligible/);
    assert.equal((await rpc('answer_final', users.mate.token, { p_attending: true })).data.attending, true);
    for (const bad of ['http://example.kz/a', 'javascript:alert(1)', 'https://a b', '', null]) {
      assert.match((await rpc('send_final_presentation', users.one.token, { p_url: bad })).data.message, /invalid_url/);
    }
    assert.equal((await rpc('send_final_presentation', users.mate.token, { p_url: url })).data.presentation_url, url);
    assert.equal(psql(`select answered_by = '${users.mate.id}' and presentation_by = '${users.mate.id}' from public.final_teams where team_id = '${teams.one}'`), 't');
  });

  it('refuses answers of other teams and after the deadlines', async () => {
    assert.match((await rpc('answer_final', users.two.token, { p_attending: true })).data.message, /not_eligible/);
    assert.match((await rpc('send_final_presentation', users.two.token, { p_url: url })).data.message, /not_eligible/);
    assert.match((await rpc('answer_final', users.one.token, { p_attending: null })).data.message, /not_eligible/);
    psql(`update public.final_teams set answer_until = now(), presentation_until = now() where team_id = '${teams.one}'`);
    assert.match((await rpc('answer_final', users.one.token, { p_attending: false })).data.message, /not_eligible/);
    assert.match((await rpc('send_final_presentation', users.one.token, { p_url: url + '2' })).data.message, /not_eligible/);
    const { data } = await rpc('my_final', users.one.token);
    assert.deepEqual([data.attending, data.answer_open, data.presentation_open, data.presentation_url], [true, false, false, url]);
  });

  it('gives the list to admins only and keeps the table closed', async () => {
    const row = (await rpc('admin_finals', users.admin.token)).data.find((r) => r.team_id === teams.one);
    assert.deepEqual([row.attending, row.answered_by, row.presentation_url], [true, 'Final mate', url]);
    assert.match((await rpc('admin_finals', users.one.token)).data.message, /forbidden/);
    assert.ok([401, 403].includes((await rpc('admin_finals')).status));
    assert.ok([401, 403].includes((await request('/rest/v1/final_teams?select=*', { token: users.one.token })).status));
  });
});
