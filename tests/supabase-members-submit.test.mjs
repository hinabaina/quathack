import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';
import { parseEnv } from 'node:util';

// Integration tests for supabase/migrations/20270108_members_submit.sql on the local Supabase stack.
// Every write of a test happens inside a rolled-back transaction; the people and teams are removed in after().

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
const asUser = (id) => `set local role authenticated;
  select set_config('request.jwt.claim.sub', '${id}', true),
         set_config('request.jwt.claims', '{"sub":"${id}","role":"authenticated"}', true)`;

const ids = [];
function participant() {
  const id = randomUUID();
  ids.push(id);
  psql(`insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
        values ('${id}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
                'qt-msub-${id}@example.kz', '{}', now(), now());
        insert into public.profiles (id, full_name, school_or_university, role, participation, consent_at, phone, birth_date, grade)
        values ('${id}', 'Тест Участник', 'Школа', 'participant', 'solo', '2026-12-14 10:00+05', '+77001234567', '2010-01-01', 9)`);
  return id;
}
const team = (captain) => psql(`insert into public.teams (name, captain_id, case_id)
  values ('Msub ${captain.slice(0, 6)}', '${captain}', 'case1') returning id`).split('\n')[0];

describe('Any team member submits the project', { skip, concurrency: false }, () => {
  let captain; let mate; let outsider; let teamId;
  const deadline = (expr) => `update public.registration_settings set submission_deadline = ${expr} where id`;
  const open = deadline("now() + interval '1 day'");
  const closed = deadline("now() - interval '1 second'");
  const insert = (extra = '', value = '') => `insert into public.submissions
      (team_id, repo_url, video_url, pdf_url, description, self_made_confirmed${extra})
    values ('${teamId}', 'https://a.kz', 'https://a.kz', 'https://a.kz', 'x', true${value})`;
  const update = () => `with u as (update public.submissions set repo_url = 'https://b.kz' where team_id = '${teamId}' returning 1)
    select 'rows ' || count(*) from u`;
  const owner = 'reset role';

  before(() => {
    captain = participant(); mate = participant(); outsider = participant();
    teamId = team(captain); team(outsider);
    psql(`insert into public.team_members (team_id, profile_id, role_in_team) values ('${teamId}', '${mate}', 'ml')`);
  });
  after(() => {
    const list = ids.map((id) => `'${id}'`).join(',');
    psql(`delete from public.teams where captain_id in (${list}); delete from auth.users where id in (${list})`);
  });

  it('a member saves the first submission and the journal names them', () => {
    const row = inRollback(`${open}; ${asUser(mate)}; ${insert()}; ${owner};
      select t.status || ' ' || h.actor from public.teams t join public.change_history h
        on h.team_id = t.id and h.table_name = 'submissions' where t.id = '${teamId}'`);
    assert.equal(row, `submitted ${mate}`);
  });

  it('a member and the captain change the submission of each other', () => {
    assert.equal(inRollback(`${open}; ${asUser(captain)}; ${insert()}; ${asUser(mate)}; ${update()}`), 'rows 1');
    assert.equal(inRollback(`${open}; ${asUser(mate)}; ${insert()}; ${asUser(captain)}; ${update()}`), 'rows 1');
  });

  it('a person of another team can do neither', () => {
    assert.throws(() => inRollback(`${open}; ${asUser(outsider)}; ${insert()}`), /row-level security/);
    assert.equal(inRollback(`${open}; ${asUser(captain)}; ${insert()}; ${asUser(outsider)}; ${update()}`), 'rows 0');
  });

  it('nothing is accepted after the deadline', () => {
    assert.throws(() => inRollback(`${closed}; ${asUser(mate)}; ${insert()}`), /row-level security/);
    assert.equal(inRollback(`${open}; ${asUser(captain)}; ${insert()}; ${owner}; ${closed}; ${asUser(mate)}; ${update()}`), 'rows 0');
  });

  it('a member needs a chosen case and cannot verify the links', () => {
    assert.throws(() => inRollback(`update public.teams set case_id = null where id = '${teamId}'; ${open}; ${asUser(mate)}; ${insert()}`), /case_required/);
    assert.equal(inRollback(`${open}; ${asUser(mate)}; ${insert(', links_verified', ', true')};
      select links_verified::text from public.submissions where team_id = '${teamId}'`), 'false');
  });
});
