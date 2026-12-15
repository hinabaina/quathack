import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, describe, it } from 'node:test';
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
const asUser = (id) => `set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${id}","role":"authenticated"}', true)`;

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
    psql(`insert into public.judge_scores (round, team_id, judge_id, score_functionality, score_value, score_presentation, score_innovation, score_uiux)
          values ('online', '${a}', '${judge}', 30, 25, 20, 15, 10), ('online', '${b}', '${judge}', 20, 20, 15, 10, 10)`);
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
    psql(`insert into public.team_members (team_id, profile_id, role_in_team) values ('${teamId}', '${mate}', 'ml');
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
