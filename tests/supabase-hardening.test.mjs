import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, describe, it, before } from 'node:test';
import { parseEnv } from 'node:util';

// Integration tests for supabase/migrations/20261219_hardening.sql on the local Supabase stack.
// Every write happens inside a rolled-back transaction or is removed in after().

async function localSkip() {
  try {
    const config = parseEnv(await readFile(new URL('../.work/local-supabase.env', import.meta.url), 'utf8'));
    const health = await fetch(config.VITE_SUPABASE_URL + '/auth/v1/health', {
      headers: { apikey: config.VITE_SUPABASE_ANON_KEY }, signal: AbortSignal.timeout(3000),
    });
    return health.ok ? undefined : 'Local Supabase is not healthy';
  } catch {
    return 'Local Supabase is unreachable or not configured';
  }
}

const skip = await localSkip();

function psql(query) {
  return execFileSync('docker', [
    'exec', '-i', 'supabase_db_qt-supa', 'psql', '-U', 'postgres', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-tAc', query,
  ], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}
// Last non-empty output line of a rolled-back transaction.
const inRollback = (statements) => psql(`begin; ${statements}; rollback;`).split('\n').filter(Boolean).pop();
// The standalone Postgres image reads claim.sub, the local Supabase stack also accepts claims.
const asUser = (id) => `set local role authenticated;
  select set_config('request.jwt.claim.sub', '${id}', true),
         set_config('request.jwt.claims', '{"sub":"${id}","role":"authenticated"}', true)`;

const ids = [];
function participant(name = 'Тест Участник') {
  const id = randomUUID();
  ids.push(id);
  psql(`insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
        values ('${id}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
                'qt-hard-${id}@example.kz', '{}', now(), now());
        insert into public.profiles (id, full_name, school_or_university, role, participation, consent_at, phone, birth_date, grade)
        values ('${id}', '${name}', 'Школа', 'participant', 'solo', '2026-12-14 10:00+05', '+77001234567', '2010-01-01', 9)`);
  return id;
}
const team = (captain, extra = '') => psql(`insert into public.teams (name, captain_id${extra ? ', ' + extra.split('|')[0] : ''})
  values ('Hard ${captain.slice(0, 6)}', '${captain}'${extra ? ', ' + extra.split('|')[1] : ''}) returning id`).split('\n')[0];

describe('Supabase hardening', { skip, concurrency: false }, () => {
  // These tests create teams as participants; keep the free period open while they run
  // (after fee_free_until a team is created only with a receipt, see supabase-receipt-first.test.mjs).
  let feeFreeUntil;
  let teamWindow; // new teams are closed on 26.12.2026, so the tests open their own window
  before(() => {
    feeFreeUntil = psql("select fee_free_until from public.registration_settings where id");
    teamWindow = JSON.parse(psql("select json_build_object('closes_at', closes_at, 'teams_close_at', teams_close_at) from public.registration_settings where id"));
    psql("update public.registration_settings set closes_at = now() + interval '1 day', teams_close_at = now() + interval '1 day' where id");
    psql("update public.registration_settings set fee_free_until = now() + interval '1 day' where id");
  });
  after(() => {
    if (feeFreeUntil) psql(`update public.registration_settings set fee_free_until = '${feeFreeUntil}' where id`);
    if (teamWindow) psql(`update public.registration_settings set closes_at = '${teamWindow.closes_at}', teams_close_at = '${teamWindow.teams_close_at}' where id`);
  });
  after(() => {
    if (!ids.length) return;
    const list = ids.map((i) => `'${i}'`).join(',');
    psql(`delete from public.judge_scores where judge_id in (${list}); delete from public.teams where captain_id in (${list}); delete from auth.users where id in (${list})`);
  });

  it('a user cannot backdate a team or set its source', () => {
    const cap = participant();
    const row = inRollback(`${asUser(cap)}; insert into public.teams (name, captain_id, created_at, source, final_attendance)
      values ('Backdated', '${cap}', '2026-12-01 00:00+05', 'google_form', 'all')
      returning (created_at > now() - interval '1 minute')::text || '|' || source || '|' || coalesce(final_attendance, '-')`);
    assert.equal(row, 'true|site|-');
  });

  it('a user cannot change created_at, source or final_attendance of a team later', () => {
    const cap = participant();
    const teamId = team(cap);
    const row = inRollback(`${asUser(cap)}; update public.teams set created_at = '2026-12-01', source = 'google_form', final_attendance = 'all'
      where id = '${teamId}' returning created_at::date::text || '|' || source || '|' || coalesce(final_attendance, '-')`);
    assert.notEqual(row.split('|')[0], '2026-12-01');
    assert.equal(row.split('|').slice(1).join('|'), 'site|-');
  });

  it('a legacy college participant can edit their city but cannot change course', () => {
    const id = participant();
    // Recreate a pre-migration row inside this transaction only. Restore the guard before the user edit.
    const legacy = `alter table public.profiles disable trigger trg_profiles_rules;
      update public.profiles set education_level = 'college', grade = null, course = 2 where id = '${id}';
      alter table public.profiles enable trigger trg_profiles_rules;
      ${asUser(id)}`;
    assert.equal(inRollback(`${legacy}; update public.profiles set city = 'Ақтөбе' where id = '${id}'
      returning city, education_level, course`), 'Ақтөбе|college|2');
    assert.throws(() => inRollback(`${legacy}; update public.profiles set course = 3 where id = '${id}'`),
      /education_not_allowed/);
  });

  it('only join_code is excluded from authenticated team reads', () => {
    assert.equal(psql(`select attname from pg_attribute where attrelid = 'public.teams'::regclass
      and attnum > 0 and not attisdropped
      and not has_column_privilege('authenticated', attrelid, attname, 'SELECT')`), 'join_code');
  });

  it('a captain cannot supply an admin notice on insert or add one later', () => {
    const cap = participant();
    assert.equal(inRollback(`${asUser(cap)}; insert into public.teams (name, captain_id, admin_notice)
      values ('New Team', '${cap}', 'fake') returning admin_notice is null`), 't');
    const id = team(cap);
    assert.equal(inRollback(`${asUser(cap)}; update public.teams set admin_notice = 'fake'
      where id = '${id}' returning admin_notice is null`), 't');
  });

  it('an admin can set a 500-character notice and only an actual captain rename clears it', () => {
    const admin = participant();
    psql(`update public.profiles set role = 'admin' where id = '${admin}'`);
    const cap = participant();
    const id = team(cap);
    const notice = (length) => `${asUser(admin)}; update public.teams set admin_notice = repeat('я', ${length})
      where id = '${id}' returning char_length(admin_notice)`;
    assert.throws(() => inRollback(notice(501)), /teams_admin_notice_check/);
    assert.equal(psql(`begin; ${notice(500)}; commit`).split('\n').pop(), '500');
    const edit = (fields) => inRollback(`${asUser(cap)}; update public.teams set ${fields}
      where id = '${id}' returning name, coalesce(char_length(admin_notice)::text, 'null')`);
    const original = `Hard ${cap.slice(0, 6)}|500`;
    assert.equal(edit("admin_notice = 'fake'"), original);
    assert.equal(edit("admin_notice = null, name = ' ' || name || ' '"), original);
    assert.equal(edit("description = 'New description'"), original);
    assert.equal(edit("name = '  New Name  '"), 'New Name|null');
    assert.equal(edit("name = 'New Name', admin_notice = 'fake'"), 'New Name|null');
    assert.equal(edit("name = '  ' || repeat('a', 80) || '  '"), 'a'.repeat(80) + '|null');
    assert.throws(() => edit("name = ' A '"), /teams_name_check/);
    assert.throws(() => edit("name = repeat('a', 81)"), /teams_name_check/);
  });

  it('a captain cannot rename a team outside the registration window', () => {
    const cap = participant();
    const id = team(cap);
    const closed = `update public.registration_settings set opens_at = now() - interval '2 days',
      closes_at = now() - interval '1 day' where id; ${asUser(cap)}`;
    assert.throws(() => inRollback(`${closed}; update public.teams set name = 'Too late' where id = '${id}'`),
      /registration_closed/);
    assert.equal(inRollback(`${closed}; update public.teams set description = 'Still editable'
      where id = '${id}' returning description`), 'Still editable');
  });

  it('consent_at cannot be rewritten by its owner', () => {
    const id = participant();
    const row = inRollback(`${asUser(id)}; update public.profiles set consent_at = '2030-01-01', city = 'Ақтөбе' where id = '${id}'
      returning consent_at::date::text || '|' || city`);
    assert.equal(row, '2026-12-14|Ақтөбе');
  });

  it('a rejected team keeps its scores but gets no place', () => {
    const judge = participant('Судья Тест');
    psql(`update public.profiles set role = 'admin' where id = '${judge}'`);
    const capA = participant(); const capB = participant();
    const a = team(capA, `case_id, status|'case1', 'submitted'`);
    const b = team(capB, `case_id, status|'case1', 'submitted'`);
    psql(`insert into public.judge_scores (round, team_id, judge_id, score_functionality, score_value, score_presentation, score_innovation, score_uiux, scores)
          select 'online', x.team::uuid, '${judge}', x.f, x.v, x.p, x.i, x.u,
                 jsonb_build_object('functionality', x.f, 'value', x.v, 'presentation', x.p, 'innovation', x.i, 'uiux', x.u)
          from (values ('${a}', 30, 25, 20, 15, 10), ('${b}', 20, 20, 15, 10, 10)) as x(team, f, v, p, i, u)`);
    const place = (teamId) => psql(`select coalesce(place_in_case::text, '-') from public.judging_results('online') where team_id = '${teamId}'`);
    assert.equal(place(a), '1');
    assert.equal(place(b), '2');
    psql(`update public.teams set status = 'rejected' where id = '${a}'`);
    assert.equal(place(a), '-');
    assert.equal(place(b), '1');
  });

  it('changing a project link resets the link verification', () => {
    const cap = participant(); const mate = participant();
    const teamId = team(cap);
    // Submissions need a chosen case (20261224_submission_requires_case.sql).
    psql(`update public.teams set case_id = 'case1' where id = '${teamId}';
          insert into public.team_members (team_id, profile_id, role_in_team) values ('${teamId}', '${mate}', 'ml');
          insert into public.submissions (team_id, repo_url, video_url, pdf_url, description, self_made_confirmed, links_verified, verified_at)
          values ('${teamId}', 'https://github.com/a/b', 'https://youtu.be/x', 'https://example.org/p.pdf', 'demo', true, true, now())`);
    const after = (set) => inRollback(`${asUser(cap)}; update public.submissions set ${set} where team_id = '${teamId}' returning links_verified::text`);
    assert.equal(after(`description = 'new text'`), 'true');
    assert.equal(after(`repo_url = 'https://github.com/a/c'`), 'false');
  });

  it('a closed profile is visible to the other side only while the request is pending', () => {
    const cap = participant(); const person = participant();
    const teamId = team(cap);
    psql(`update public.profiles set is_public = false where id = '${person}';
          insert into public.team_join_requests (team_id, profile_id, kind, status) values ('${teamId}', '${person}', 'request', 'pending')`);
    const sees = () => inRollback(`${asUser(cap)}; select public.can_view_profile('${person}')::text`);
    assert.equal(sees(), 'true');
    psql(`update public.team_join_requests set status = 'declined' where team_id = '${teamId}' and profile_id = '${person}'`);
    assert.equal(sees(), 'false');
  });

  it('API roles have no TRUNCATE, no direct member DELETE, and anon cannot check fees', () => {
    assert.equal(psql(`select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p')
        and (has_table_privilege('anon', c.oid, 'TRUNCATE') or has_table_privilege('authenticated', c.oid, 'TRUNCATE'))`), '0');
    assert.equal(psql(`select has_table_privilege('authenticated', 'public.team_members', 'DELETE')::text`), 'false');
    assert.equal(psql(`select has_function_privilege('anon', 'public.team_fee_required(uuid)', 'EXECUTE')::text`), 'false');
  });

  it('admins add expected members; captains cannot', () => {
    const admin = participant('Админ Тест');
    psql(`update public.profiles set role = 'admin' where id = '${admin}'`);
    const cap = participant();
    const teamId = team(cap);
    const insert = (uid) => inRollback(`${asUser(uid)}; insert into public.team_expected_members (team_id, position, full_name) values ('${teamId}', 2, 'Ожидаемый') returning 'ok'`);
    assert.equal(insert(admin), 'ok');
    assert.throws(() => insert(cap), /row-level security/);
  });
});
