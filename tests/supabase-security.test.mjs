import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, describe, it } from 'node:test';
import { parseEnv } from 'node:util';
import { formatCsvCell, generateCsv, sanitizeCsvValue } from '../src/lib/csv.js';

// Tests for supabase/migrations/20261225_security.sql (round 17 security findings 2-7) on the local
// Supabase stack, plus the CSV formula protection in src/lib/csv.js (finding 4).
// Writes happen inside rolled-back transactions or are removed in after().

let config = {};
async function localSkip() {
  try {
    config = parseEnv(await readFile(new URL('../.work/local-supabase.env', import.meta.url), 'utf8'));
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
const lastLine = (text) => text.split('\n').filter(Boolean).pop();
const inRollback = (statements) => lastLine(psql(`begin; ${statements}; rollback;`));
const committed = (statements) => lastLine(psql(`begin; ${statements}; commit;`));
const asUser = (id) => `set local role authenticated;
  select set_config('request.jwt.claim.sub', '${id}', true),
         set_config('request.jwt.claims', '{"sub":"${id}","role":"authenticated"}', true)`;

const ids = [];
function participant({ isPublic = true } = {}) {
  const id = randomUUID();
  ids.push(id);
  psql(`insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
        values ('${id}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
                'qt-sec-${id}@example.kz', '{}', now(), now());
        insert into public.profiles (id, full_name, school_or_university, role, participation, consent_at, phone,
                                     birth_date, grade, is_public)
        values ('${id}', 'Sec ${id.slice(0, 8)}', 'Школа', 'participant', 'solo', '2026-12-14 10:00+05',
                '+77001234567', '2010-01-01', 9, ${isPublic})`);
  return id;
}
const team = (captain) => psql(`insert into public.teams (name, captain_id) values ('Sec ${captain.slice(0, 6)}', '${captain}')
  returning id`).split('\n')[0];
const codeOf = (teamId) => psql(`select join_code from public.teams where id = '${teamId}'`);
const join = (user, code) => committed(`${asUser(user)}; select public.join_team_by_code('${code}')::text`);
const failures = (user) => psql(`select count(*) from public.join_code_failures where profile_id = '${user}'`);

describe('Supabase security fixes', { skip, concurrency: false }, () => {
  after(() => {
    if (!ids.length) return;
    const list = ids.map((i) => `'${i}'`).join(',');
    psql(`delete from public.payments where team_id in (select id from public.teams where captain_id in (${list}));
          delete from public.teams where captain_id in (${list});
          delete from auth.users where id in (${list})`);
  });

  it('stops join code guessing after 10 failed attempts per hour', () => {
    const cap = participant();
    const code = codeOf(team(cap));
    const guesser = participant();
    for (let i = 0; i < 10; i += 1) {
      assert.match(join(guesser, i % 2 ? 'ZZZZZZ' : 'bad'), /not_found/);
    }
    assert.equal(failures(guesser), '10');
    assert.throws(() => join(guesser, code), /rate_limited/);
    assert.equal(psql(`select count(*) from public.team_members where profile_id = '${guesser}'`), '0');
    // Old failures leave the window.
    psql(`update public.join_code_failures set failed_at = now() - interval '61 minutes' where profile_id = '${guesser}'`);
    assert.match(join(guesser, code), /"team_id"/);
    // Another user is not affected by someone else's failures.
    const other = participant();
    assert.match(join(other, code), /"team_id"/);
  });

  it('does not count a successful join as a failed attempt', () => {
    const cap = participant();
    const code = codeOf(team(cap));
    const user = participant();
    for (let i = 0; i < 9; i += 1) join(user, 'ZZZZZZ');
    assert.match(join(user, code), /"team_id"/);
    assert.equal(failures(user), '9');
    committed(`${asUser(user)}; select public.leave_team()`);
    assert.match(join(user, code), /"team_id"/);
  });

  it('answers a wrong code over REST exactly like before and keeps the failure', async () => {
    const email = `qt-sec-rest-${randomUUID().slice(0, 8)}@example.kz`;
    const password = 'SecRest2027pass';
    const meta = {
      full_name: 'Sec Rest', birth_date: '2011-05-01', phone: '+77011234567', school_or_university: 'Школа',
      grade: 9, education_level: 'school', participation: 'solo', consent_at: new Date().toISOString(),
    };
    const headers = { apikey: config.VITE_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' };
    const signup = await fetch(config.VITE_SUPABASE_URL + '/auth/v1/signup', {
      method: 'POST', headers, body: JSON.stringify({ email, password, data: meta }),
    }).then((r) => r.json());
    const id = signup.id ?? signup.user?.id;
    assert.ok(id, JSON.stringify(signup));
    ids.push(id);
    psql(`update auth.users set email_confirmed_at = now() where id = '${id}'`);
    const login = await fetch(config.VITE_SUPABASE_URL + '/auth/v1/token?grant_type=password', {
      method: 'POST', headers, body: JSON.stringify({ email, password }),
    }).then((r) => r.json());
    const res = await fetch(config.VITE_SUPABASE_URL + '/rest/v1/rpc/join_team_by_code', {
      method: 'POST', headers: { ...headers, Authorization: `Bearer ${login.access_token}` },
      body: JSON.stringify({ p_code: 'ZZZZZZ' }),
    });
    const body = await res.json();
    assert.equal(res.status, 400);
    assert.equal(body.code, 'P0001');
    assert.equal(body.message, 'not_found');
    assert.equal(failures(id), '1');
  });

  it('a join request reveals only the side it was addressed to', () => {
    const cap = participant({ isPublic: false });
    const teamId = team(cap);
    const requester = participant({ isPublic: false });
    const sees = (viewer, target) => inRollback(`${asUser(viewer)}; select public.can_view_profile('${target}')`);
    committed(`${asUser(requester)}; select public.request_to_join('${teamId}', 'hi')`);
    assert.equal(sees(requester, cap), 'f', 'a requester must not see a private captain');
    assert.equal(sees(cap, requester), 't', 'the captain sees who asked to join');
    assert.throws(() => inRollback(`${asUser(requester)}; select * from public.get_person('${cap}')`), /not_found/);

    // An invitation: the captain invites a (then public) participant who later hides the profile.
    const invited = participant();
    committed(`${asUser(cap)}; select public.invite_to_team('${invited}', null)`);
    psql(`update public.profiles set is_public = false where id = '${invited}'`);
    assert.equal(sees(invited, cap), 't', 'an invited participant sees the inviting captain');
    assert.equal(sees(cap, invited), 'f', 'an invitation does not open the invitee\'s private profile');
  });

  it('teams and their captains are visible only to members and admins', () => {
    const cap = participant();
    const teamId = team(cap);
    const outsider = participant();
    committed(`${asUser(outsider)}; select public.request_to_join('${teamId}', null)`);
    const nameFor = (viewer) => inRollback(`${asUser(viewer)};
      select coalesce((select coalesce(captain_name, 'null') from public.list_teams(p_limit => 100)
        where id = '${teamId}'), 'hidden')`);
    assert.equal(nameFor(outsider), 'hidden', 'a requester does not see the team in the catalog');
    assert.equal(nameFor(participant()), 'hidden');
    assert.equal(nameFor(cap), `Sec ${cap.slice(0, 8)}`);
    const member = participant();
    join(member, codeOf(teamId));
    assert.equal(nameFor(member), `Sec ${cap.slice(0, 8)}`);
    const admin = participant();
    psql(`update public.profiles set role = 'admin' where id = '${admin}'`);
    assert.equal(nameFor(admin), `Sec ${cap.slice(0, 8)}`);

    // A pending request keeps the team page open to the requester; strangers get not_found.
    assert.equal(inRollback(`${asUser(outsider)}; select name from public.get_team_public('${teamId}')`), `Sec ${cap.slice(0, 6)}`);
    assert.throws(() => inRollback(`${asUser(participant())}; select * from public.get_team_public('${teamId}')`), /not_found/);

    // Members of a team disappear from the catalog and their cards for other participants.
    const listed = (viewer, target) => inRollback(`${asUser(viewer)};
      select coalesce((select coalesce(team_id::text, 'listed')
        from public.list_people(p_query => 'Sec ${target.slice(0, 8)}') where id = '${target}'), 'absent')`);
    const stranger = participant();
    assert.equal(listed(stranger, cap), 'absent', 'a public captain is not listed');
    assert.equal(listed(stranger, member), 'absent');
    assert.equal(listed(stranger, outsider), 'listed', 'people without a team stay in the catalog');
    assert.equal(listed(admin, member), teamId, 'admins see everyone with their team');
    assert.throws(() => inRollback(`${asUser(stranger)}; select * from public.get_person('${member}')`), /not_found/);
    assert.equal(inRollback(`${asUser(member)}; select team_id from public.get_person('${cap}')`), teamId);
    assert.equal(inRollback(`${asUser(stranger)}; select coalesce(team_id::text, 'null') from public.get_person('${outsider}')`), 'null');
  });

  it('limits name and school length for new values and keeps legacy rows editable', () => {
    const id = participant();
    const set = (fields) => inRollback(`${asUser(id)}; update public.profiles set ${fields} where id = '${id}'
      returning char_length(full_name) || '|' || char_length(school_or_university)`);
    assert.throws(() => set("full_name = repeat('a', 121)"), /text_too_long/);
    assert.throws(() => set("full_name = repeat('a', 200000)"), /text_too_long/);
    assert.throws(() => set("school_or_university = repeat('ш', 201)"), /text_too_long/);
    assert.equal(set("full_name = repeat('a', 120), school_or_university = repeat('ш', 200)"), '120|200');
    const fresh = randomUUID();
    assert.throws(() => inRollback(`insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
        values ('${fresh}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
                'qt-sec-${fresh}@example.kz', '{}', now(), now());
      insert into public.profiles (id, full_name, school_or_university, role, participation, consent_at, phone, birth_date, grade)
        values ('${fresh}', repeat('a', 121), 'Школа', 'participant', 'solo', now(), '+77001234567', '2010-01-01', 9)`),
    /text_too_long/);

    // A row stored before the limit (simulated with the trigger disabled inside the transaction).
    const legacy = `alter table public.profiles disable trigger trg_zz_profiles_text_limits;
      update public.profiles set full_name = repeat('л', 150) where id = '${id}';
      alter table public.profiles enable trigger trg_zz_profiles_text_limits;
      ${asUser(id)}`;
    assert.equal(inRollback(`${legacy}; update public.profiles set city = 'Ақтөбе' where id = '${id}'
      returning char_length(full_name) || '|' || city`), '150|Ақтөбе');
    assert.throws(() => inRollback(`${legacy}; update public.profiles set full_name = repeat('л', 151) where id = '${id}'`),
      /text_too_long/);
  });

  it('limits other free-text columns of payments and submissions', () => {
    const cap = participant();
    const teamId = team(cap);
    assert.throws(() => inRollback(`${asUser(cap)}; insert into public.payments (team_id, kaspi_transaction_id)
      values ('${teamId}', repeat('1', 101))`), /text_too_long/);
    psql(`update public.teams set case_id = 'case1' where id = '${teamId}'`);
    join(participant(), codeOf(teamId));
    assert.throws(() => inRollback(`${asUser(cap)}; insert into public.submissions
      (team_id, repo_url, video_url, pdf_url, description, data_sources, self_made_confirmed)
      values ('${teamId}', 'https://github.com/a/b', 'https://youtu.be/x', 'https://d/x', 'x', repeat('d', 2001), true)`),
    /text_too_long/);
  });

  it('a payment receipt must be in the team folder and the server sets the amount', () => {
    const cap = participant();
    const teamId = team(cap);
    const otherTeam = team(participant());
    const fee = psql('select team_fee_kzt from public.registration_settings where id');
    const pay = (path, extra = '') => inRollback(`${asUser(cap)}; insert into public.payments
      (team_id, receipt_path, amount_kzt, amount${extra ? ', ' + extra.split('|')[0] : ''})
      values ('${teamId}', '${path}', 1, 1${extra ? ', ' + extra.split('|')[1] : ''})
      returning amount_kzt || '|' || coalesce(amount::text, 'null')`);
    assert.throws(() => pay(`${otherTeam}/1-receipt.png`), /invalid_receipt_path/);
    assert.throws(() => pay(`${teamId}/../${otherTeam}/1-receipt.png`), /invalid_receipt_path/);
    assert.throws(() => pay(`${teamId}/`), /invalid_receipt_path/);
    assert.throws(() => pay('receipt.png'), /invalid_receipt_path/);
    assert.equal(pay(`${teamId}/1-receipt.png`), `${fee}|null`);

    const payId = psql(`begin; ${asUser(cap)}; insert into public.payments (team_id, receipt_path)
      values ('${teamId}', '${teamId}/2-receipt.png') returning id; commit;`).split('\n').find((l) => /^[0-9a-f-]{36}$/.test(l));
    assert.equal(inRollback(`${asUser(cap)}; update public.payments set amount_kzt = 1 where id = '${payId}'
      returning amount_kzt`), fee);
    assert.throws(() => inRollback(`${asUser(cap)}; update public.payments set receipt_path = '${otherTeam}/x.png'
      where id = '${payId}'`), /invalid_receipt_path/);
    // An admin may correct the amount.
    const admin = participant();
    psql(`update public.profiles set role = 'admin' where id = '${admin}'`);
    assert.equal(inRollback(`${asUser(admin)}; update public.payments set amount_kzt = 1500 where id = '${payId}'
      returning amount_kzt`), '1500');
  });

  it('the legacy lobby is closed to anon and authenticated', () => {
    for (const role of ['anon', 'authenticated']) {
      assert.equal(psql(`select has_table_privilege('${role}', 'public.lobby_posts', 'SELECT')
        or has_table_privilege('${role}', 'public.lobby_posts', 'INSERT')
        or has_table_privilege('${role}', 'public.lobby_posts', 'UPDATE')
        or has_table_privilege('${role}', 'public.lobby_posts', 'DELETE')`), 'f', role);
      assert.equal(psql(`select has_function_privilege('${role}', 'public.get_lobby_post_contact(uuid)', 'EXECUTE')
        or has_function_privilege('${role}', 'public.list_active_lobby_posts()', 'EXECUTE')`), 'f', role);
    }
    const user = participant();
    assert.throws(() => inRollback(`${asUser(user)}; insert into public.lobby_posts (author_id, type, text)
      values ('${user}', 'need_team', 'x')`), /permission denied/);
  });
});

describe('CSV formula protection', () => {
  it('neutralizes formulas after leading spaces, tabs and line breaks', () => {
    for (const value of ['=1+2', '+1', '-1', '@SUM(A1)', ' =1', '\t=HYPERLINK("http://evil.example";"tab")',
      '\n=1', '\r\n+1', ' =1']) {
      assert.ok(sanitizeCsvValue(value).startsWith("'"), JSON.stringify(value));
    }
    assert.equal(sanitizeCsvValue('Айгерім'), 'Айгерім');
    assert.equal(sanitizeCsvValue('a-b'), 'a-b');
    assert.equal(sanitizeCsvValue(null), '');
  });

  it('protects a formula hidden behind a semicolon (ru/kz Excel delimiter)', () => {
    assert.equal(formatCsvCell('X;=1+2'), `"X;'=1+2"`);
    assert.equal(formatCsvCell('a; @cmd'), `"a;' @cmd"`);
    assert.equal(formatCsvCell('a;b'), '"a;b"');
    const csv = generateCsv([['id', 'name', 'role'], ['1', 'X;=1+2', 'solo']]);
    assert.equal(csv, `﻿id,name,role\r\n1,"X;'=1+2",solo`);
  });

  it('leaves numbers intact', () => {
    assert.equal(formatCsvCell(-5), '-5');
    assert.equal(formatCsvCell(25.5), '25.5');
  });
});
