import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { execFileSync } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { createBot, normalizePhone } from '../supabase/functions/telegram-bot/bot.js';
import { telegramText } from '../src/i18n/telegram.js';
import { messages, language, keyboard } from '../supabase/functions/telegram-bot/messages.js';

// A password message: login and a short, typeable password as copyable monospace text.
const PASSWORD_RE = /<code>[ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789]{10}<\/code>/;
const passwordOf = (m) => PASSWORD_RE.exec(m.text)[0].slice(6, -7);
const isPassword = (m) => Boolean(m && m.parse_mode === 'HTML' && PASSWORD_RE.test(m.text || ''));


const api = 'http://127.0.0.1:54321';
let skip, anonKey;
try {
  const env = parseEnv(readFileSync(new URL('../.work/local-supabase.env', import.meta.url), 'utf8'));
  assert.equal(env.VITE_SUPABASE_URL, api);
  anonKey = env.VITE_SUPABASE_ANON_KEY;
  const res = await fetch(api + '/auth/v1/health', { headers: { apikey: anonKey }, redirect: 'error' });
  if (!res.ok) skip = 'Local Supabase is unhealthy';
} catch (error) {
  if (error.code !== 'ENOENT' && !(error instanceof TypeError)) throw error;
  skip = 'Local Supabase unavailable';
}

function sql(input) {
  return execFileSync('docker', ['exec', '-i', 'supabase_db_qt-supa', 'psql', '-U', 'postgres',
    '-XqtA', '-v', 'ON_ERROR_STOP=1'], { input, encoding: 'utf8', stdio: ['pipe','pipe','pipe'] }).trim();
}

const run = randomUUID().slice(0, 8);
const base = randomInt(100000000, 900000000);
const group = -base;
const phone = '+77' + base;
const password = 'Test-' + randomUUID();
const email = name => name + '-' + run + '@example.kz';
const secret = randomUUID();
const ids = {};
const sent = [];
const sleeps = [];
const updates = [];
const failures = [];
const calls = [];
let handle, serviceKey, admin, participant;
let seq = base;

async function local(path, body, jwt = anonKey, key = anonKey) {
  const res = await fetch(api + path, { method: 'POST', redirect: 'error',
    headers: { apikey: key, authorization: 'Bearer ' + jwt, 'Content-Type': 'application/json' },
    body: JSON.stringify(body) });
  const data = await res.json();
  return { data, status: res.status };
}
const login = (name, pass = password) => local('/auth/v1/token?grant_type=password', { email: email(name), password: pass });
const rpc = (name, jwt, body = {}) => local('/rest/v1/rpc/' + name, body, jwt);
async function ok(promise) {
  const { data, status } = await promise;
  assert.ok(status < 300, status + ' ' + data?.message);
  return data;
}

async function mockFetch(url, init) {
  if (url.startsWith(api + '/')) {
    calls.push(init.method + ' ' + url.slice(api.length));
    return fetch(url, init);
  }
  assert.ok(url.startsWith('https://api.telegram.org/botfake/'));
  sent.push({ ...JSON.parse(init.body), method: url.split('/').pop(), ...(!url.endsWith('/deleteMessage') && { message_id: ++seq }) });
  const code = failures.shift();
  if (code) return Response.json({ ok: false, error_code: code, parameters: { retry_after: 2 } }, { status: code });
  return Response.json({ ok: true, result: { message_id: seq } });
}
function call(body, headers, path = '') {
  return handle(new Request('http://localhost/telegram-bot' + path, { method: 'POST', headers, body: JSON.stringify(body) }));
}
const broadcast = (id, jwt) => call({ id }, jwt ? { authorization: 'Bearer ' + jwt } : {}, '/broadcast');
function message(id, text, extra = {}) {
  return { from: { id }, chat: { type: 'private', id }, message_id: ++seq, text, ...extra };
}
async function webhook(msg, update_id = ++seq) {
  updates.push(update_id);
  const res = await call({ update_id, message: msg }, { 'X-Telegram-Bot-Api-Secret-Token': secret });
  assert.equal(res.status, 200);
  return sent.at(-1);
}
const chat = (...args) => webhook(message(...args));
async function challenge(id) {
  const prompt = await chat(id, '/password');
  assert.ok(messages.ru.emailPrompt && prompt.text === messages.ru.emailPrompt);
  assert.ok(!isPassword(prompt));
}

it('normalizes Telegram languages, contact button and KZ phone numbers', () => {
  assert.deepEqual(['kk-KZ','kz','en-US','de',undefined].map(language), ['kz','kz','en','ru','ru']);
  for (const locale of ['ru','kz','en']) {
    const t = messages[locale];
    assert.deepEqual(Object.keys(telegramText[locale]).sort(), Object.keys(telegramText.ru).sort());
    assert.deepEqual(Object.keys(telegramText[locale].groups).sort(), ['all','captains','unpaid']);
    assert.deepEqual(Object.keys(t).sort(), Object.keys(messages.ru).sort());
    assert.equal(keyboard(t, false).keyboard[0][0].request_contact, true);
  }
  assert.equal(normalizePhone('8 (700) 123 45-67'), '+77001234567');
  assert.equal(normalizePhone('17001234567'), null);
  assert.equal(normalizePhone('77001234567a'), null);
});

describe('Telegram with local PostgREST and GoTrue', { skip, concurrency: false }, () => {
  before(async () => {
    for (const file of ['20261223_telegram_bot.sql','20261229_telegram_auth.sql','20261230_telegram_everyone.sql','20261231_admin_team_tools.sql','20270101_form_sync_blank_members.sql']) {
      const migration = readFileSync(new URL('../supabase/migrations/' + file, import.meta.url), 'utf8');
      sql(migration);
      sql(migration);
    }
    // Use only the running development stack's local test key, never an ambient project key.
    serviceKey = execFileSync('docker', ['exec', 'supabase_storage_qt-supa', 'printenv', 'SERVICE_KEY'],
      { encoding: 'utf8' }).trim();
    handle = createBot({ url: api, serviceKey, anonKey, group, token: 'fake', secret, fetch: mockFetch,
      sleep: async ms => { sleeps.push(ms); } });
    for (const name of ['admin','captain','member','nick','other','duplicate','secure','staff','reset','reset2']) {
      const user = await ok(local('/auth/v1/admin/users', { email: email(name), password, email_confirm: true },
        serviceKey, serviceKey));
      ids[name] = user.id;
      const number = name === 'member' ? phone : ['other','duplicate'].includes(name) ? '+78' + base
        : name === 'reset' ? '+74' + base : null;
      sql(`insert into public.profiles(id,full_name,role,phone,telegram,school_or_university,source,participation,consent_at)
        values ('${user.id}','QA ${name}','${name === 'admin' ? 'admin' : 'participant'}',${number ? "'" + number + "'" : 'null'},
        '${name + run}','School','google_form','solo',now())`);
    }
    const team = sql(`insert into public.teams(name,captain_id,admin_notice,created_at)
      values ('Team ${run}','${ids.captain}','Secret notice', '2026-12-20') returning id`);
    sql(`insert into public.team_members(team_id,profile_id,role_in_team) values ('${team}','${ids.member}','ml');
      insert into public.team_expected_members(team_id,position,full_name) values ('${team}',3,'Expected student')`);
    participant = (await ok(login('captain'))).access_token;
    admin = (await ok(login('admin'))).access_token;
  });
  after(() => {
    sql(`begin;
      delete from public.telegram_announcements where author='${ids.admin || randomUUID()}';
      delete from public.telegram_questions where group_id=${group};
      delete from public.telegram_updates where update_id in (${updates.join(',') || -1});
      delete from public.telegram_chats where telegram_id between ${base} and ${base + 50};
      delete from public.teams where captain_id in (select id from auth.users where email like '%-${run}@example.kz');
      delete from auth.users where email like '%-${run}@example.kz';
      commit;`);
  });

  it('rejects missing/wrong secrets, wrong chat, forged sender and other groups', async () => {
    const count = sent.length;
    for (const token of ['', 'wrong']) {
      assert.equal((await call({ message: message(base, '/password') }, { 'X-Telegram-Bot-Api-Secret-Token': token })).status, 403);
    }
    for (const chat of [{ type: 'private', id: base + 1 }, { type: 'group', id: group - 1 }, { type: 'group', id: group }]) {
      await webhook(message(base, '/password', { chat }));
    }
    assert.equal(sent.length, count);
  });

  it('locks down every table, service RPC, staff binding and admin RPC', async () => {
    assert.equal(sql(`select count(*) from pg_class where relnamespace='public'::regnamespace and relkind='r'
      and relname like 'telegram_%' and relrowsecurity and
      not has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') and
      not has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')`), '12');
    for (const jwt of [anonKey,participant,admin]) {
      for (const [fn, args] of [['telegram_bind',{ p_id: base, p_method: 'phone', p_value: phone }],
        ['telegram_verify_email',{ p_id: base, p_challenge: randomUUID(), p_email: email('member') }],
        ['telegram_connect',{ p_id: base, p_method: 'phone', p_value: phone }],
        ['telegram_finish',{ p_id: randomUUID(), p_recipient: base, p_status: 'sent', p_delay: 0 }],
        ['telegram_password',{ p_id: base }], ['telegram_account',{ p_id: base }], ['telegram_claim',{ p_id: randomUUID() }],
        ['telegram_seen',{ p_id: base, p_username: 'member'+run }], ['telegram_reset_redeem',{ p_id: base, p_code: null }]]) {
        assert.ok([401,403].includes((await rpc(fn,jwt,args)).status));
      }
    }
    for (const jwt of [anonKey,participant]) {
      assert.ok((await rpc('admin_telegram_overview',jwt)).status >= 400);
      assert.ok((await rpc('admin_create_announcement',jwt,{ p_text: 'x', p_audience: 'all' })).status >= 400);
    }
    for (const jwt of [anonKey,admin]) assert.ok((await rpc('create_telegram_link_code',jwt)).status >= 400);
  });

  it('expires and rotates hashed codes, binds once and hides status from others', async () => {
    const issue = () => ok(rpc('create_telegram_link_code', participant));
    const old = await issue();
    const expired = await issue();
    assert.equal((await chat(base, '/start ' + old)).text, messages.ru.denied);
    assert.equal(sql(`select code_hash=extensions.digest('${expired}','sha256') and expires_at between
      now()+interval '9 minutes' and now()+interval '10 minutes' from telegram_codes where profile_id='${ids.captain}'`), 't');
    sql(`update telegram_codes set expires_at=now() where profile_id='${ids.captain}'`);
    assert.equal((await chat(base, '/start ' + expired)).text, messages.ru.denied);
    const code = await issue();
    assert.equal((await chat(base, '/start ' + code)).text, messages.ru.linked);
    assert.equal((await chat(base+9, '/start ' + code)).text, messages.ru.denied);
    assert.equal(sql(`select count(*) from telegram_codes where profile_id='${ids.captain}'`), '0');
    assert.ok((await ok(rpc('my_telegram_link', participant))).linked_at);
    assert.equal(await ok(rpc('my_telegram_link', admin)), null);
    const unused = await issue();
    assert.equal((await chat(base, '/start invalid')).text, messages.ru.denied);
    assert.equal((await chat(base, '/start ' + unused)).text, messages.ru.linked);
    assert.equal((await chat(base+9, '/start ' + unused)).text, messages.ru.denied);
  });

  it('requires own contact and a unique match, rejects takeover and nick with phone', async () => {
    const id = base+1;
    const contact = (user_id, phone_number) => chat(id, undefined, { contact: { user_id, phone_number } });
    const before = sent.length;
    await chat(id, undefined, { contact: { user_id: id, phone_number: phone }, forward_origin: { type: 'user' } });
    assert.equal(sent.length,before);
    assert.equal((await contact(base,phone)).text, messages.ru.denied);
    assert.equal((await contact(undefined,phone)).text, messages.ru.denied);
    assert.equal(sql(`select count(*) from telegram_links where telegram_id=${id}`), '0');
    assert.equal((await chat(id, '/start', { from: { id, username: 'member'+run } })).text, messages.ru.start);
    assert.equal((await contact(id,phone.slice(1))).text, messages.ru.linked);
    assert.equal((await chat(base+9, undefined, { contact: { user_id: base+9, phone_number: phone } })).text, messages.ru.denied);
    await challenge(id);
    assert.ok((await ok(login('member'))).access_token);
    const input = message(id, '  ' + email('member').toUpperCase() + '  ');
    failures.push(400);
    const result = await webhook(input);
    assert.deepEqual(sent.at(-2), { method: 'deleteMessage', chat_id: id, message_id: input.message_id });
    assert.equal(sql(`select blocked from telegram_links where telegram_id=${id}`), 'f');
    assert.ok(isPassword(result) && result.text.includes(email('member')));
    assert.ok((await ok(login('member', passwordOf(result)))).access_token);
  });

  it('opens a replyable ticket for duplicate phones and case-insensitive handles without binding or sharing contacts', async () => {
    const id = base+3;
    sql(`update profiles set telegram='Other${run}' where id='${ids.duplicate}'`);
    for (const [text, extra, reason] of [
      [undefined, { contact: { user_id: id, phone_number: '+78'+base } }, messages.ru.phoneConflict],
      ['/start', { from: { id, username: 'other'+run } }, messages.ru.usernameConflict],
    ]) {
      const response = await chat(id, text, extra);
      assert.equal(response.text, messages.ru.ambiguous);
      const ticket = sent.at(-2);
      assert.equal(ticket.chat_id, group);
      assert.ok(ticket.text.includes(reason) && !ticket.text.includes('+78'+base));
      assert.equal(sql(`select count(*) from telegram_questions where telegram_id=${id}
        and group_id=${group} and group_message_id=${ticket.message_id}`), '1');
      const answer = await chat(base+8, 'Help', { chat: { id: group, type: 'group' },
        reply_to_message: { message_id: ticket.message_id } });
      assert.equal(answer.chat_id,id);
      assert.equal(sql(`select count(*) from telegram_links where telegram_id=${id}`), '0');
    }
  });

  it('a username never authorizes password issuance in SQL or the bot, and can request help', async () => {
    const id = base+2;
    assert.equal((await chat(id, '/start', { from: { id, username: 'NICK'+run, language_code: 'kk' } })).text, messages.kz.restricted);
    assert.equal(sql(`select telegram_password(${id}) is null`), 't');
    const offset = calls.length;
    const reply = await chat(id, messages.ru.password);
    assert.equal(reply.text, messages.ru.restricted);
    assert.ok(reply.reply_markup.keyboard[0][0].request_contact);
    assert.ok(!calls.slice(offset).some(path => path.includes('telegram_password') || path.includes('/auth/')));
    assert.equal(sql(`select count(*) from telegram_password_requests where profile_id='${ids.nick}'`), '0');
    assert.ok((await ok(login('nick'))).access_token);
    assert.equal((await chat(id, '/ask')).text, messages.ru.prompt);
    assert.equal((await chat(id, 'Please help')).text, messages.ru.sent);
    assert.equal(sent.at(-2).chat_id, group);
    assert.ok(sent.at(-2).text.includes('Please help'));
    assert.equal((await chat(id, undefined, { contact: { user_id: id, phone_number: phone } })).text, messages.ru.denied);
    assert.equal(sql(`select method from telegram_links where telegram_id=${id}`), 'username');
  });

  it('returns only own roster and reserves organizer notice for captain', async () => {
    const code = sql(`select join_code from teams where captain_id='${ids.captain}'`);
    for (const id of [base,base+1]) {
      const { text } = await chat(id, messages.ru.team);
      for (const value of [code, 'Expected student', 'QA member', 'QA captain', messages.ru.unpaid]) assert.ok(text.includes(value));
      assert.equal(text.includes('Secret notice'), id === base);
      assert.doesNotMatch(text, /@|\+7|QA other/);
    }
    assert.equal((await chat(base+2, '/team')).text, messages.ru.restricted);
    assert.equal((await chat(base+9, '/team')).text, messages.ru.denied);
  });

  it('changes password through Auth once per update and enforces a rolling concurrent limit', async () => {
    await challenge(base);
    const msg = message(base, email('captain'));
    const update = ++seq;
    const result = await webhook(msg, update);
    assert.equal(isPassword(result), true);
    assert.ok(result.text.includes(email('captain')) && result.text.includes(messages.ru.warn));
    const next = passwordOf(result);
    const count = sent.length;
    await webhook(msg, update);
    assert.equal(sent.length, count);
    assert.ok((await ok(login('captain', next))).access_token);
    assert.equal((await login('captain')).status, 400);
    const offset = sent.length;
    await challenge(base);
    await Promise.all(Array.from({ length: 5 }, () => chat(base, email('captain'))));
    assert.equal(sent.slice(offset).filter(x => isPassword(x)).length, 1);
    assert.ok(!sent.slice(offset).some(x => x.chat_id === group));
    for (let i=0; i<4; i++) {
      await challenge(base);
      await chat(base, email('captain'));
    }
    assert.equal(sent.slice(offset).filter(x => x.text === messages.ru.limited).length, 3);
    assert.equal(sql(`select count(*) from telegram_password_requests where profile_id='${ids.captain}'`), '3');
    sql(`update telegram_password_requests set requested_at=now()-interval '25 hours' where profile_id='${ids.captain}'`);
    await challenge(base);
    assert.ok(isPassword((await chat(base,email('captain')))));
  });

  it('routes questions and replies by exact group and message, including unlinked media', async () => {
    assert.equal((await chat(base, '/ask')).text, messages.ru.prompt);
    await chat(base, 'Question?');
    const q = sent.at(-2);
    assert.equal(q.chat_id, group);
    assert.match(q.text, /QA captain.*Team .*Капитан\n\nQuestion/);
    const reply = (id,mid) => chat(base+8, 'Answer', { chat: { id, type: 'group' }, reply_to_message: { message_id: mid } });
    const count = sent.length;
    await reply(group-1, q.message_id);
    await reply(group, q.message_id+500);
    assert.equal(sent.length, count);
    const result = await reply(group, q.message_id);
    assert.equal(result.chat_id, base);
    assert.match(result.text, /Answer/);
    await chat(base+7, undefined, { photo: [{}], caption: 'Picture' });
    assert.equal(sent.at(-2).method, 'copyMessage');
    assert.equal((await reply(group, sent.at(-2).message_id)).chat_id, base+7);
    const data = await ok(rpc('admin_telegram_overview', admin));
    assert.ok(data.questions.find(x => x.body === 'Question?').replies[0].delivered);
  });

  it('checks JWT, audience, retry_after, idempotency, blocked and failed deliveries', async () => {
    const announce = audience => ok(rpc('admin_create_announcement',admin,{ p_text: 'News', p_audience: audience }));
    const id = await announce('captains');
    const count = sent.length;
    for (const jwt of [undefined,'bad',participant]) assert.ok([401,403].includes((await broadcast(id,jwt)).status));
    assert.equal(sent.length, count);
    failures.push(429);
    for (let i=0; i<2; i++) assert.deepEqual(await (await broadcast(id,admin)).json(), { more: false });
    assert.deepEqual(sent.slice(count).map(x => x.chat_id), [base,base]);
    assert.ok(sleeps.includes(2000) && sleeps.includes(45));
    const unpaid = await announce('unpaid');
    const recipients = aid => sql(`select telegram_id from telegram_deliveries where announcement_id='${aid}'
      and telegram_id between ${base} and ${base + 50} order by telegram_id`);
    assert.equal(recipients(unpaid), [base,base+1].join('\n'));
    sql(`insert into payments(team_id,kaspi_transaction_id,status) select id,'qa-test','confirmed' from teams where captain_id='${ids.captain}'`);
    assert.equal(recipients(await announce('unpaid')), '');
    // 'all' reaches every chat that wrote to the bot: linked accounts and unlinked guests (base+3, +7, +9).
    const all = await announce('all');
    assert.equal(recipients(all), [base,base+1,base+2,base+3,base+7,base+9].join('\n'));
    assert.equal(sql(`select count(*) from telegram_deliveries where announcement_id='${all}' and telegram_id<0`), '0');
    sql(`delete from telegram_deliveries where announcement_id='${all}' and telegram_id not between ${base} and ${base + 50}`);
    failures.push(403,400);
    assert.deepEqual(await (await broadcast(all,admin)).json(), { more: false });
    const data = await ok(rpc('admin_telegram_overview',admin));
    const row = data.history.find(x => x.id === all);
    assert.deepEqual([row.sent,row.errors,row.remaining], [4,2,0]);
    assert.equal(sql(`select blocked from telegram_chats where telegram_id=${base}`), 't');
    assert.equal(recipients(await announce('all')), [base+1,base+2,base+3,base+7,base+9].join('\n'));
  });

  it('keeps all team details private for a username-only captain until cabinet verification', async () => {
    const id = base+6;
    const token = await ok(rpc('create_telegram_link_code',participant));
    sql(`delete from telegram_links where profile_id='${ids.captain}'`);
    const start = await chat(id,'/start',{ from:{id, username:'captain'+run} });
    assert.equal(start.text, messages.ru.restricted);
    const code = sql(`select join_code from teams where captain_id='${ids.captain}'`);
    const weak = (await chat(id,'/team')).text;
    assert.equal(weak, messages.ru.restricted);
    assert.deepEqual(JSON.parse(sql(`select telegram_account(${id})`)), { method: 'username' });
    await chat(id,'Question');
    assert.doesNotMatch(sent.at(-2).text, /QA captain|Team |Капитан|Secret notice|Expected student/);
    const targeted = await ok(rpc('admin_create_announcement', admin, { p_text: 'Captain news', p_audience: 'captains' }));
    assert.equal(sql(`select count(*) from telegram_deliveries where announcement_id='${targeted}'`), '0');
    assert.equal((await chat(id,'/password')).text, messages.ru.restricted);
    assert.equal((await chat(id,'/start '+token)).text, messages.ru.linked);
    const verified = (await chat(id,'/team')).text;
    assert.ok(verified.includes(code) && verified.includes('Secret notice'));
  });

  it('resumes after repeated 429 responses without duplicating a delivered announcement', async () => {
    const id = await ok(rpc('admin_create_announcement', admin, { p_text: 'Reminder', p_audience: 'captains' }));
    const start = sent.length;
    failures.push(429,429);
    assert.deepEqual(await (await broadcast(id,admin)).json(), { more: true, wait: 2 });
    assert.equal(sql(`select status from telegram_deliveries where announcement_id='${id}'`), 'pending');
    sql(`update telegram_announcements set busy_until=now() where id='${id}'`);
    for (let i=0; i<2; i++) assert.deepEqual(await (await broadcast(id,admin)).json(), { more: false });
    assert.equal(sent.length-start,3);
    assert.equal(sql(`select status from telegram_deliveries where announcement_id='${id}'`), 'sent');
  });

  it('only a cabinet code can replace either side and exactly one concurrent redemption succeeds', async () => {
    const nick = base+2;
    const other = (await ok(login('other'))).access_token;
    const issue = jwt => ok(rpc('create_telegram_link_code',jwt));
    const code = await issue(other);
    const offset = sent.length;
    await Promise.all([base+3,base+4].map(id=>chat(id,'/start '+code)));
    assert.deepEqual(sent.slice(offset).map(r=>r.text).sort(), [messages.ru.linked,messages.ru.denied].sort());
    const previous = Number(sql(`select telegram_id from telegram_links where profile_id='${ids.other}'`));
    assert.ok([base+3,base+4].includes(previous));
    const old = await issue(other);
    assert.equal((await chat(nick, '/start '+old)).text, messages.ru.linked);
    assert.equal((await chat(previous,'/team')).text, messages.ru.denied);
    assert.equal(sql(`select count(*) from telegram_links where profile_id='${ids.nick}'`),'0');
    assert.equal((await chat(previous, '/start '+old)).text, messages.ru.denied);
    assert.equal((await ok(rpc('my_telegram_link',other))).method,'code');
    await challenge(nick);
    assert.ok((await chat(nick,email('other'))).text.includes(email('other')));
    assert.equal(sql(`select telegram_bind(${base+1},'code','wrong')`),'f');
    assert.equal(sql(`select telegram_bind(${nick},'phone','${phone}')`),'f');
    assert.equal(sql(`select profile_id from telegram_links where telegram_id=${nick}`),ids.other);
  });

  it('can strengthen a username with a verified phone only for the same pair', async () => {
    const id = base+5;
    await chat(id,'/start',{from:{id, username:'nick'+run}});
    const number = '+79'+base;
    sql(`update profiles set phone='${number}' where id='${ids.nick}'`);
    const contact = user_id => chat(id,undefined,{contact:{user_id,phone_number:number}});
    assert.equal((await contact(id+1)).text,messages.ru.denied);
    assert.equal((await chat(id,'/password')).text,messages.ru.restricted);
    assert.equal((await contact(id)).text,messages.ru.linked);
    await challenge(id);
    assert.ok((await chat(id,email('nick'))).text.includes(email('nick')));
  });

  it('marks unreachable chats once per update and clears blocked on the next message', async t => {
    const id = base + 5;
    const blocked = () => sql(`select blocked from telegram_links where telegram_id=${id}`);
    const warnings = t.mock.method(console, 'warn', () => {});
    for (const code of [400, 403]) {
      const update = ++seq;
      const msg = message(id, '/start');
      const count = sent.length;
      failures.push(code);
      await Promise.all([webhook(msg, update), webhook(msg, update)]);
      assert.equal(sent.length, count + 1);
      assert.equal(blocked(), 't');
      await chat(id, '/start');
      assert.equal(blocked(), 'f');
    }
    assert.equal(warnings.mock.callCount(), 2);
  });

  it('does not disclose existing or unknown emails and never forwards challenge input', async () => {
    const id = base+1;
    const offset = sent.length;
    await challenge(id);
    for (const name of ['admin','unknown']) {
      const reply = await chat(id,email(name));
      assert.equal(reply.text,messages.ru.mismatch);
      assert.ok(!reply.text.includes('@'));
    }
    await chat(id,undefined,{ photo: [{}], caption: email('member') });
    assert.ok(!sent.slice(offset).some(m => m.chat_id === group || isPassword(m)));
    assert.equal(sql(`select count(*) from telegram_questions where telegram_id=${id}`),'0');
    assert.equal(sql(`select count(*) from telegram_auth_failures where profile_id='${ids.member}'`),'2');
    assert.ok(isPassword((await chat(id,email('member')))));
  });

  it('expires in ten minutes and cancels on /start or any menu action', async () => {
    const id = base+1;
    const where = `from telegram_auth_challenges where telegram_id=${id}`;
    await challenge(id);
    assert.equal(sql(`select expires_at between now()+interval '9 minutes' and now()+interval '10 minutes' ${where}`),'t');
    sql(`update telegram_auth_challenges set expires_at=now() where telegram_id=${id}`);
    const offset = sent.length;
    assert.equal((await chat(id,email('member'))).text,messages.ru.expired);
    assert.ok(!sent.slice(offset).some(m => m.chat_id === group || isPassword(m)));
    for (const command of ['/start',messages.kz.team,messages.en.ask]) {
      await challenge(id);
      await chat(id,command);
      assert.equal(sql(`select count(*) ${where}`),'0');
    }
    assert.equal((await chat(id,'Normal question')).text,messages.ru.sent);
  });

  it('answers a phone number typed as text with the contact button instead of a ticket', async () => {
    const id = base+31;
    const offset = sent.length;
    for (const typed of ['+7 705 555 1508', '87771234567', '+7 (771) 332-71-42']) {
      const reply = await chat(id, typed);
      assert.equal(reply.text, messages.ru.phoneText);
      assert.ok(reply.reply_markup.keyboard.flat().some(b => b.request_contact));
    }
    assert.ok(!sent.slice(offset).some(m => m.chat_id === group));
    assert.equal(sql(`select count(*) from telegram_questions where telegram_id=${id}`),'0');
    assert.equal((await chat(id,'Room 12345 is closed')).text,messages.ru.sent);
    assert.equal((await chat(id,'123')).text,messages.ru.sent);
  });

  it('blocks the profile for 24 hours on the fifth failure, with one alert even across relinks', async () => {
    const id = base+10;
    const jwt = (await ok(login('secure'))).access_token;
    const link = async target => {
      const code = await ok(rpc('create_telegram_link_code',jwt));
      assert.equal((await chat(target,'/start '+code)).text,messages.ru.linked);
    };
    await link(id);
    const offset = sent.length;
    const where = `where profile_id='${ids.secure}'`;
    await challenge(id);
    await chat(id,email('unknown'));
    sql(`update telegram_auth_failures set failed_at=now()-interval '25 hours' ${where}`);
    for (let i=0; i<4; i++) {
      await challenge(id);
      assert.equal((await chat(id,email('unknown'))).text,messages.ru.mismatch);
    }
    sql(`update telegram_auth_failures set failed_at=now()-interval '23 hours' ${where}`);
    await link(id+1);
    await challenge(id+1);
    await Promise.all(Array.from({length:4},()=>chat(id+1,email('unknown'))));
    await link(id);
    assert.equal((await chat(id,'/password')).text,messages.ru.locked);
    const alerts = sent.slice(offset).filter(m => m.chat_id === group);
    assert.equal(alerts.length,1);
    assert.match(alerts[0].text,/QA secure/);
    assert.doesNotMatch(alerts[0].text,/@|unknown/);
    assert.ok(!sent.slice(offset).some(m => isPassword(m)));
    assert.equal(sql(`select count(*) from telegram_auth_failures ${where} and blocked_until between now()+interval '23 hours' and now()+interval '24 hours'`),'1');
    sql(`update telegram_auth_failures set failed_at=failed_at-interval '2 hours' ${where}`);
    assert.equal((await chat(id,'/password')).text,messages.ru.locked);
    assert.ok((await ok(login('secure'))).access_token);
    sql(`update telegram_auth_failures set failed_at=failed_at-interval '25 hours', blocked_until=now() ${where}`);
    await challenge(id);
    assert.ok(isPassword((await chat(id,email('secure')))));
  });

  it('explains organizer roles on phone, username, code and existing links, without account access', async () => {
    const id = base+12;
    const jwt = (await ok(login('staff'))).access_token;
    const issue = () => ok(rpc('create_telegram_link_code',jwt));
    await chat(id,'/start '+await issue());
    const code = await issue();
    const number = '+76'+base;
    const offset = calls.length;
    for (const [role,locale] of [['admin','ru'],['judge','en'],['staff','kz']]) {
      sql(`update profiles set phone='${number}', role='${role}' where id='${ids.staff}'`);
      const from = { id:id+1, username:'staff'+run, language_code:locale };
      const expected = messages[locale].organizer;
      assert.equal((await chat(id+1,'/start',{from})).text,expected);
      assert.equal((await chat(id+1,undefined,{from,contact:{user_id:id+1,phone_number:number}})).text,expected);
      assert.equal((await chat(id+1,'/start '+code,{from})).text,expected);
      for (const cmd of ['/start','/team','/password',email('staff')]) {
        assert.equal((await chat(id,cmd,{from:{...from,id}})).text,expected);
      }
      assert.deepEqual(JSON.parse(sql(`select telegram_account(${id})`)),{ organizer:true });
      assert.equal(sql(`select telegram_password(${id}) is null`),'t');
    }
    assert.ok(!calls.slice(offset).some(path=>path.includes('/auth/')));
    assert.ok((await ok(login('staff'))).access_token);
  });

  it('removes only phone links and their challenges when the phone changes', async () => {
    const id = base+1;
    const number = '+75'+base;
    const method = () => sql(`select method from telegram_links where telegram_id=${id}`);
    sql(`update profiles set phone=phone where id='${ids.member}'`);
    assert.equal(method(),'phone');
    sql(`update profiles set phone='${number}' where id='${ids.member}'`);
    assert.equal(method(),'');
    assert.equal((await chat(id,'/team')).text,messages.ru.denied);
    assert.equal((await chat(id,undefined,{contact:{user_id:id,phone_number:number}})).text,messages.ru.linked);
    await challenge(id);
    sql(`update profiles set phone='${phone}' where id in ('${ids.member}','${ids.other}')`);
    assert.equal(method(),'');
    assert.equal(sql(`select count(*) from telegram_auth_challenges where telegram_id=${id}`),'0');
    assert.equal(sql(`select method from telegram_links where profile_id='${ids.other}'`),'code');
  });

  it('recognizes form members by Telegram username and sends "all" announcements to every started chat', async () => {
    const team = sql(`select id from teams where captain_id='${ids.captain}'`);
    const twins = sql(`insert into teams(name,captain_id,created_at) values ('Twins ${run}','${ids.duplicate}','2026-12-20') returning id`);
    sql(`insert into team_expected_members(team_id,position,full_name,telegram) values
      ('${team}',2,'Form student','Form${run}'),('${team}',4,'Twin one','twin${run}'),('${twins}',2,'Twin two','TWIN${run}')`);
    const id = base+20;
    const twin = base+21;
    const from = { id, username: 'form'+run };
    const hello = await chat(id,'/start',{ from });
    assert.equal(hello.text, messages.ru.memberWelcome);
    assert.ok(hello.reply_markup.keyboard[0][0].request_contact);
    assert.equal((await chat(twin,'/start',{ from: { id: twin, username: 'twin'+run } })).text, messages.ru.start);
    for (const command of ['/password','/team']) assert.equal((await chat(id,command,{ from })).text, messages.ru.memberOnly);
    assert.equal((await chat(id,'Where is the schedule?',{ from })).text, messages.ru.sent);
    assert.equal(sent.at(-2).chat_id, group);
    assert.ok(sent.at(-2).text.startsWith(['Form student','Team '+run,messages.ru.formMember].join(' · ')));
    const announce = audience => ok(rpc('admin_create_announcement',admin,{ p_text: 'To '+audience, p_audience: audience }));
    const reached = aid => sql(`select telegram_id from telegram_deliveries where announcement_id='${aid}'
      and telegram_id in (${id},${twin}) order by 1`);
    assert.equal(reached(await announce('all')), [id,twin].join('\n'));
    for (const audience of ['captains','unpaid']) assert.equal(reached(await announce(audience)), '');
    const overview = await ok(rpc('admin_telegram_overview',admin));
    assert.ok(overview.chats >= 2 && overview.members >= 1 && overview.linked >= 1);
    sql(`delete from telegram_announcements where author='${ids.admin}' and body like 'To %'`);
  });

  it('a website reset link gives a password only to the Telegram linked to that account', async () => {
    const link = async name => ok(rpc('request_telegram_reset', anonKey, { p_email: email(name) }));
    const start = (id, code) => chat(id, '/start r' + code);
    const real = await ok(rpc('request_telegram_reset', anonKey, { p_email: '  ' + email('reset').toUpperCase() }));
    const fake = await link('nobody');
    for (const code of [real, fake]) assert.match(code, /^[0-9a-f]{32}$/);
    assert.equal(sql(`select profile_id from telegram_reset_codes where code_hash=extensions.digest('${real}','sha256')`), ids.reset);
    assert.equal(sql(`select count(*) from telegram_reset_codes where code_hash=extensions.digest('${fake}','sha256')`), '0');
    assert.ok((await rpc('request_telegram_reset', anonKey, { p_email: 'not-an-email' })).status >= 400);
    for (let i = 0; i < 20; i++) await link('nobody');

    // Not linked yet: the bot asks for the form phone, then issues the password right away.
    const id = base+30;
    const ask = await start(id, real);
    assert.equal(ask.text, messages.ru.resetPhone);
    assert.ok(ask.reply_markup.keyboard[0][0].request_contact);
    const issued = await chat(id, undefined, { contact: { user_id: id, phone_number: '+74' + base } });
    assert.ok(isPassword(issued) && issued.text.includes(email('reset')));
    assert.ok((await ok(login('reset', passwordOf(issued)))).access_token);
    assert.equal((await start(id, real)).text, messages.ru.resetExpired);
    assert.equal((await start(id, '0'.repeat(32))).text, messages.ru.resetExpired);
    const old = await link('reset');
    sql(`update telegram_reset_codes set expires_at=now() where code_hash=extensions.digest('${old}','sha256')`);
    assert.equal((await start(id, old)).text, messages.ru.resetExpired);

    // Linked: a fresh link for its own email works at once, within the shared daily limit.
    assert.ok(isPassword((await start(id, await link('reset')))));
    assert.ok(isPassword((await start(id, await link('reset')))));
    assert.equal((await start(id, await link('reset'))).text, messages.ru.limited);

    // An unknown email's link is unusable; another account's link changes nothing and counts as a wrong email.
    const offset = sent.length;
    assert.equal((await start(id, fake)).text, messages.ru.resetExpired);
    assert.equal((await start(id, await link('reset2'))).text, messages.ru.resetOther);
    assert.ok((await ok(login('reset2'))).access_token);
    assert.equal(sql(`select count(*) from telegram_auth_failures where profile_id='${ids.reset}'`), '1');
    for (let i = 0; i < 3; i++) assert.equal((await start(id, await link('reset2'))).text, messages.ru.resetOther);
    assert.equal((await start(id, await link('reset2'))).text, messages.ru.locked);
    assert.equal((await start(id, await link('reset'))).text, messages.ru.locked);
    const alerts = sent.slice(offset).filter(m => m.chat_id === group);
    assert.equal(alerts.length, 1);
    assert.match(alerts[0].text, /QA reset/);
    assert.ok(!sent.slice(offset).some(m => isPassword(m)));

    // Organizer accounts never receive a password through a link.
    const staffLink = await ok(rpc('request_telegram_reset', anonKey, { p_email: email('staff') }));
    assert.equal(sql(`select count(*) from telegram_reset_codes where code_hash=extensions.digest('${staffLink}','sha256')`), '0');
    assert.ok([messages.kz.organizer, messages.ru.organizer].includes((await start(base+12, staffLink)).text));

    // At most five live links per account; anonymous calls for unknown emails store nothing.
    for (let i = 0; i < 5; i++) await link('reset2');
    const flood = await rpc('request_telegram_reset', anonKey, { p_email: email('reset2') });
    assert.ok(flood.status >= 400 && /rate_limited/.test(flood.data.message));
    assert.equal(sql(`select count(*) from telegram_reset_codes where profile_id='${ids.reset2}'`), '5');
  });
});
