import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';
import { parseEnv } from 'node:util';

// Tests for supabase/migrations/20270103_cases.sql on the local Supabase stack: cases and their files
// open by themselves at registration_settings.cases_publish_at and are closed before it.

async function localConfig() {
  let config;
  try {
    config = parseEnv(await readFile(new URL('../.work/local-supabase.env', import.meta.url), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return { skip: 'Local Supabase config .work/local-supabase.env is missing' };
    throw error;
  }
  const { VITE_SUPABASE_URL: api, VITE_SUPABASE_ANON_KEY: key } = config;
  assert.equal(api, 'http://127.0.0.1:54321');
  try {
    const health = await fetch(api + '/auth/v1/health', { headers: { apikey: key }, signal: AbortSignal.timeout(3000) });
    if (!health.ok) return { skip: `Local Supabase health check returned HTTP ${health.status}` };
  } catch {
    return { skip: 'Local Supabase is unreachable at ' + api };
  }
  return { api, key };
}

const { api, key, skip } = await localConfig();
const run = randomUUID().slice(0, 8);
const password = 'Cases-Test-' + run;

function sql(query) {
  return execFileSync(
    'docker',
    ['exec', '-i', 'supabase_db_qt-supa', 'psql', '-U', 'postgres', '-XqtA', '-v', 'ON_ERROR_STOP=1'],
    { encoding: 'utf8', input: query },
  ).trim();
}

async function request(path, { method = 'GET', body, token, apikey = key, headers = {} } = {}) {
  const raw = Buffer.isBuffer(body);
  const response = await fetch(api + path, {
    method,
    headers: {
      apikey,
      ...(token && { Authorization: 'Bearer ' + token }),
      ...(!raw && body !== undefined && { 'Content-Type': 'application/json' }),
      ...headers,
    },
    body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  const text = await response.text();
  try {
    return { status: response.status, data: text ? JSON.parse(text) : null };
  } catch {
    return { status: response.status, data: text };
  }
}

const rpc = (name, body, token, apikey) => request('/rest/v1/rpc/' + name, { method: 'POST', body, token, apikey });

describe('Cases opened by date', { skip, concurrency: false }, () => {
  const users = {};
  const teamId = randomUUID();
  const file = `case1/test-${run}.csv`;
  let settings;
  let savedCases;
  let serviceKey;

  const publishAt = (expr) => sql(`update public.registration_settings set cases_published = false, cases_publish_at = ${expr} where id`);
  const setCase = (caseId, token = users.captain.token) => request('/rest/v1/teams?select=case_id&id=eq.' + teamId, {
    method: 'PATCH', token, body: { case_id: caseId }, headers: { Prefer: 'return=representation' },
  });

  async function createUser(name, role) {
    const email = `qt-cases-${run}-${name}@example.kz`;
    const created = await request('/auth/v1/admin/users', {
      method: 'POST', token: serviceKey, apikey: serviceKey, body: { email, password, email_confirm: true },
    });
    assert.equal(created.status, 200, JSON.stringify(created.data));
    sql(`insert into public.profiles (id, full_name, birth_date, phone, school_or_university, grade, role, participation, preferred_role, consent_at)
         values ('${created.data.id}', 'Cases Test ${name}', '2010-01-01', '+77001234567', 'Test School', 9, 'captain', 'captain', 'backend', now());
         update public.profiles set role = '${role}' where id = '${created.data.id}';`);
    const signedIn = await request('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } });
    users[name] = { id: created.data.id, token: signedIn.data.access_token };
  }

  before(async () => {
    serviceKey = execFileSync('docker', ['exec', 'supabase_storage_qt-supa', 'printenv', 'SERVICE_KEY'], { encoding: 'utf8' }).trim();
    settings = JSON.parse(sql('select row_to_json(s) from public.registration_settings s where id'));
    savedCases = sql("select coalesce(json_agg(c), '[]') from public.cases c");
    sql(`delete from public.cases;
         insert into public.cases (id, position, content, requirements)
         select 'case' || n, n, jsonb_build_object('ru', jsonb_build_object('title', 'Secret title ' || n)), '{"video_max_min": 3}'
         from generate_series(1, 3) n`);
    await Promise.all([createUser('captain', 'participant'), createUser('member', 'participant'), createUser('outsider', 'participant'), createUser('admin', 'admin')]);
    sql(`insert into public.teams (id, name, captain_id) values ('${teamId}', 'Cases Team ${run}', '${users.captain.id}');
         insert into public.team_members (team_id, profile_id, role_in_team) values ('${teamId}', '${users.member.id}', 'ml');`);
  });

  after(() => {
    sql(`set storage.allow_delete_query = 'true';
         delete from storage.objects where bucket_id = 'case-files' and name = '${file}';
         delete from public.teams where id = '${teamId}';
         delete from auth.users where email like 'qt-cases-${run}-%';
         delete from public.cases;
         insert into public.cases select * from json_populate_recordset(null::public.cases, $json$${savedCases || '[]'}$json$);`);
    if (settings) {
      const at = settings.cases_publish_at ? `'${settings.cases_publish_at}'` : 'null';
      sql(`update public.registration_settings set cases_published = ${settings.cases_published}, cases_publish_at = ${at} where id`);
    }
  });

  it('before the date: no texts, titles, files or case choice for participants', async () => {
    publishAt("now() + interval '1 hour'");
    const seen = await rpc('get_cases', {}, users.captain.token);
    assert.equal(seen.status, 200, JSON.stringify(seen.data));
    assert.equal(seen.data.published, false);
    assert.deepEqual(seen.data.cases, []);
    assert.ok(Date.parse(seen.data.publish_at) > Date.parse(seen.data.now));

    assert.deepEqual((await request('/rest/v1/cases?select=*', { token: users.captain.token })).data, []);
    assert.equal((await request('/rest/v1/cases?select=*')).status, 401);
    assert.equal((await rpc('get_cases', {})).status, 401);
    const chosen = await setCase('case1');
    assert.equal(chosen.data.message, 'not_eligible');

    const upload = await request('/storage/v1/object/case-files/' + file, {
      method: 'POST', token: users.admin.token, body: Buffer.from('a,b\n1,2\n'), headers: { 'Content-Type': 'text/csv' },
    });
    assert.equal(upload.status, 200, JSON.stringify(upload.data));
    const read = await request('/storage/v1/object/authenticated/case-files/' + file, { token: users.captain.token });
    assert.notEqual(read.status, 200);
    const sign = await request('/storage/v1/object/sign/case-files/' + file, {
      method: 'POST', token: users.captain.token, body: { expiresIn: 60 },
    });
    assert.notEqual(sign.status, 200);
    const list = await request('/storage/v1/object/list/case-files', {
      method: 'POST', token: users.captain.token, body: { prefix: 'case1', limit: 100, offset: 0 },
    });
    assert.deepEqual(list.data, []);
  });

  it('admins preview the cases before the date; participants cannot change the date or upload files', async () => {
    const seen = await rpc('get_cases', {}, users.admin.token);
    assert.equal(seen.data.published, false);
    assert.deepEqual(seen.data.cases.map((c) => c.id), ['case1', 'case2', 'case3']);

    const patch = (token) => request('/rest/v1/registration_settings?id=is.true&select=cases_publish_at', {
      method: 'PATCH', token, headers: { Prefer: 'return=representation' }, body: { cases_publish_at: '2027-01-01T00:00:00+05:00' },
    });
    assert.deepEqual((await patch(users.captain.token)).data, []);
    assert.equal(Date.parse((await patch(users.admin.token)).data[0].cases_publish_at), Date.parse('2027-01-01T00:00:00+05:00'));

    const upload = await request('/storage/v1/object/case-files/case1/hack.csv', {
      method: 'POST', token: users.captain.token, body: Buffer.from('x'), headers: { 'Content-Type': 'text/csv' },
    });
    assert.notEqual(upload.status, 200);
  });

  it('opens by the clock alone: cases_published stays false', async () => {
    publishAt("now() + interval '2 seconds'");
    assert.equal((await rpc('get_cases', {}, users.captain.token)).data.published, false);
    await new Promise((resolve) => { setTimeout(resolve, 2300); });

    const seen = await rpc('get_cases', {}, users.captain.token);
    assert.equal(seen.data.published, true);
    assert.equal(seen.data.cases.length, 3);
    assert.equal(seen.data.cases[2].content.ru.title, 'Secret title 3');
    assert.equal(sql('select cases_published from public.registration_settings where id'), 'f');
    const read = await request('/storage/v1/object/authenticated/case-files/' + file, { token: users.outsider.token });
    assert.equal(read.status, 200);
    assert.equal((await request('/rest/v1/cases?select=*')).status, 401);
  });

  it('the captain chooses any of the three cases, but not a hidden or unknown one', async () => {
    const third = await setCase('case3');
    assert.equal(third.status, 200, JSON.stringify(third.data));
    assert.equal(third.data[0].case_id, 'case3');
    assert.equal((await setCase('case2')).data[0].case_id, 'case2');
    assert.deepEqual((await setCase('case1', users.member.token)).data, []);
    assert.equal((await setCase('olzha')).data.message, 'not_eligible');
    sql("update public.cases set is_active = false where id = 'case3'");
    assert.equal((await setCase('case3')).data.message, 'not_eligible');
    assert.equal((await rpc('get_cases', {}, users.captain.token)).data.cases.length, 2);
    sql("update public.cases set is_active = true where id = 'case3'");
  });

  it('a member chooses the case only while the team has none', async () => {
    const choose = (caseId, name) => rpc('choose_team_case', { p_case_id: caseId }, name && users[name].token);
    const refused = async (caseId, name) => assert.equal((await choose(caseId, name)).data.message, 'not_eligible', `${name} ${caseId}`);
    const current = () => sql(`select coalesce(case_id, 'none') from public.teams where id = '${teamId}'`);
    const clear = () => sql(`update public.teams set case_id = null where id = '${teamId}'`);
    const before = sql(`select case_id from public.teams where id = '${teamId}'`);
    const deadline = sql('select submission_deadline from public.registration_settings where id');
    try {
      sql("update public.registration_settings set submission_deadline = now() + interval '1 day' where id");
      await refused('case1', 'member');
      clear();
      await refused('case1', 'outsider');
      await refused('olzha', 'member');
      await refused(null, 'member');
      assert.notEqual((await choose('case1')).status, 200);
      sql("update public.registration_settings set submission_deadline = now() - interval '1 second' where id");
      await refused('case1', 'member');
      sql("update public.registration_settings set submission_deadline = now() + interval '1 day' where id");
      assert.equal(current(), 'none');
      // Two choices at the same moment: exactly one counts.
      const pair = await Promise.all([choose('case1', 'member'), choose('case2', 'captain')]);
      assert.deepEqual(pair.map((r) => r.status === 200).sort(), [false, true], JSON.stringify(pair));
      assert.equal(current(), pair.find((r) => r.status === 200).data);
      await refused('case2', 'member');
      assert.equal((await setCase('case2')).data[0].case_id, 'case2');
    } finally {
      sql(`update public.registration_settings set submission_deadline = '${deadline}' where id;
           update public.teams set case_id = '${before}' where id = '${teamId}'`);
    }
  });

  it('the online stage is scored by the criteria of the case, the final by the common scale', async () => {
    const rounds = sql("select json_agg(s) from public.judging_settings s");
    sql(`update public.cases set requirements = '{"criteria": [{"id": "a", "max": 60}, {"id": "b", "max": 40}, {"id": "extra", "max": 10, "bonus": true}]}' where id = 'case2';
         insert into public.submissions (team_id, repo_url, video_url, pdf_url, description, self_made_confirmed)
         values ('${teamId}', 'https://a.kz', 'https://a.kz', 'https://a.kz', 'x', true);
         update public.judging_settings set is_open = true`);
    try {
      const save = (scores, round = 'online', token = users.admin.token) => rpc(
        'judge_save_scores', { p_round: round, p_team_id: teamId, p_scores: scores, p_comment: null }, token,
      );
      for (const bad of [null, [], {}, { a: 60, b: 40 }, { a: 61, b: 0, extra: 0 }, { a: 1.5, b: 0, extra: 0 }, { a: -1, b: 0, extra: 0 },
        { a: null, b: 0, extra: 0 }, { a: 1, b: 1, extra: 1, more: 1 }, { functionality: 30, value: 25, presentation: 20, innovation: 15, uiux: 10 }]) {
        assert.equal((await save(bad)).data.message, 'out_of_range', JSON.stringify(bad));
      }
      assert.equal((await save({ a: 50, b: 30, extra: 5 }, 'online', users.captain.token)).data.message, 'not_judge');
      const saved = await save({ a: 50, b: 30, extra: 5 });
      assert.equal(saved.status, 200, JSON.stringify(saved.data));
      assert.equal(saved.data.total, 85);

      const listed = (await rpc('judge_teams', { p_round: 'online' }, users.admin.token)).data.find((r) => r.team_id === teamId);
      assert.deepEqual(listed.scores, { a: 50, b: 30, extra: 5 });
      assert.deepEqual(listed.criteria.map((c) => c.id), ['a', 'b', 'extra']);
      const result = (await rpc('admin_team_results', { p_round: 'online' }, users.admin.token)).data.find((r) => r.team_id === teamId);
      assert.deepEqual([result.total, result.averages], [85, { a: 50, b: 30, extra: 5 }]);

      sql(`update public.teams set status = 'finalist' where id = '${teamId}'`);
      assert.equal((await save({ a: 50, b: 30, extra: 5 }, 'final')).data.message, 'out_of_range');
      const final = await save({ functionality: 30, value: 25, presentation: 20, innovation: 15, uiux: 10 }, 'final');
      assert.deepEqual([final.data.total, final.data.score_functionality], [100, 30]);
    } finally {
      sql(`delete from public.submissions where team_id = '${teamId}';
           update public.teams set status = 'draft' where id = '${teamId}';
           update public.cases set requirements = '{"video_max_min": 3}' where id = 'case2';
           update public.judging_settings s set is_open = o.is_open from json_populate_recordset(null::public.judging_settings, '${rounds}') o where o.round = s.round`);
    }
  });

  it('jury members can be assigned to the third case', async () => {
    const set = await rpc('admin_set_judge', { p_profile_id: users.outsider.id, p_case_id: 'case3' }, users.admin.token);
    assert.equal(set.status, 200, JSON.stringify(set.data));
    assert.equal(set.data[0].judge_case_id, 'case3');
  });

  it('check reports: written by the server only, read by the team and admins', async () => {
    const start = (user, team, token = serviceKey, apikey = serviceKey) => rpc(
      'start_submission_check', { p_user_id: user.id, p_team_id: team }, token, apikey,
    );
    assert.notEqual((await start(users.captain, null, users.captain.token, key)).status, 200);
    assert.equal((await start(users.captain, teamId)).data.error, 'not_allowed');
    assert.equal((await start(users.outsider, null)).data.error, 'no_team');
    assert.equal((await start(users.admin, teamId)).data.error, 'no_submission');
    const first = await start(users.member, null);
    assert.deepEqual(first.data, { team_id: teamId, saved: null, requirements: { video_max_min: 3 } });
    assert.equal((await start(users.captain, null)).data.error, 'too_soon');

    sql(`update public.submission_checks set report = '{"items": []}', checked_at = now() where team_id = '${teamId}'`);
    const read = (token) => request('/rest/v1/submission_checks?select=report&team_id=eq.' + teamId, { token });
    assert.equal((await read(users.member.token)).data.length, 1);
    assert.equal((await read(users.admin.token)).data.length, 1);
    assert.deepEqual((await read(users.outsider.token)).data, []);
    const forged = await request('/rest/v1/submission_checks?team_id=eq.' + teamId, {
      method: 'PATCH', token: users.captain.token, body: { report: { items: [], forged: true } },
    });
    assert.ok([401, 403].includes(forged.status), String(forged.status));
  });
});
