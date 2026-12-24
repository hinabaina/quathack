import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';
import { parseEnv } from 'node:util';
import { generateCsv } from '../src/lib/csv.js';
import { judgeText } from '../src/i18n/judge.js';
import {
  CRITERIA, MAX_TOTAL, describeCriteria, invalidCriteria, maxTotal, resultsCsvRows, scoresFromRow, toJudgingError, totalOf,
} from '../src/lib/judging.js';

// Integration tests for supabase/migrations/20261216_judging.sql on the local Supabase stack.
// Every row this file creates carries the run id; judging_settings is restored in after().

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
  assert.ok(key, 'Set the local anon key in .work/local-supabase.env');
  try {
    const health = await fetch(api + '/auth/v1/health', {
      headers: { apikey: key }, redirect: 'error', signal: AbortSignal.timeout(3000),
    });
    if (!health.ok) return { skip: `Local Supabase health check returned HTTP ${health.status}` };
  } catch {
    return { skip: 'Local Supabase is unreachable at ' + api };
  }
  return { api, key };
}

const { api, key, skip } = await localConfig();
const password = 'JudgingTest-' + randomUUID();
const run = randomUUID();
const emailFor = (name) => `qt-jdg-${run}-${name}@example.kz`;

function psql(query) {
  return execFileSync('docker', [
    'exec', '-i', 'supabase_db_qt-supa', 'psql', '-U', 'postgres', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-tAc', query,
  ], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}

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

function assertOk(result, label = '') {
  assert.equal(result.status, 200, `${label} HTTP ${result.status}: ${JSON.stringify(result.data)}`);
  return result.data;
}

function assertRpcError(result, code) {
  assert.equal(result.status, 400, `Expected ${code}, got HTTP ${result.status}: ${JSON.stringify(result.data)}`);
  assert.equal(result.data.code, 'P0001');
  assert.equal(result.data.message, code);
}

function assertDenied(result) {
  assert.ok([401, 403].includes(result.status), `Expected 401/403, got ${result.status}: ${JSON.stringify(result.data)}`);
  assert.equal(result.data.code, '42501');
}

// Auth account without a password (cannot sign in); used for captains and assignment candidates.
function createAccount(name) {
  return psql(`insert into auth.users (id, email, raw_user_meta_data)
               values (gen_random_uuid(), '${emailFor(name)}', '{}'::jsonb) returning id`);
}

// Participant-shaped profile valid both with and without 20261215_community.sql.
function insertProfile(id, name, role) {
  // role 'captain' first: the registration-window trigger runs only for role = 'participant' inserts.
  psql(`insert into public.profiles (id, full_name, birth_date, phone, school_or_university, grade, role,
                                     participation, preferred_role, consent_at)
        values ('${id}', 'Judging ${name}', '2010-06-01', '+77001234567', 'Test School', 10,
                '${role === 'participant' ? 'captain' : role}', 'captain', 'backend', now());
        update public.profiles set role = '${role}' where id = '${id}';`);
}

async function createUser(name, role, judgeCase = null) {
  const email = emailFor(name);
  const created = await request('/auth/v1/signup', { method: 'POST', body: { email, password } });
  assert.equal(created.status, 200, `signup failed for ${name}: ${JSON.stringify(created.data)}`);
  const id = created.data.id ?? created.data.user?.id;
  assert.ok(id, `signup returned no user id for ${name}`);
  psql(`update auth.users set email_confirmed_at = now() where id = '${id}'`);
  insertProfile(id, name, role);
  if (judgeCase) psql(`update public.profiles set judge_case_id = '${judgeCase}' where id = '${id}'`);
  const signedIn = await request('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } });
  assert.equal(signedIn.status, 200, `sign-in failed for ${name}: ${JSON.stringify(signedIn.data)}`);
  return { id, email, token: signedIn.data.access_token };
}

function createTeam(name, caseId, captainId, { submission = true, status = null } = {}) {
  const teamId = psql(`insert into public.teams (name, case_id, captain_id)
                       values ('JDG ${run.slice(0, 8)} ${name}', ${caseId ? `'${caseId}'` : 'null'}, '${captainId}')
                       returning id`);
  if (submission) {
    psql(`insert into public.submissions (team_id, repo_url, video_url, pdf_url, demo_url, description, self_made_confirmed)
          values ('${teamId}', 'https://github.com/example/${name}', 'https://youtu.be/${name}',
                  'https://example.kz/${name}.pdf', '', 'Project ${name}', true)`);
  }
  if (status) psql(`update public.teams set status = '${status}' where id = '${teamId}'`);
  return teamId;
}

const scoreArgs = (round, teamId, [f, v, p, i, u], comment = null) => ({
  p_round: round,
  p_team_id: teamId,
  p_functionality: f,
  p_value: v,
  p_presentation: p,
  p_innovation: i,
  p_uiux: u,
  p_comment: comment,
});

describe('Supabase jury scoring', { skip, concurrency: false }, () => {
  const u = {};
  const team = {};
  let savedSettings = '';
  let savedRequirements = '[]';
  // Cases: the community migration allows 'case1'/'case2'; without it only the legacy ids exist.
  let caseA = 'case1';
  let caseB = 'case2';

  before(async () => {
    const constraint = psql(`select pg_get_constraintdef(oid) from pg_constraint
                             where conname = 'teams_case_id_check'`);
    if (!constraint.includes('case1')) {
      caseA = 'olzha';
      caseB = 'alur';
    }
    savedSettings = psql(`select coalesce(json_agg(s), '[]') from public.judging_settings s`);
    // These tests cover the common scale: cases with their own criteria are in supabase-cases.test.mjs.
    savedRequirements = psql(`select coalesce(json_agg(json_build_object('id', id, 'requirements', requirements)), '[]') from public.cases`);
    psql(`update public.cases set requirements = requirements - 'criteria'`);

    u.admin = await createUser('admin', 'admin');
    u.judgeA = await createUser('judge-a', 'judge', caseA);
    u.judgeB = await createUser('judge-b', 'judge', caseB);
    u.judgeAll = await createUser('judge-all', 'judge');
    u.captain = await createUser('captain', 'participant');

    const captains = ['c2', 'c3', 'c4', 'c5', 'c6'].map((name) => {
      const id = createAccount(name);
      insertProfile(id, name, 'participant');
      return id;
    });
    u.candidate = createAccount('candidate');
    insertProfile(u.candidate, 'candidate', 'participant');

    team.t1 = createTeam('t1', caseA, u.captain.id);
    team.t2 = createTeam('t2', caseA, captains[0]);
    team.t3 = createTeam('t3', caseA, captains[1]);
    team.t4 = createTeam('t4', caseB, captains[2]);
    team.noSubmission = createTeam('nosub', caseA, captains[3], { submission: false });
    team.finalist = createTeam('final', caseA, captains[4], { status: 'finalist' });

    psql(`update public.judging_settings set is_open = false, results_published = false`);
  });

  after(() => {
    psql(`delete from public.teams where captain_id in (
            select id from auth.users where email like 'qt-jdg-${run}-%@example.kz')`);
    psql(`delete from auth.users where email like 'qt-jdg-${run}-%@example.kz'`);
    if (savedSettings) {
      psql(`update public.judging_settings s
            set is_open = o.is_open, results_published = o.results_published
            from json_populate_recordset(null::public.judging_settings, '${savedSettings}') o
            where o.round = s.round`);
    }
    psql(`update public.cases c set requirements = o.requirements
          from json_to_recordset('${savedRequirements}') as o(id text, requirements jsonb) where o.id = c.id`);
  });

  const mine = (rows) => rows.map((r) => r.team_id).filter((id) => Object.values(team).includes(id));

  it('anonymous visitors cannot read scores, settings or call judging RPCs', async () => {
    assertDenied(await request('/rest/v1/judge_scores?select=*'));
    assertDenied(await request('/rest/v1/judging_settings?select=*'));
    for (const [name, body] of [
      ['judge_list_teams', { p_round: 'online' }],
      ['judge_save_score', scoreArgs('online', team.t1, [1, 1, 1, 1, 1])],
      ['admin_results', { p_round: 'online' }],
      ['admin_round_scores', { p_round: 'online' }],
      ['admin_set_judge', { p_profile_id: u.candidate, p_case_id: null }],
      ['admin_set_judging', { p_round: 'online', p_is_open: true }],
      ['my_team_results', { p_round: 'online' }],
    ]) {
      const result = await rpc(name, body);
      assertDenied(result);
    }
  });

  it('a judge sees only the teams of the assigned case that are in the round', async () => {
    const a = mine(assertOk(await rpc('judge_list_teams', { p_round: 'online' }, u.judgeA.token)));
    assert.deepEqual(new Set(a), new Set([team.t1, team.t2, team.t3, team.finalist]));

    const b = mine(assertOk(await rpc('judge_list_teams', { p_round: 'online' }, u.judgeB.token)));
    assert.deepEqual(b, [team.t4]);

    const all = mine(assertOk(await rpc('judge_list_teams', { p_round: 'online' }, u.judgeAll.token)));
    assert.deepEqual(new Set(all), new Set([team.t1, team.t2, team.t3, team.t4, team.finalist]));

    const final = mine(assertOk(await rpc('judge_list_teams', { p_round: 'final' }, u.judgeA.token)));
    assert.deepEqual(final, [team.finalist]);

    const row = assertOk(await rpc('judge_list_teams', { p_round: 'online' }, u.judgeA.token))
      .find((r) => r.team_id === team.t1);
    assert.equal(row.repo_url, 'https://github.com/example/t1');
    assert.equal(row.pdf_url, 'https://example.kz/t1.pdf');
    assert.equal(row.demo_url, null);
    assert.equal(row.total, null);

    assertRpcError(await rpc('judge_list_teams', { p_round: 'semi' }, u.judgeA.token), 'invalid_round');
  });

  it('participants and admins-only RPCs reject non-judges', async () => {
    assertRpcError(await rpc('judge_list_teams', { p_round: 'online' }, u.captain.token), 'not_judge');
    assertRpcError(
      await rpc('judge_save_score', scoreArgs('online', team.t1, [30, 25, 20, 15, 10]), u.captain.token),
      'not_judge',
    );
    for (const token of [u.captain.token, u.judgeA.token]) {
      assertRpcError(await rpc('admin_results', { p_round: 'online' }, token), 'not_admin');
      assertRpcError(await rpc('admin_round_scores', { p_round: 'online' }, token), 'not_admin');
      assertRpcError(await rpc('admin_set_judging', { p_round: 'online', p_is_open: true }, token), 'not_admin');
      assertRpcError(await rpc('admin_list_judges', {}, token), 'not_admin');
      assertRpcError(await rpc('admin_find_account', { p_email: u.judgeA.email }, token), 'not_admin');
    }
  });

  it('scores cannot be saved while judging is closed', async () => {
    assertRpcError(
      await rpc('judge_save_score', scoreArgs('online', team.t1, [10, 10, 10, 10, 5]), u.judgeA.token),
      'judging_closed',
    );
    const opened = assertOk(await rpc('admin_set_judging', { p_round: 'online', p_is_open: true }, u.admin.token));
    assert.equal(opened.is_open, true);
    assert.equal(opened.results_published, false);
  });

  it('a judge cannot score a team of another case, outside the round or out of range', async () => {
    const save = (teamId, scores, comment) =>
      rpc('judge_save_score', scoreArgs('online', teamId, scores, comment), u.judgeA.token);
    assertRpcError(await save(team.t4, [10, 10, 10, 10, 5]), 'not_assigned');
    assertRpcError(await save(team.noSubmission, [10, 10, 10, 10, 5]), 'not_eligible');
    assertRpcError(await save(randomUUID(), [10, 10, 10, 10, 5]), 'not_found');
    for (const scores of [
      [31, 0, 0, 0, 0], [0, 26, 0, 0, 0], [0, 0, 21, 0, 0], [0, 0, 0, 16, 0], [0, 0, 0, 0, 11],
      [-1, 0, 0, 0, 0], [null, 0, 0, 0, 0],
    ]) {
      assertRpcError(await save(team.t1, scores), 'out_of_range');
    }
    assertRpcError(await save(team.t1, [10, 10, 10, 10, 5], 'x'.repeat(1001)), 'comment_too_long');
    assertRpcError(
      await rpc('judge_save_score', scoreArgs('final', team.t1, [10, 10, 10, 10, 5]), u.judgeA.token),
      'judging_closed',
    );
    assert.equal(psql(`select count(*) from public.judge_scores where team_id = '${team.t1}'`), '0');
  });

  it('judges cannot write score rows directly', async () => {
    const insert = await request('/rest/v1/judge_scores', {
      method: 'POST',
      token: u.judgeA.token,
      body: {
        round: 'online', team_id: team.t1, judge_id: u.judgeA.id,
        score_functionality: 30, score_value: 25, score_presentation: 20, score_innovation: 15, score_uiux: 10,
      },
    });
    assertDenied(insert);
  });

  it('saves and updates a score sheet; a judge reads only own sheets', async () => {
    const first = assertOk(await rpc(
      'judge_save_score', scoreArgs('online', team.t1, [30, 20, 10, 10, 5], '  Strong demo  '), u.judgeA.token,
    ));
    assert.equal(first.total, 75);
    assert.equal(first.comment, 'Strong demo');
    assert.equal(first.judge_id, u.judgeA.id);

    // Boundary values are accepted; the second save updates the same row.
    const max = assertOk(await rpc('judge_save_score', scoreArgs('online', team.t1, [30, 25, 20, 15, 10]), u.judgeA.token));
    assert.equal(max.id, first.id);
    assert.equal(max.total, 100);
    assert.equal(max.comment, null);
    const again = assertOk(await rpc('judge_save_score', scoreArgs('online', team.t1, [30, 20, 10, 10, 5]), u.judgeA.token));
    assert.equal(again.id, first.id);
    assert.ok(new Date(again.updated_at) >= new Date(first.updated_at));

    const save = (token, teamId, scores) => rpc('judge_save_score', scoreArgs('online', teamId, scores), token);
    assertOk(await save(u.judgeAll.token, team.t1, [20, 20, 10, 10, 5]));
    assertOk(await save(u.judgeA.token, team.t2, [25, 22, 10, 8, 5]));
    assertOk(await save(u.judgeAll.token, team.t2, [25, 22, 10, 8, 5]));
    assertOk(await save(u.judgeA.token, team.t3, [28, 20, 10, 7, 5]));
    assertOk(await save(u.judgeAll.token, team.t3, [28, 20, 10, 7, 5]));
    assertOk(await save(u.judgeB.token, team.t4, [21, 20, 15, 10, 8]));
    assertOk(await save(u.judgeAll.token, team.t4, [20, 20, 15, 10, 7]));

    const listed = assertOk(await rpc('judge_list_teams', { p_round: 'online' }, u.judgeA.token))
      .find((r) => r.team_id === team.t1);
    assert.equal(listed.total, 75);
    assert.equal(listed.score_functionality, 30);

    const ownRows = assertOk(await request('/rest/v1/judge_scores?select=judge_id,team_id', { token: u.judgeA.token }));
    assert.equal(ownRows.length, 3);
    assert.ok(ownRows.every((r) => r.judge_id === u.judgeA.id));
    const bRows = assertOk(await request('/rest/v1/judge_scores?select=judge_id,team_id', { token: u.judgeB.token }));
    assert.deepEqual(bRows, [{ judge_id: u.judgeB.id, team_id: team.t4 }]);
  });

  it('participants do not see score sheets', async () => {
    const rows = assertOk(await request('/rest/v1/judge_scores?select=*', { token: u.captain.token }));
    assert.deepEqual(rows, []);
    assertRpcError(await rpc('my_team_results', { p_round: 'online' }, u.captain.token), 'results_not_published');
  });

  it('computes averages, totals and places inside each case with tie-breaks', async () => {
    const rows = assertOk(await rpc('admin_results', { p_round: 'online' }, u.admin.token));
    const byTeam = Object.fromEntries(rows.map((r) => [r.team_id, r]));

    // All three caseA teams total 70: t3 wins on functionality (28), t2 beats t1 on value (22 vs 20).
    assert.deepEqual(
      [team.t1, team.t2, team.t3].map((id) => [byTeam[id].total, byTeam[id].place_in_case]),
      [[70, 3], [70, 2], [70, 1]],
    );
    assert.equal(byTeam[team.t1].scores_count, 2);
    assert.equal(byTeam[team.t1].avg_functionality, 25);
    assert.equal(byTeam[team.t1].avg_value, 20);
    assert.equal(byTeam[team.t2].avg_value, 22);

    // caseB is ranked separately; averages keep halves.
    assert.equal(byTeam[team.t4].place_in_case, 1);
    assert.equal(byTeam[team.t4].avg_functionality, 20.5);
    assert.equal(byTeam[team.t4].avg_uiux, 7.5);
    assert.equal(byTeam[team.t4].total, 73);

    // Unscored teams of the round are listed without a place; teams outside the round are absent.
    assert.equal(byTeam[team.finalist].scores_count, 0);
    assert.equal(byTeam[team.finalist].total, null);
    assert.equal(byTeam[team.finalist].place_in_case, null);
    assert.equal(byTeam[team.noSubmission], undefined);

    const sheets = assertOk(await rpc('admin_round_scores', { p_round: 'online' }, u.admin.token))
      .filter((r) => r.team_id === team.t1);
    assert.equal(sheets.length, 2);
    assert.deepEqual(new Set(sheets.map((r) => r.judge_name)), new Set(['Judging judge-a', 'Judging judge-all']));
    assert.deepEqual(new Set(sheets.map((r) => r.total)), new Set([75, 65]));
  });

  it('a full tie shares the place', async () => {
    // t2 gets t3's exact averages: both become first in caseA, t1 stays third.
    assertOk(await rpc('judge_save_score', scoreArgs('online', team.t2, [28, 20, 10, 7, 5]), u.judgeA.token));
    assertOk(await rpc('judge_save_score', scoreArgs('online', team.t2, [28, 20, 10, 7, 5]), u.judgeAll.token));
    const rows = assertOk(await rpc('admin_results', { p_round: 'online' }, u.admin.token));
    const place = (id) => rows.find((r) => r.team_id === id).place_in_case;
    assert.deepEqual([place(team.t3), place(team.t2), place(team.t1)], [1, 1, 3]);
  });

  it('a team sees only its own averages after publication', async () => {
    assertOk(await rpc('admin_set_judging', { p_round: 'online', p_results_published: true }, u.admin.token));
    const rows = assertOk(await rpc('my_team_results', { p_round: 'online' }, u.captain.token));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].team_id, team.t1);
    assert.equal(rows[0].place_in_case, 3);
    assert.equal(rows[0].total, 70);
    assert.equal('comment' in rows[0], false);
    assert.equal('judge_id' in rows[0], false);
    // Publication does not open the raw sheets.
    assert.deepEqual(assertOk(await request('/rest/v1/judge_scores?select=*', { token: u.captain.token })), []);
    assertRpcError(await rpc('my_team_results', { p_round: 'final' }, u.captain.token), 'results_not_published');
  });

  it('only an admin assigns judges', async () => {
    for (const token of [u.captain.token, u.judgeAll.token]) {
      assertRpcError(await rpc('admin_set_judge', { p_profile_id: u.candidate, p_case_id: caseB }, token), 'not_admin');
      assertRpcError(await rpc('admin_unset_judge', { p_profile_id: u.judgeB.id }, token), 'not_admin');
    }
    assert.equal(psql(`select role from public.profiles where id = '${u.candidate}'`), 'participant');

    const set = (id, caseId) => rpc('admin_set_judge', { p_profile_id: id, p_case_id: caseId }, u.admin.token);
    assertRpcError(await set(u.candidate, 'case9'), 'invalid_case');
    assertRpcError(await set(u.captain.id, caseA), 'already_in_team');
    assertRpcError(await set(u.admin.id, caseA), 'not_eligible');
    assertRpcError(await set(randomUUID(), caseA), 'not_found');

    const found = assertOk(await rpc('admin_find_account', { p_email: ` ${emailFor('candidate').toUpperCase()} ` }, u.admin.token));
    assert.equal(found.length, 1);
    assert.equal(found[0].id, u.candidate);
    assert.equal(found[0].has_profile, true);
    assert.equal(found[0].in_team, false);

    const made = assertOk(await set(u.candidate, caseB));
    assert.deepEqual(made[0], { id: u.candidate, full_name: 'Judging candidate', role: 'judge', judge_case_id: caseB });
    const judges = assertOk(await rpc('admin_list_judges', {}, u.admin.token));
    const listed = judges.find((j) => j.id === u.candidate);
    assert.equal(listed.email, emailFor('candidate'));
    assert.equal(judges.find((j) => j.id === u.judgeA.id).online_scores, 3);

    const allCases = assertOk(await set(u.candidate, null));
    assert.equal(allCases[0].judge_case_id, null);

    const removed = assertOk(await rpc('admin_unset_judge', { p_profile_id: u.candidate }, u.admin.token));
    assert.equal(removed[0].role, 'participant');
    assertRpcError(await rpc('admin_unset_judge', { p_profile_id: u.candidate }, u.admin.token), 'not_found');
  });
});

// supabase/migrations/20261217_staff_accounts.sql: jury accounts without participant data.
describe('Supabase staff accounts', { skip, concurrency: false }, () => {
  const u = {};
  let caseA = 'case1';
  let caseB = 'case2';
  let teamA = '';
  let joinCode = '';

  // Account created the way an organizer does it in Supabase Dashboard: email and password, no metadata.
  async function createStaffAccount(name) {
    const email = emailFor(name);
    const created = await request('/auth/v1/signup', { method: 'POST', body: { email, password } });
    assert.equal(created.status, 200, `signup failed for ${name}: ${JSON.stringify(created.data)}`);
    const id = created.data.id ?? created.data.user?.id;
    psql(`update auth.users set email_confirmed_at = now() where id = '${id}'`);
    return { id, email };
  }

  async function signIn(email) {
    const signedIn = await request('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } });
    assert.equal(signedIn.status, 200, `sign-in failed for ${email}: ${JSON.stringify(signedIn.data)}`);
    return signedIn.data.access_token;
  }

  const invite = (body, token = u.admin.token) => rpc('admin_invite_judge', body, token);

  // Runs a statement that must fail and returns the error text.
  function psqlError(query) {
    try {
      psql(query);
    } catch (error) {
      return String(error.stderr || error.message);
    }
    assert.fail(`Expected an error from: ${query}`);
  }

  before(async () => {
    const constraint = psql(`select pg_get_constraintdef(oid) from pg_constraint where conname = 'teams_case_id_check'`);
    if (!constraint.includes('case1')) {
      caseA = 'olzha';
      caseB = 'alur';
    }
    u.admin = await createUser('st-admin', 'admin');
    u.participant = await createUser('st-participant', 'participant');
    u.captain = await createUser('st-captain', 'participant');
    u.staff = await createStaffAccount('st-judge');
    teamA = createTeam('st-a', caseA, u.captain.id);
    const captainB = createAccount('st-captain-b');
    insertProfile(captainB, 'st-captain-b', 'participant');
    createTeam('st-b', caseB, captainB);
    joinCode = psql(`select join_code from public.teams where id = '${teamA}'`);
  });

  after(() => {
    psql(`delete from public.teams where captain_id in (
            select id from auth.users where email like 'qt-jdg-${run}-%@example.kz')`);
    psql(`delete from auth.users where email like 'qt-jdg-${run}-%@example.kz'`);
  });

  it('participant profiles still require birth date, phone and school', () => {
    const id = createAccount('st-incomplete');
    const base = (fields) => `insert into public.profiles (id, full_name, birth_date, phone, school_or_university, grade,
                                                            role, participation, preferred_role, consent_at)
                              values ('${id}', 'Judging incomplete', ${fields}, 10, 'captain', 'captain', 'backend', now())`;
    assert.match(psqlError(base(`null, '+77001234567', 'Test School'`)), /invalid_birth_date/);
    assert.match(psqlError(base(`'2010-06-01', null, 'Test School'`)), /profiles_participant_fields_check/);
    assert.match(psqlError(base(`'2010-06-01', '+77001234567', null`)), /profiles_participant_fields_check/);
    assert.equal(psql(`select count(*) from public.profiles where id = '${id}'`), '0');

    // A staff profile cannot be turned into a participant without the participant data.
    psql(`insert into public.profiles (id, full_name, role) values ('${id}', 'Judging incomplete', 'judge')`);
    assert.match(psqlError(`update public.profiles set role = 'participant' where id = '${id}'`),
      /profiles_participant_fields_check/);
  });

  it('registration without a birth date is still rejected', async () => {
    const result = await request('/auth/v1/signup', {
      method: 'POST',
      body: {
        email: emailFor('st-no-birth'),
        password,
        data: {
          full_name: 'No Birth', phone: '+77001234567', school_or_university: 'Test School', grade: '10',
          education_level: 'school', participation: 'solo', preferred_role: 'backend',
          consent_at: new Date().toISOString(), registration_lang: 'ru',
        },
      },
    });
    assert.ok(result.status >= 400, `Expected a rejected signup, got HTTP ${result.status}`);
    assert.equal(psql(`select count(*) from auth.users where email = '${emailFor('st-no-birth')}'`), '0');
  });

  it('an account created without metadata gets no participant profile', () => {
    assert.equal(psql(`select count(*) from public.profiles where id = '${u.staff.id}'`), '0');
    // Supabase Dashboard -> Add user stores only email_verified in the metadata.
    const id = psql(`insert into auth.users (id, email, raw_user_meta_data)
                     values (gen_random_uuid(), '${emailFor('st-dashboard')}', '{"email_verified": true}'::jsonb)
                     returning id`);
    assert.equal(psql(`select count(*) from public.profiles where id = '${id}'`), '0');
  });

  it('only an admin invites jury members', async () => {
    const body = { p_email: u.staff.email, p_full_name: 'Jury Member', p_case_id: caseA };
    assertDenied(await rpc('admin_invite_judge', body));
    for (const token of [u.participant.token, u.captain.token]) {
      assertRpcError(await invite(body, token), 'not_admin');
    }
    assert.equal(psql(`select count(*) from public.profiles where id = '${u.staff.id}'`), '0');
  });

  it('rejects invalid input and unknown emails', async () => {
    assertRpcError(await invite({ p_email: 'not-an-email', p_full_name: null, p_case_id: null }), 'invalid_email');
    assertRpcError(await invite({ p_email: '', p_full_name: null, p_case_id: null }), 'invalid_email');
    assertRpcError(await invite({ p_email: u.staff.email, p_full_name: 'X', p_case_id: null }), 'invalid_name');
    assertRpcError(await invite({ p_email: u.staff.email, p_full_name: 'x'.repeat(101), p_case_id: null }), 'invalid_name');
    assertRpcError(await invite({ p_email: u.staff.email, p_full_name: null, p_case_id: 'case9' }), 'invalid_case');
    assertRpcError(await invite({ p_email: emailFor('nobody'), p_full_name: null, p_case_id: null }), 'user_not_found');
    assertRpcError(await invite({ p_email: u.captain.email, p_full_name: null, p_case_id: null }), 'already_in_team');
    assertRpcError(await invite({ p_email: u.admin.email, p_full_name: null, p_case_id: null }), 'not_eligible');
    assert.equal(psql(`select count(*) from public.profiles where id = '${u.staff.id}'`), '0');
  });

  it('creates a jury profile without birth date, phone or school', async () => {
    const made = assertOk(await invite({
      p_email: `  ${u.staff.email.toUpperCase()} `, p_full_name: '  Aigerim   Jury ', p_case_id: caseA,
    }));
    assert.deepEqual(made[0], {
      id: u.staff.id, email: u.staff.email, full_name: 'Aigerim Jury', role: 'judge', judge_case_id: caseA, created: true,
    });
    assert.equal(
      psql(`select concat_ws('|', birth_date, phone, school_or_university, grade, is_public)
            from public.profiles where id = '${u.staff.id}'`),
      'f',
    );

    // Without a name the profile is named after the email; a second invite updates case and name.
    const other = await createStaffAccount('st-judge-2');
    const unnamed = assertOk(await invite({ p_email: other.email, p_full_name: null, p_case_id: null }));
    assert.equal(unnamed[0].full_name, other.email.split('@')[0]);
    assert.equal(unnamed[0].judge_case_id, null);
    const renamed = assertOk(await invite({ p_email: other.email, p_full_name: 'Second Jury', p_case_id: caseB }));
    assert.deepEqual([renamed[0].full_name, renamed[0].judge_case_id, renamed[0].created], ['Second Jury', caseB, false]);
    const kept = assertOk(await invite({ p_email: other.email, p_full_name: '', p_case_id: caseB }));
    assert.equal(kept[0].full_name, 'Second Jury');

    const judges = assertOk(await rpc('admin_list_judges', {}, u.admin.token));
    assert.equal(judges.find((j) => j.id === u.staff.id).email, u.staff.email);
  });

  it('the invited jury member signs in, reads the profile and sees the teams of the case', async () => {
    u.staff.token = await signIn(u.staff.email);
    const profile = assertOk(await request(`/rest/v1/profiles?select=id,role,judge_case_id,birth_date&id=eq.${u.staff.id}`, {
      token: u.staff.token,
    }));
    assert.deepEqual(profile, [{ id: u.staff.id, role: 'judge', judge_case_id: caseA, birth_date: null }]);

    const teams = assertOk(await rpc('judge_list_teams', { p_round: 'online' }, u.staff.token));
    const names = teams.map((t) => t.team_name).filter((n) => n.startsWith(`JDG ${run.slice(0, 8)} st-`));
    assert.deepEqual(names, [`JDG ${run.slice(0, 8)} st-a`]);
    assert.ok(teams.every((t) => t.case_id === caseA));

    // The jury member cannot change the own role or join a team.
    const selfPromote = await request(`/rest/v1/profiles?id=eq.${u.staff.id}`, {
      method: 'PATCH', token: u.staff.token, body: { role: 'admin' }, headers: { Prefer: 'return=minimal' },
    });
    assert.ok(selfPromote.status >= 400, `role change must fail, got HTTP ${selfPromote.status}`);
    assertRpcError(await rpc('join_team_by_code', { p_code: joinCode, p_role: null }, u.staff.token), 'not_eligible');
  });

  it('inviting a participant cancels pending team requests', async () => {
    psql(`insert into public.team_join_requests (team_id, profile_id, kind, status)
          values ('${teamA}', '${u.participant.id}', 'request', 'pending')`);
    const made = assertOk(await invite({ p_email: u.participant.email, p_full_name: null, p_case_id: caseB }));
    assert.equal(made[0].role, 'judge');
    assert.equal(made[0].full_name, 'Judging st-participant');
    assert.equal(made[0].created, false);
    assert.equal(psql(`select status from public.team_join_requests where profile_id = '${u.participant.id}'`), 'cancelled');
  });

  it('removing the jury role: participants return to participant, staff accounts become staff', async () => {
    const back = assertOk(await rpc('admin_unset_judge', { p_profile_id: u.participant.id }, u.admin.token));
    assert.equal(back[0].role, 'participant');

    const staff = assertOk(await rpc('admin_unset_judge', { p_profile_id: u.staff.id }, u.admin.token));
    assert.deepEqual([staff[0].role, staff[0].judge_case_id], ['staff', null]);
    assertRpcError(await rpc('judge_list_teams', { p_round: 'online' }, u.staff.token), 'not_judge');
    assertRpcError(await rpc('join_team_by_code', { p_code: joinCode, p_role: null }, u.staff.token), 'not_eligible');
    const people = assertOk(await rpc('list_people', {
      p_query: 'Aigerim', p_role: null, p_city: null, p_looking: null, p_limit: 50, p_offset: 0,
    }, u.participant.token));
    assert.equal(people.some((p) => p.id === u.staff.id), false);

    // A staff account can be invited again.
    const again = assertOk(await invite({ p_email: u.staff.email, p_full_name: null, p_case_id: null }));
    assert.deepEqual([again[0].role, again[0].judge_case_id, again[0].full_name], ['judge', null, 'Aigerim Jury']);
  });
});

describe('Jury scoring client helpers', () => {
  it('uses the 100-point scale from the regulations', () => {
    assert.deepEqual(CRITERIA.map((c) => [c.id, c.max]), [
      ['functionality', 30], ['value', 25], ['presentation', 20], ['innovation', 15], ['uiux', 10],
    ]);
    assert.equal(MAX_TOTAL, 100);
  });

  it('sums scores and rejects missing, fractional and out-of-range values', () => {
    const full = { functionality: 30, value: 25, presentation: 20, innovation: 15, uiux: 10 };
    assert.equal(totalOf(full), 100);
    assert.equal(totalOf({ ...full, uiux: null }), null);
    assert.deepEqual(invalidCriteria(full), []);
    assert.deepEqual(invalidCriteria({ ...full, functionality: 31, value: -1, uiux: 2.5, innovation: '' }),
      ['functionality', 'value', 'innovation', 'uiux']);
    assert.deepEqual(scoresFromRow({ score_functionality: 3, score_uiux: 1 }),
      { functionality: 3, value: null, presentation: null, innovation: null, uiux: 1 });
  });

  it('describes and sums the criteria of a case, bonus points on top of 100', () => {
    const base = [{ id: 'a', max: 60 }, { id: 'b', max: 40 }, { id: 'extra', max: 10, bonus: true }];
    const own = [{ id: 'a', name: 'First', checks: ['x'], levels: ['1', '2', '3', '4'] }];
    const list = describeCriteria(base, own, judgeText.ru.criteria);
    assert.deepEqual(list.map((c) => [c.name, c.max, c.bonus]), [['First', 60, false], ['b', 40, false], ['extra', 10, true]]);
    assert.equal(maxTotal(list), 100);
    assert.equal(totalOf({ a: 60, b: 40, extra: 10 }, list), 110);
    assert.deepEqual(invalidCriteria({ a: 61, b: 0 }, list), ['a', 'extra']);
    assert.deepEqual(scoresFromRow({ scores: { a: 5 } }, list), { a: 5, b: null, extra: null });
  });

  it('puts teams of cases with different criteria into one CSV', () => {
    const labels = {
      criteriaOf: (id) => (id === 'case1' ? [{ id: 'a', name: 'A', max: 100 }] : [{ id: 'b', name: 'B', max: 100 }]),
      caseName: (id) => id, roundName: (r) => r,
    };
    const rows = resultsCsvRows('online', [
      { case_id: 'case1', averages: { a: 7 }, total: 7 }, { case_id: 'case2', averages: { b: 8 }, total: 8 },
    ], labels);
    assert.deepEqual(rows.map((r) => r.slice(6)), [['A (100)', 'B (100)', undefined], [7, '', 7], ['', 8, 8]]);
  });

  it('maps server and network errors to codes', () => {
    assert.deepEqual(toJudgingError({ message: 'not_assigned', code: 'P0001' }, 400), { code: 'not_assigned', message: 'not_assigned' });
    assert.equal(toJudgingError({ message: 'permission denied', code: '42501' }, 401).code, 'forbidden');
    assert.equal(toJudgingError({ message: 'TypeError: Failed to fetch' }, 0).code, 'network');
    assert.equal(toJudgingError({ message: 'something else' }, 500).code, 'unknown');
    assert.equal(toJudgingError(null), null);
  });

  it('builds a ranking CSV with BOM and formula protection', () => {
    const pt = judgeText.ru.panel;
    const labels = {
      round: pt.round, case: pt.case, place: pt.place, team: pt.team, status: pt.status, count: pt.count,
      total: pt.total, criteriaOf: () => describeCriteria(null, null, judgeText.ru.criteria),
      caseName: (id) => judgeText.ru.cases[id] || judgeText.ru.caseNone, roundName: (r) => judgeText.ru.rounds[r],
    };
    const rows = resultsCsvRows('online', [{
      case_id: 'case1', place_in_case: 1, team_name: '=HYPERLINK("x")', team_status: 'submitted', scores_count: 2,
      averages: { functionality: 25.5, value: 20, presentation: 10, innovation: 10, uiux: 5 }, total: 70.5,
    }], labels);
    assert.equal(rows[0].length, 12);
    const csv = generateCsv(rows);
    assert.ok(csv.startsWith('\uFEFF'));
    assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`));
    assert.ok(csv.endsWith('25.5,20,10,10,5,70.5'));
  });

  it('has the same text keys in ru, kz and en', () => {
    const keys = (obj, prefix = '') => Object.entries(obj).flatMap(([k, v]) =>
      v && typeof v === 'object' && !Array.isArray(v) ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`]);
    const ru = keys(judgeText.ru).sort();
    assert.deepEqual(keys(judgeText.kz).sort(), ru);
    assert.deepEqual(keys(judgeText.en).sort(), ru);
  });
});
