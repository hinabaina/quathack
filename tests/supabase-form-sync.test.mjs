import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';
import { parseEnv } from 'node:util';

const api = 'http://127.0.0.1:54321';
let key, skip;
try {
  const config = parseEnv(await readFile(new URL('../.work/local-supabase.env', import.meta.url), 'utf8'));
  assert.equal(config.VITE_SUPABASE_URL, api);
  key = config.VITE_SUPABASE_ANON_KEY;
  const health = await fetch(api + '/auth/v1/health', {
    headers: { apikey: key }, redirect: 'error', signal: AbortSignal.timeout(3000),
  });
  if (!health.ok) skip = 'Local Supabase is unhealthy';
} catch (error) {
  if (error.code !== 'ENOENT' && !(error instanceof TypeError) && error.name !== 'TimeoutError') throw error;
  skip = 'Local Supabase is unavailable';
}

const run = randomUUID();
const email = (name) => name + '-' + run + '@example.kz';
const token = randomBytes(32).toString('hex');
const hash = (value) => createHash('sha256').update(value).digest('hex');
const short = run.slice(0, 8);
const fields = 'team_name team_code team_source team_status fee_required payment_status member_kind full_name email phone telegram school study city registered_on_site created_at'.split(' ').sort();
const application = (name) => ({
  email: email(name), full_name: 'Капитан Тест', team_name: 'Тест ' + name,
  submitted_at: '2026-12-01T04:20:00Z', phone: '+7 (700) 000-00-11',
  members: [{ position: 2, full_name: 'Второй Участник' }], final_attendance: 'Вся команда',
});

function sql(input) {
  return execFileSync('docker', ['exec', '-i', 'supabase_db_qt-supa', 'psql', '-U', 'postgres',
    '-XqtA', '-v', 'ON_ERROR_STOP=1'], { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}
async function request(path, body) {
  const response = await fetch(api + path, {
    method: body === undefined ? 'GET' : 'POST', headers: { apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(10000),
  });
  return { status: response.status, data: await response.json() };
}
const rpc = (name, args) => request('/rest/v1/rpc/' + name, args);
const submit = (app, secret = token) => rpc('form_sync_application', { p_application: app, p_token: secret });
async function result(promise) {
  const { status, data } = await promise;
  assert.equal(status, 200, data?.message);
  return data;
}
function siteUser(name, team = false) {
  const id = randomUUID();
  sql(`insert into auth.users (id,email,raw_user_meta_data) values ('${id}','${email(name)}','{}');
    insert into public.profiles (id,full_name,school_or_university,role,participation,consent_at,phone,birth_date,grade)
    values ('${id}','Сайт Тест','Школа','participant','solo',now(),'+77000000011','2010-01-01',9);`);
  if (team) sql(`insert into public.teams (name,captain_id) values ('Сайт','${id}')`);
  return id;
}

describe('Local Supabase Google Forms sync', { skip, concurrency: false }, () => {
  let installed = false;
  before(() => {
    // An existing organizer configuration must survive a test run.
    sql(`insert into public.integration_secrets(name,token_hash) values ('google_forms','${hash(token)}')`);
    installed = true;
  });
  after(() => {
    if (!installed) return;
    sql(`begin;
      delete from public.teams where captain_id in (select id from auth.users where email like '%-${run}@example.kz');
      delete from auth.users where email like '%-${run}@example.kz';
      delete from public.integration_secrets where name='google_forms' and token_hash in ('${hash(token)}','${hash(short)}');
      commit;`);
  });

  it('requires a matching token of at least 32 characters before validating data or exporting', async () => {
    for (const secret of [null, '', short, randomUUID()]) {
      for (const reply of [await submit({}, secret), await rpc('form_sync_export', { p_token: secret })]) {
        assert.ok(reply.status >= 400);
        assert.equal(reply.data.message, 'forbidden');
      }
    }
    sql(`update public.integration_secrets set token_hash='${hash(short)}' where token_hash='${hash(token)}'`);
    try {
      assert.equal((await submit({}, short)).data.message, 'forbidden');
    } finally {
      sql(`update public.integration_secrets set token_hash='${hash(token)}' where token_hash='${hash(short)}'`);
    }
  });

  it('rejects oversized applications and invalid rosters before creating an account', async () => {
    const app = application('invalid');
    for (const [extra, message] of [
      [{ city: 'я'.repeat(10500) }, 'invalid_application'], [{ members: {} }, 'invalid_members'],
      [{ members: Array(4).fill(app.members[0]) }, 'invalid_members'],
      [{ members: Array(2).fill(app.members[0]) }, 'invalid_members'],
      [{ submitted_at: 'bad date' }, 'invalid_submitted_at'], [{ submitted_at: '-infinity' }, 'invalid_submitted_at'],
    ]) assert.equal((await submit({ ...app, ...extra })).data.message, message);
    assert.equal(sql(`select count(*) from auth.users where email='${app.email}'`), '0');
  });

  it('ignores one-character placeholders in optional member fields instead of rejecting the application', async () => {
    const app = application('blank');
    const roster = () => sql(`select string_agg(e.position || ':' || e.full_name, ',' order by e.position)
      from team_expected_members e join teams t on t.id = e.team_id where t.name = '${app.team_name}'`);
    const created = await result(submit({ ...app, members: [
      app.members[0], { position: 3, full_name: 'Третий Участник' }, { position: 4, full_name: '.' },
    ] }));
    assert.equal(created.status, 'created');
    assert.equal(roster(), '2:Второй Участник,3:Третий Участник');
    const onlyBlank = application('blank-only');
    assert.equal((await result(submit({ ...onlyBlank, members: [{ position: 4, full_name: '-' }] }))).status, 'created');
    assert.equal(sql(`select count(*) from team_expected_members e join teams t on t.id = e.team_id
      where t.name = '${onlyBlank.team_name}'`), '0');
  });

  it('creates one account and team on concurrent submission, preserves login, roster IDs and fee date', async () => {
    const app = application('race');
    const replies = await Promise.all([result(submit(app)), result(submit({ ...app, email: app.email.toUpperCase() }))]);
    const created = replies.find((row) => row.status === 'created');
    const repeat = replies.find((row) => ['existing', 'updated'].includes(row.status));
    assert.ok(created && repeat);
    assert.equal(repeat.team_code, created.team_code);
    assert.ok(!Object.hasOwn(repeat, 'password'));
    const state = () => sql(`select concat_ws('|', u.id, t.id, e.id, t.created_at='${app.submitted_at}',
      public.team_fee_required(t.id), p.phone) from auth.users u join public.profiles p on p.id=u.id
      join public.teams t on t.captain_id=u.id join public.team_expected_members e on e.team_id=t.id
      where u.email='${app.email}'`);
    const first = state();
    assert.equal(first.split('\n').length, 1);
    assert.match(first, /\|t\|f\|\+77000000011$/);
    await result(submit(app));
    assert.equal(state(), first);
    const login = await result(request('/auth/v1/token?grant_type=password', { email: app.email, password: created.password }));
    assert.ok(login.access_token);
    assert.equal(login.user.email, app.email);
  });

  it('applies roster edits, ignores a delayed older form and keeps the original fee date', async () => {
    const app = application('edit');
    const created = await result(submit(app));
    sql(`update public.teams set admin_notice = 'Rename' where join_code = '${created.team_code}'`);
    const edited = await result(submit({ ...app, team_name: 'Новое имя', final_attendance: 'Часть',
      members: [{ position: 3, full_name: 'Замена Тест' }], submitted_at: '2026-12-02T01:00:00Z' }));
    assert.equal(edited.status, 'updated');
    assert.equal(edited.team_code, created.team_code);
    assert.equal(sql(`select admin_notice from public.teams where join_code = '${created.team_code}'`), 'Rename');
    assert.ok(!Object.hasOwn(edited, 'password'));
    await result(submit(app));
    assert.equal(sql(`select concat_ws('|',t.name,t.final_attendance,e.position,e.full_name,t.created_at='${app.submitted_at}')
      from public.teams t join public.team_expected_members e on e.team_id=t.id where t.join_code='${created.team_code}'`),
    `${app.team_name}|part|3|Замена Тест|t`);
  });

  it('keeps the captain’s rename when a newer form sends the original name and a new roster', async () => {
    const app = application('rename');
    const created = await result(submit(app));
    const captain = sql(`select captain_id from public.teams where join_code = '${created.team_code}'`);
    assert.equal(sql(`begin;
      set local role authenticated;
      set local "request.jwt.claim.sub" = '${captain}';
      set local "request.jwt.claims" = '{"sub":"${captain}","role":"authenticated"}';
      update public.teams set name = 'Новое название' where captain_id = '${captain}' returning name;
      commit;`), 'Новое название');

    const edited = await result(submit({ ...app, submitted_at: '2026-12-02T01:00:00Z',
      members: [{ position: 3, full_name: 'Новый Участник' }], final_attendance: 'Часть' }));
    assert.equal(edited.status, 'updated');
    assert.equal(sql(`select t.name, t.final_attendance, e.position, e.full_name
      from public.teams t join public.team_expected_members e on e.team_id = t.id
      where t.join_code = '${created.team_code}'`), 'Новое название|part|3|Новый Участник');
  });

  it('preserves a site team and creates a form team for a site user without one', async () => {
    const owner = siteUser('site-team', true);
    const kept = await result(submit(application('site-team')));
    assert.deepEqual(kept, { status: 'in_site_team', email: email('site-team'), team_code: null });
    assert.equal(sql(`select name from public.teams where captain_id='${owner}'`), 'Сайт');
    const solo = siteUser('solo');
    const attached = await result(submit({ ...application('solo'), submitted_at: '2100-01-01T00:00:00Z' }));
    assert.equal(attached.status, 'existing');
    assert.ok(!Object.hasOwn(attached, 'password'));
    assert.equal(sql(`select concat_ws('|',source,created_at between now()-interval '1 minute' and now())
      from public.teams where captain_id='${solo}'`), 'google_form|t');
  });

  it('exports only organizer fields for captain, member, expected member and solo participant', async () => {
    const app = application('export');
    const team = await result(submit(app));
    const member = siteUser('member');
    siteUser('no-team');
    sql(`insert into public.team_members(team_id,profile_id,role_in_team) select id,'${member}','ml' from public.teams where join_code='${team.team_code}'`);
    const rows = await result(rpc('form_sync_export', { p_token: token }));
    const ours = rows.filter((r) => r.team_code === team.team_code || r.email === email('no-team'));
    assert.deepEqual(ours.map((r) => r.member_kind).sort(), ['captain', 'expected', 'member', 'no_team']);
    for (const row of ours) assert.deepEqual(Object.keys(row).sort(), fields);
    assert.equal(ours.find((r) => r.member_kind === 'captain').study, null);
    assert.equal(ours.find((r) => r.member_kind === 'member').study, '9 класс');
    const expected = ours.find((r) => r.member_kind === 'expected');
    assert.equal(expected.email, null);
    assert.equal(expected.registered_on_site, false);
    assert.equal(ours.find((r) => r.member_kind === 'no_team').team_code, null);
  });

  it('denies anon reads of token hashes and execution of internal functions', async () => {
    for (const reply of [
      await request('/rest/v1/integration_secrets?select=token_hash'), await rpc('form_sync_require', { p_token: token }),
      await rpc('generate_password', {}),
    ]) {
      assert.ok([401, 403, 404].includes(reply.status));
      assert.ok(['42501', 'PGRST202', 'PGRST205'].includes(reply.data.code));
    }
  });
});
