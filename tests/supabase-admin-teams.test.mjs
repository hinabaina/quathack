import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';
import { parseEnv } from 'node:util';

// Tests for supabase/migrations/20261231_admin_team_tools.sql on the local Supabase stack.

const api = 'http://127.0.0.1:54321';
let key, skip;
try {
  const config = parseEnv(await readFile(new URL('../.work/local-supabase.env', import.meta.url), 'utf8'));
  assert.equal(config.VITE_SUPABASE_URL, api);
  key = config.VITE_SUPABASE_ANON_KEY;
  const health = await fetch(api + '/auth/v1/health', { headers: { apikey: key }, signal: AbortSignal.timeout(3000) });
  if (!health.ok) skip = 'Local Supabase is unhealthy';
} catch (error) {
  if (error.code !== 'ENOENT' && !(error instanceof TypeError) && error.name !== 'TimeoutError') throw error;
  skip = 'Local Supabase is unavailable';
}

function sql(input) {
  return execFileSync('docker', ['exec', '-i', 'supabase_db_qt-supa', 'psql', '-U', 'postgres', '-XqtA',
    '-v', 'ON_ERROR_STOP=1'], { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}
const last = (text) => text.split('\n').filter(Boolean).pop() ?? '';
const as = (id) => `set local role authenticated;
  select set_config('request.jwt.claim.sub', '${id}', true),
         set_config('request.jwt.claims', '{"sub":"${id}","role":"authenticated"}', true);`;
// Runs one statement as a user and commits it; returns the last output line or the error message.
function call(user, statement) {
  try {
    return last(sql(`begin; ${as(user)} ${statement}; commit;`));
  } catch (error) {
    return 'ERROR ' + (String(error.stderr).match(/ERROR:\s+(\S+)/)?.[1] ?? error.message);
  }
}

const run = randomUUID().slice(0, 8);
const email = (name) => `${name}-${run}@example.kz`;
const token = randomBytes(32).toString('hex');
const hash = (value) => createHash('sha256').update(value).digest('hex');
const base = randomInt(100000000, 800000000);
const ids = {};
function user(name, role = 'participant') {
  const id = randomUUID();
  ids[name] = id;
  sql(`insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
       values ('${id}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', '${email(name)}', '{}', now(), now());
       insert into public.profiles (id, full_name, school_or_university, role, participation, consent_at, phone, birth_date, grade, telegram)
       values ('${id}', 'Admin Teams ${name}', 'Школа', '${role}', 'solo', now(), '+7700${randomInt(1000000, 9999999)}', '2010-01-01', 9, 'h${name}${run}');`);
  return id;
}
function team(name, captain) {
  return last(sql(`insert into public.teams (name, captain_id) values ('${name} ${run}', '${captain}') returning id;`));
}
const join = (teamId, profile) => sql(`insert into public.team_members (team_id, profile_id, role_in_team) values ('${teamId}', '${profile}', 'ml');`);
const link = (profile, offset, method = 'phone') =>
  sql(`insert into public.telegram_links (profile_id, telegram_id, method) values ('${profile}', ${base + offset}, '${method}');`);
async function submit(application) {
  const res = await fetch(api + '/rest/v1/rpc/form_sync_application', {
    method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_token: token, p_application: application }), signal: AbortSignal.timeout(10000),
  });
  const data = await res.json();
  assert.equal(res.status, 200, data?.message);
  return data;
}
const formApp = (name, submittedAt, teamName = 'Форма ' + run) => ({
  email: email(name), full_name: 'Капитан Форма', team_name: teamName, submitted_at: submittedAt,
  phone: '+7 (700) 000-00-11', members: [{ position: 2, full_name: 'Второй Участник' }],
});
const teamOf = (profile) => sql(`select t.name from public.team_members m join public.teams t on t.id = m.team_id where m.profile_id = '${profile}'`);

describe('Admin team tools', { skip, concurrency: false }, () => {
  before(() => {
    for (const file of ['20261230_telegram_everyone.sql', '20261231_admin_team_tools.sql', '20270101_form_sync_blank_members.sql']) {
      // Idempotent; telegram.test.mjs re-applies older Telegram migrations, so restore the latest ones.
      sql(execFileSync('cat', [new URL('../supabase/migrations/' + file, import.meta.url).pathname], { encoding: 'utf8' }));
    }
    sql(`insert into public.integration_secrets(name, token_hash) values ('google_forms', '${hash(token)}')`);
    user('admin', 'admin');
    user('outsider');
  });
  after(() => {
    sql(`begin;
      delete from public.telegram_announcements where author = '${ids.admin}';
      delete from public.admin_team_deletions where deleted_by = '${ids.admin}';
      delete from public.teams where captain_id in (select id from auth.users where email like '%-${run}@example.kz');
      delete from auth.users where email like '%-${run}@example.kz';
      delete from public.integration_secrets where name = 'google_forms' and token_hash = '${hash(token)}';
      commit;`);
  });

  it('refuses every new function to a participant', () => {
    const id = randomUUID();
    for (const statement of [
      'select public.admin_team_roster()',
      `select public.admin_rename_team('${id}', 'Name')`,
      `select public.admin_remove_member('${id}', '${id}')`,
      `select public.admin_delete_team('${id}', 'Name')`,
      `select public.admin_create_announcement('Hi', 'team', '${id}')`,
    ]) assert.equal(call(ids.outsider, statement), 'ERROR forbidden', statement);
    assert.equal(sql(`select count(*) from pg_proc where proname = 'admin_create_announcement'`), '1');
    assert.equal(sql(`select has_function_privilege('anon', 'public.admin_team_roster()', 'execute')`), 'f');
  });

  it('shows rosters with contacts, Telegram links and form members not yet registered', () => {
    const cap = user('rcap');
    const mem = user('rmem');
    const t = team('Roster', cap);
    join(t, mem);
    link(cap, 1, 'code');
    sql(`insert into public.team_expected_members (team_id, position, full_name, telegram) values
      ('${t}', 2, 'Admin Teams rmem', 'other${run}'), ('${t}', 3, 'Ещё Не Пришёл', 'late${run}');`);
    const roster = JSON.parse(call(ids.admin, 'select public.admin_team_roster()')).find((r) => r.team_id === t);
    assert.deepEqual(roster.members.map((m) => [m.full_name, m.captain, m.email, m.telegram_link]), [
      ['Admin Teams rcap', true, email('rcap'), 'code'],
      ['Admin Teams rmem', false, email('rmem'), null],
    ]);
    assert.ok(roster.members.every((m) => m.phone?.startsWith('+7700')));
    // The joined member matches the form entry by name, so only the absent one is listed.
    assert.deepEqual(roster.expected, [{ full_name: 'Ещё Не Пришёл', telegram: 'late' + run }]);
  });

  it('renames with the captain name rules, clears the notice and survives a later form sync', async () => {
    const created = await submit(formApp('fcap', '2026-12-10T05:00:00Z'));
    assert.equal(created.status, 'created');
    const fcap = sql(`select id from auth.users where email = '${email('fcap')}'`);
    const t = sql(`select team_id from public.team_members where profile_id = '${fcap}'`);
    sql(`update public.teams set admin_notice = 'Переименуйте команду' where id = '${t}'`);
    assert.equal(call(ids.admin, `select public.admin_rename_team('${t}', ' x ')`), 'ERROR invalid_name');
    assert.equal(call(ids.admin, `select public.admin_rename_team('${t}', '${'я'.repeat(81)}')`), 'ERROR invalid_name');
    assert.equal(call(ids.admin, `select public.admin_rename_team('${randomUUID()}', 'Новое')`), 'ERROR not_found');
    assert.match(call(ids.admin, `select public.admin_rename_team('${t}', '  Новое имя ${run}  ')`), /Новое имя/);
    assert.equal(sql(`select name || '|' || coalesce(admin_notice, '') from public.teams where id = '${t}'`), `Новое имя ${run}|`);
    assert.equal((await submit(formApp('fcap', '2026-12-11T05:00:00Z', 'Старое имя'))).status, 'updated');
    assert.equal(teamOf(fcap), `Новое имя ${run}`);
  });

  it('removes a member but never the captain', () => {
    const cap = user('mcap');
    const mem = user('mmem');
    const t = team('Remove', cap);
    join(t, mem);
    assert.equal(call(ids.admin, `select public.admin_remove_member('${t}', '${cap}')`), 'ERROR is_captain');
    assert.match(call(ids.admin, `select public.admin_remove_member('${t}', '${mem}')`), new RegExp(mem));
    assert.equal(teamOf(mem), '');
    assert.equal(sql(`select count(*) from auth.users where id = '${mem}'`), '1');
    assert.equal(call(ids.admin, `select public.admin_remove_member('${t}', '${mem}')`), 'ERROR not_found');
  });

  it('deletes only on the exact name, never with a payment or a submission', () => {
    const cap = user('pcap');
    const t = team('Paid', cap);
    const name = `Paid ${run}`;
    assert.equal(call(ids.admin, `select public.admin_delete_team('${t}', 'paid ${run}')`), 'ERROR name_mismatch');
    assert.equal(call(ids.admin, `select public.admin_delete_team('${t}', null)`), 'ERROR name_mismatch');
    sql(`insert into public.payments (team_id, status, kaspi_transaction_id) values ('${t}', 'pending', 'qa-${run}')`);
    assert.equal(call(ids.admin, `select public.admin_delete_team('${t}', '${name}')`), 'ERROR has_payment');
    sql(`delete from public.payments where team_id = '${t}';
      update public.teams set case_id = 'case1' where id = '${t}';
      alter table public.submissions disable trigger user;
      insert into public.submissions (team_id, repo_url, video_url, pdf_url, description, self_made_confirmed)
        values ('${t}', 'https://github.com/a/b', 'https://youtu.be/x', 'https://example.kz/a.pdf', 'QA', true);
      alter table public.submissions enable trigger user;`);
    assert.equal(call(ids.admin, `select public.admin_delete_team('${t}', '${name}')`), 'ERROR has_submission');
    assert.equal(sql(`select count(*) from public.teams where id = '${t}'`), '1');
  });

  it('deletes a form team with a snapshot, frees people and is not recreated by an older application', async () => {
    assert.equal((await submit(formApp('dcap', '2026-12-12T05:00:00Z', 'Удаляемая'))).status, 'created');
    const dcap = sql(`select id from auth.users where email = '${email('dcap')}'`);
    const mem = user('dmem');
    const t = sql(`select team_id from public.team_members where profile_id = '${dcap}'`);
    join(t, mem);
    assert.match(call(ids.admin, `select public.admin_delete_team('${t}', 'Удаляемая')`), /"members": 2/);
    assert.equal(sql(`select count(*) from public.teams where id = '${t}'`), '0');
    assert.equal(sql(`select count(*) from auth.users where id in ('${dcap}', '${mem}')`), '2');
    assert.equal(teamOf(dcap) + teamOf(mem), '');
    assert.equal(sql(`select role from public.profiles where id = '${dcap}'`), 'participant');
    const snap = JSON.parse(sql(`select snapshot from public.admin_team_deletions where team_id = '${t}'`));
    assert.equal(snap.team.name, 'Удаляемая');
    assert.equal(snap.members.length, 2);
    assert.equal(snap.expected.length, 1);
    assert.ok(snap.form_submission.submitted_at.startsWith('2026-12-12'));
    // A full re-sync sends the same application again: the team must not come back.
    assert.equal((await submit(formApp('dcap', '2026-12-12T05:00:00Z', 'Удаляемая'))).status, 'deleted_by_admin');
    assert.equal(teamOf(dcap), '');
    // A new application sent after the deletion is a new request and creates a team.
    const fresh = await submit(formApp('dcap', new Date(Date.now() + 1000).toISOString(), 'Вторая попытка'));
    assert.equal(fresh.status, 'existing');
    assert.equal(teamOf(dcap), 'Вторая попытка');
    // Only admins read the deletion log.
    assert.equal(call(ids.outsider, `select count(*) from public.admin_team_deletions`), '0');
    assert.equal(call(ids.admin, `select count(*) from public.admin_team_deletions where team_id = '${t}'`), '1');
  });

  it('messages one team or its captain through verified links only and reports nobody to reach', () => {
    const cap = user('acap');
    const mem = user('amem');
    const nick = user('anick');
    const other = user('aother');
    const t = team('Notify', cap);
    const t2 = team('Other', other);
    join(t, mem);
    join(t, nick);
    link(cap, 11);
    link(mem, 12, 'code');
    link(nick, 13, 'username');
    link(other, 14);
    const recipients = (aid) => sql(`select string_agg(telegram_id::text, ',' order by telegram_id) from public.telegram_deliveries where announcement_id = '${aid}'`);
    const captainOnly = call(ids.admin, `select public.admin_create_announcement('Капитану', 'team_captain', '${t}')`);
    assert.equal(recipients(captainOnly), String(base + 11));
    const whole = call(ids.admin, `select public.admin_create_announcement('Команде', 'team', '${t}')`);
    assert.equal(recipients(whole), [base + 11, base + 12].join(','));
    assert.equal(sql(`select team_id from public.telegram_announcements where id = '${whole}'`), t);
    // A team whose captain never linked Telegram: an explicit error and no empty announcement.
    const lonely = team('Lonely', user('lcap'));
    const before = sql(`select count(*) from public.telegram_announcements`);
    assert.equal(call(ids.admin, `select public.admin_create_announcement('Нет', 'team_captain', '${lonely}')`), 'ERROR no_recipients');
    assert.equal(sql(`select count(*) from public.telegram_announcements`), before);
    assert.equal(call(ids.admin, `select public.admin_create_announcement('Нет', 'team', '${randomUUID()}')`), 'ERROR not_found');
    assert.equal(call(ids.admin, `select public.admin_create_announcement('Нет', 'all', '${t2}')`), 'ERROR invalid_audience');
    // The old two-argument call still works.
    const all = call(ids.admin, `select public.admin_create_announcement(p_text => 'Всем', p_audience => 'all')`);
    assert.ok(recipients(all).split(',').includes(String(base + 14)));
    const history = JSON.parse(call(ids.admin, 'select public.admin_telegram_overview()')).history;
    assert.equal(history.find((h) => h.id === whole).team_name, `Notify ${run}`);
  });
});
