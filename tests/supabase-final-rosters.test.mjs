import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, before, beforeEach, describe, it } from 'node:test';
import { parseEnv } from 'node:util';
import { toSignUpMetadata } from '../shared/registration.js';

// Integration tests for supabase/migrations/20270113_final_rosters.sql on the local Supabase stack.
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
const password = 'Roster-1' + randomUUID();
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

describe('Line-ups of finalist teams', { skip, concurrency: false }, () => {
  const users = {};
  let teams = {};
  let codes = {};
  let settings;
  const email = (name) => `qt-ros-${run}-${name}@example.kz`;
  const rpc = (name, who, body = {}) => request('/rest/v1/rpc/' + name, { body, token: users[who]?.token });
  const join = (who, team) => rpc('join_team_by_code', who, { p_code: codes[team] });
  const certificate = async (who) => (await rpc('my_certificate', who)).data?.kind ?? null;
  const teamOf = (who) => psql(`select coalesce((select t.name from team_members m join teams t on t.id = m.team_id where m.profile_id = '${users[who].id}'), '')`).split(' ').pop();
  const role = (who) => psql(`select role from profiles where id = '${users[who].id}'`);
  const refused = async (promise, message) => {
    const { status, data } = await promise;
    assert.ok(status >= 400, `expected ${message}, got ${status}`);
    assert.equal(data.message, message);
  };

  before(async () => {
    settings = psql(`select format('update public.registration_settings set closes_at = %L, submission_deadline = %L', closes_at, submission_deadline) from public.registration_settings`)
      + `; update public.judging_settings set results_published = ${psql(`select results_published from public.judging_settings where round = 'online'`) === 't'} where round = 'online'`;
    psql(`update public.judging_settings set results_published = true where round = 'online'`);
    for (const name of ['cap', 'mate', 'third', 'fourth', 'other', 'othermate', 'solo', 'free', 'cap2', 'admin']) {
      const created = await request('/auth/v1/signup', { body: { email: email(name), password } });
      const id = created.data.id ?? created.data.user?.id;
      // Like production: registration is over, so the profile is added by the server.
      psql(`update auth.users set email_confirmed_at = now() where id = '${id}';
            alter table public.profiles disable trigger trg_profiles_validate_registration;
            insert into public.profiles (id, full_name, birth_date, phone, school_or_university, grade, role, participation, preferred_role, consent_at)
            values ('${id}', 'Roster ${name}', '2010-06-01', '+77001234567', 'Test School', 10, '${name === 'admin' ? 'admin' : 'participant'}', 'member', 'backend', now());
            alter table public.profiles enable trigger trg_profiles_validate_registration;`);
      const session = await request('/auth/v1/token?grant_type=password', { body: { email: email(name), password } });
      users[name] = { id, token: session.data.access_token };
    }
  });
  beforeEach(() => {
    const u = (name) => users[name].id;
    psql(`delete from public.teams where name like 'ROS ${run} %';
          delete from public.kept_certificates where profile_id in (select id from auth.users where email like 'qt-ros-${run}-%');
          delete from public.join_code_failures where profile_id in (select id from auth.users where email like 'qt-ros-${run}-%');
          update public.registration_settings set closes_at = now() - interval '2 days', submission_deadline = now() - interval '2 days'`);
    teams = {};
    codes = {};
    for (const [name, captain] of [['final', 'cap'], ['final2', 'cap2'], ['judged', 'other'], ['draft', 'solo']]) {
      [teams[name], codes[name]] = psql(`insert into public.teams (name, case_id, captain_id, created_at) values ('ROS ${run} ${name}', 'case2', '${u(captain)}', now() - interval '9 days') returning id, join_code`).split('|');
    }
    const result = (team) => `insert into public.team_results (round, team_id, case_id, place, teams_count, total, scores, feedback) values ('online', '${teams[team]}', 'case2', 1, 3, 50, '{}', 'ok');`;
    psql(`${result('final')} ${result('final2')} ${result('judged')}
          insert into public.team_members (team_id, profile_id, role_in_team) values ('${teams.final}', '${u('mate')}', 'frontend'), ('${teams.judged}', '${u('othermate')}', 'ml');
          update public.team_members set created_at = now() - interval '9 days' where team_id in ('${Object.values(teams).join("','")}');
          update public.teams set status = 'finalist' where id in ('${teams.final}', '${teams.final2}');
          insert into public.final_teams (team_id, answer_until, presentation_until)
          values ('${teams.final}', now() + interval '1 day', now() + interval '1 day'), ('${teams.final2}', now() + interval '1 day', now() + interval '1 day');`);
  });
  after(() => {
    psql(`delete from public.teams where name like 'ROS ${run} %'; delete from auth.users where email like 'qt-ros-${run}-%'; ${settings}`);
  });

  it('takes people without a team, at most four, and only into finalist teams', async () => {
    assert.equal((await join('free', 'final')).status, 200);
    assert.equal(teamOf('free'), 'final');
    assert.equal(await certificate('free'), 'finalist');
    await refused(join('free', 'final'), 'already_in_team');
    await refused(join('third', 'judged'), 'registration_closed');
    await refused(rpc('join_team_by_code', 'third', { p_code: 'ZZZZZZ' }), 'not_found');
    assert.equal((await join('third', 'final')).status, 200);
    await refused(join('fourth', 'final'), 'team_full');
    await refused(join('othermate', 'final'), 'team_full');
    assert.equal(teamOf('othermate'), 'judged', 'a refused move keeps the old team');
  });

  it('moves people from other teams and hands those teams over', async () => {
    assert.equal((await join('other', 'final')).status, 200);
    assert.equal(teamOf('other'), 'final');
    assert.equal(role('other'), 'participant');
    assert.equal(psql(`select captain_id from teams where id = '${teams.judged}'`), users.othermate.id);
    assert.equal(role('othermate'), 'captain');
    // The last one of a judged team cannot leave it without a captain.
    await refused(join('othermate', 'final2'), 'captain_alone');
    assert.equal(teamOf('othermate'), 'judged');
    assert.equal((await join('solo', 'final2')).status, 200);
    assert.equal(teamOf('solo'), 'final2');
    assert.equal(psql(`select count(*) from teams where id = '${teams.draft}'`), '0', 'an empty draft of one person is gone');
    await refused(join('mate', 'final2'), 'already_in_team');
  });

  it('lets members leave and be removed; those selected with the team keep the certificate', async () => {
    assert.equal((await rpc('leave_team', 'mate')).status, 200);
    assert.equal(await certificate('mate'), 'finalist');
    await join('free', 'final');
    assert.equal((await rpc('remove_team_member', 'cap', { p_profile_id: users.free.id })).status, 200);
    assert.equal(await certificate('free'), null, 'joining and leaving gives nothing');
    await join('othermate', 'final');
    await rpc('leave_team', 'othermate');
    assert.equal(await certificate('othermate'), 'participant');
    await refused(rpc('leave_team', 'cap'), 'not_eligible');
    await refused(rpc('leave_team', 'other'), 'registration_closed');
    await refused(rpc('remove_team_member', 'other', { p_profile_id: users.cap.id }), 'registration_closed');
  });

  it('hands over the captaincy', async () => {
    await refused(rpc('transfer_captain', 'mate', { p_profile_id: users.mate.id }), 'not_captain');
    await refused(rpc('transfer_captain', 'cap', { p_profile_id: users.free.id }), 'not_found');
    await refused(rpc('transfer_captain', 'other', { p_profile_id: users.othermate.id }), 'registration_closed');
    assert.equal((await rpc('transfer_captain', 'cap', { p_profile_id: users.mate.id })).status, 200);
    assert.deepEqual([role('cap'), role('mate')], ['participant', 'captain']);
    assert.equal((await rpc('leave_team', 'cap')).status, 200);
    assert.equal(await certificate('cap'), 'finalist');
    assert.equal((await rpc('my_final', 'mate')).status, 200);
  });

  it('closes with the deadline of the team', async () => {
    psql(`update public.final_teams set presentation_until = now() where team_id = '${teams.final}'`);
    await refused(join('free', 'final'), 'registration_closed');
    await refused(rpc('leave_team', 'mate'), 'registration_closed');
    await refused(rpc('transfer_captain', 'cap', { p_profile_id: users.mate.id }), 'registration_closed');
    assert.ok((await rpc('final_rosters_until', 'free')).data);
    assert.equal((await request('/rest/v1/rpc/final_invite_open', { body: { p_code: codes.final } })).data, false);
  });

  it('registers a new person only with the code of a finalist team', async () => {
    const metadata = (code) => toSignUpMetadata({
      fullName: 'New Speaker', birthDate: '2010-06-01', phone: '+77001234567', school: 'Test School', grade: 10, participation: 'member', role: 'pm',
    }, 'ru', code);
    const signUp = (name, code) => request('/auth/v1/signup', { body: { email: email(name), password, data: metadata(code) } });
    assert.ok((await signUp('new1', '')).status >= 400);
    assert.ok((await signUp('new1', codes.judged)).status >= 400);
    assert.equal((await request('/rest/v1/rpc/final_invite_open', { body: { p_code: codes.final.toLowerCase() } })).data, true);
    assert.equal((await request('/rest/v1/rpc/final_invite_open', { body: { p_code: codes.judged } })).data, false);
    assert.equal((await signUp('new1', codes.final)).status, 200);
    assert.equal(psql(`select p.full_name from profiles p join auth.users u on u.id = p.id where u.email = '${email('new1')}'`), 'New Speaker');
  });

  it('shows organizers who is new and keeps the service functions closed', async () => {
    await join('free', 'final');
    const row = (await rpc('admin_finals', 'admin')).data.find((r) => r.team_id === teams.final);
    assert.deepEqual(row.members.map((m) => [m.name, Boolean(m.joined)]), [['Roster cap', false], ['Roster mate', false], ['Roster free', true]]);
    for (const [name, body] of [['leave_for_final', { p_profile_id: users.mate.id }], ['final_roster_open', { p_team_id: teams.final }]]) {
      assert.ok((await rpc(name, 'free', body)).status >= 400, name);
    }
    assert.ok((await request('/rest/v1/kept_certificates', { token: users.free.token })).status >= 400);
  });
});
