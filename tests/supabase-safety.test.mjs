import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';
import { parseEnv } from 'node:util';

// Integration tests for supabase/migrations/20270107_safety_net.sql on the local Supabase stack.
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
                'qt-safe-${id}@example.kz', '{}', now(), now());
        insert into public.profiles (id, full_name, school_or_university, role, participation, consent_at, phone, birth_date, grade)
        values ('${id}', '${name}', 'Школа', 'participant', 'solo', '2026-12-14 10:00+05', '+77001234567', '2010-01-01', 9)`);
  return id;
}
const team = (captain, extra = '') => psql(`insert into public.teams (name, captain_id${extra ? ', ' + extra.split('|')[0] : ''})
  values ('Safe ${captain.slice(0, 6)}', '${captain}'${extra ? ', ' + extra.split('|')[1] : ''}) returning id`).split('\n')[0];

const SHA = { a: 'a'.repeat(40), b: 'b'.repeat(40) };

describe('Supabase safety net', { skip, concurrency: false }, () => {
  let cap; let mate; let judge; let admin; let id;
  const deadline = (expr) => `update public.registration_settings set submission_deadline = ${expr} where id`;
  const snapshot = (sha, taken, committed) => `insert into public.repo_snapshots (team_id, repo_url, taken_at, http_status, commit_sha, committed_at)
    values ('${id}', 'https://github.com/team/app', ${taken}, 200, '${sha}', ${committed})`;
  const extras = (user, before) => {
    const row = inRollback(`${before}; ${asUser(user)}; select row_to_json(x) from public.judge_submission_extras('online') x where team_id = '${id}'`);
    return row?.startsWith('{') && row.includes('"team_id"') ? JSON.parse(row) : null;
  };

  before(() => {
    [cap, mate, judge, admin] = ['Капитан', 'Участник', 'Судья', 'Админ'].map((name) => participant(name));
    id = team(cap, "case_id|'case1'");
    psql(`insert into public.team_members (team_id, profile_id, role_in_team) values ('${id}', '${mate}', 'ml');
      update public.profiles set role = 'judge', judge_case_id = 'case1' where id = '${judge}';
      update public.profiles set role = 'admin' where id = '${admin}';
      insert into public.submissions (team_id, repo_url, video_url, pdf_url, description, data_sources, self_made_confirmed)
      values ('${id}', 'https://github.com/team/app', 'https://youtu.be/a', 'https://example.com/a.pdf', 'd', 'Gemini API', true)`);
  });
  after(() => {
    if (!ids.length) return;
    const list = ids.map((i) => `'${i}'`).join(',');
    psql(`delete from public.judge_scores where judge_id in (${list}); delete from public.teams where captain_id in (${list}); delete from auth.users where id in (${list});
      delete from public.change_history where team_id = '${id}'; delete from public.repo_snapshots where team_id = '${id}'`);
  });

  it('keeps every version of a submission with the person who changed it', () => {
    const rows = JSON.parse(inRollback(`${deadline("now() + interval '1 day'")}; ${asUser(cap)};
      update public.submissions set repo_url = 'https://github.com/team/other' where team_id = '${id}';
      reset role; delete from public.teams where id = '${id}';
      select json_agg(json_build_object('t', table_name, 'op', operation, 'actor', actor, 'old', old_row->>'repo_url', 'new', new_row->>'repo_url') order by id)
      from public.change_history where team_id = '${id}' and table_name = 'submissions'`));
    assert.deepEqual(rows.map((r) => [r.op, r.old, r.new]), [
      ['INSERT', null, 'https://github.com/team/app'],
      ['UPDATE', 'https://github.com/team/app', 'https://github.com/team/other'],
      ['DELETE', 'https://github.com/team/other', null],
    ]);
    assert.equal(rows[1].actor, cap);
  });

  it('keeps the previous score when a judge changes it', () => {
    const scores = (n) => `select public.judge_save_scores('online', '${id}', (select jsonb_object_agg(c->>'id', ${n}) from jsonb_array_elements(public.judging_criteria('case1', 'online')) c), null)`;
    const row = JSON.parse(inRollback(`update public.judging_settings set is_open = true where round = 'online';
      grant execute on function public.judging_criteria(text, text) to authenticated; ${asUser(judge)}; ${scores(3)}; ${scores(5)}; reset role;
      select json_build_object('n', count(*), 'was', max(old_row->>'total'), 'now', max(new_row->>'total') filter (where operation = 'UPDATE')) from public.change_history where team_id = '${id}' and table_name = 'judge_scores'`));
    assert.equal(row.n, 2);
    assert.ok(Number(row.was) < Number(row.now));
  });

  it('the journal and the snapshots are closed to everyone', () => {
    for (const table of ['change_history', 'repo_snapshots']) {
      for (const role of ['anon', 'authenticated', 'service_role']) {
        assert.equal(psql(`select has_table_privilege('${role}', 'public.${table}', 'select')`), 'f', `${role} ${table}`);
      }
    }
    for (const fn of ['take_repo_snapshots()', 'collect_repo_snapshots()']) assert.equal(psql(`select has_function_privilege('authenticated', 'public.${fn}', 'execute')`), 'f');
  });

  it('shows the jury the commit of the deadline and a change after it', () => {
    const past = deadline("now() - interval '3 hours'");
    const atDeadline = snapshot(SHA.a, "now() - interval '3 hours 5 minutes'", "now() - interval '5 hours'");
    const same = extras(judge, `${past}; ${atDeadline}`);
    assert.equal(same.frozen_url, `https://github.com/team/app/tree/${SHA.a}`);
    assert.equal(same.changed_after_deadline, false);
    assert.equal(same.data_sources, 'Gemini API');
    const later = extras(judge, `${past}; ${atDeadline}; ${snapshot(SHA.b, "now() - interval '1 hour'", "now() - interval '2 hours'")}`);
    assert.equal(later.frozen_url, `https://github.com/team/app/tree/${SHA.a}`);
    assert.equal(later.changed_after_deadline, true);
    // Pushed between the deadline and the first check after it.
    assert.equal(extras(judge, `${past}; ${snapshot(SHA.b, "now() - interval '2 hours 55 minutes'", "now() - interval '2 hours 58 minutes'")}`).changed_after_deadline, true);
    const quick = extras(judge, `${past}; ${atDeadline}; ${snapshot(SHA.b, "now() - interval '2 hours 55 minutes'", "now() - interval '2 hours 58 minutes'")}`);
    assert.equal(quick.frozen_url, `https://github.com/team/app/tree/${SHA.a}`);
    assert.equal(quick.changed_after_deadline, true);
    // Before the deadline nothing is frozen, and a closed repository is reported.
    const open = extras(admin, `${deadline("now() + interval '1 day'")}; ${atDeadline};
      insert into public.repo_snapshots (team_id, repo_url, taken_at, http_status) values ('${id}', 'https://github.com/team/app', now() - interval '1 minute', 404)`);
    assert.equal(open.frozen_url, null);
    assert.equal(open.repo_unavailable, true);
  });

  it('participants cannot read the jury data', () => {
    assert.throws(() => inRollback(`${asUser(cap)}; select * from public.judge_submission_extras('online')`), /not_judge/);
  });

  it('reads the commit from the feeds of GitHub and GitLab', () => {
    for (const entry of [`tag:github.com,2008:Grit::Commit/${SHA.a}`, `https://gitlab.com/g/r/-/commit/${SHA.a}`]) {
      const row = JSON.parse(inRollback(`insert into public.repo_snapshots (team_id, repo_url, request_id) values ('${id}', 'https://github.com/team/app', -5);
        insert into net._http_response (id, status_code, content, timed_out) values (-5, 200, '<feed><updated>2020-01-01T00:00:00Z</updated><entry>
          <id>${entry}</id><updated>2026-12-28T10:00:00Z</updated></entry><entry><id>tag:x/Commit/${SHA.b}</id></entry></feed>', false);
        select public.collect_repo_snapshots(); select json_build_object('sha', commit_sha, 'at', committed_at at time zone 'UTC') from public.repo_snapshots where request_id = -5`));
      assert.deepEqual(row, { sha: SHA.a, at: '2026-12-28T10:00:00' });
    }
  });
});
