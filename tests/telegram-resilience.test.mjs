import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createBot } from '../supabase/functions/telegram-bot/bot.js';
import { messages } from '../supabase/functions/telegram-bot/messages.js';

const id = 777000111;
const group = -1234;
const start = { from: { id }, chat: { type: 'private', id }, message_id: 12, text: '/start' };
const secret = 'private-webhook-secret';
const blockedPath = '/rest/v1/telegram_links?telegram_id=eq.' + id;
const failure = (code, description, retry_after) => Response.json({
  ok: false, error_code: code, description, parameters: { retry_after },
}, { status: code });
const limited = seconds => failure(429, 'Too Many Requests', seconds);

function fixture(t, deliveries = [], failPath) {
  const sent = [], db = [], sleeps = [], logs = [];
  const seen = new Set();
  for (const level of ['warn', 'error']) t.mock.method(console, level, (...args) => logs.push(args));
  t.after(() => {
    assert.doesNotMatch(JSON.stringify(logs), /private-|api\.telegram|777000111|\/start|sensitive/);
  });

  const handle = createBot({
    url: 'https://db.invalid', serviceKey: 'private-service', anonKey: 'anon', token: 'private-token', secret, group,
    sleep: async ms => { sleeps.push(ms); },
    fetch: async (url, init) => {
      const body = init.body && JSON.parse(init.body);
      if (url.startsWith('https://api.telegram.org/')) {
        sent.push({ method: url.split('/').at(-1), ...body });
        const result = deliveries.shift();
        if (result instanceof Error) throw result;
        return result ?? Response.json({ ok: true, result: { message_id: sent.length } });
      }
      const path = url.slice('https://db.invalid'.length);
      db.push({ path, method: init.method, body, prefer: init.headers.Prefer });
      if (path === failPath) return new Response('sensitive DB failure', { status: 503 });
      if (path === '/rest/v1/telegram_updates') {
        if (seen.has(body.update_id)) return Response.json([]);
        seen.add(body.update_id);
        return Response.json([body]);
      }
      if (init.method === 'PATCH') return new Response(null, { status: 204 });
      if (path === '/rest/v1/rpc/telegram_account') return Response.json(null);
      if (path.startsWith('/rest/v1/telegram_questions?')) return Response.json([{ id: 1, telegram_id: id, lang: 'ru' }]);
      if (['/rest/v1/telegram_questions', '/rest/v1/telegram_replies'].includes(path)) return Response.json([{ id: 1 }]);
      throw new Error('Unexpected request');
    },
  });
  const post = (body, token = secret) => handle(new Request('http://localhost/telegram-bot', {
    method: 'POST', headers: { 'X-Telegram-Bot-Api-Secret-Token': token }, body,
  }));
  const webhook = async (message = start, update_id = 1) => {
    const res = await post(JSON.stringify({ update_id, message }));
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {});
  };
  return { post, webhook, db, sent, sleeps, logs };
}

for (const [code, reason] of [[400, 'Bad Request: chat not found'], [403, 'Forbidden: bot was blocked by the user']]) {
  it('acknowledges /start after Telegram ' + code + ' and marks only the recipient once', async t => {
    const { webhook, sent, db, logs } = fixture(t, [failure(code, reason)]);
    await webhook();
    await webhook();
    assert.deepEqual(sent.map(x => x.chat_id), [id]);
    assert.deepEqual(db.map(x => x.path), [
      '/rest/v1/telegram_updates', '/rest/v1/rpc/telegram_account', blockedPath, '/rest/v1/telegram_updates',
    ]);
    assert.equal(db[0].prefer, 'resolution=ignore-duplicates,return=representation');
    assert.equal(db[2].method, 'PATCH');
    assert.deepEqual(db[2].body, { blocked: true });
    assert.ok(logs.some(args => args.includes(code)));
  });
}

it('waits once for a short retry_after and retries the same message', async t => {
  const { webhook, sent, sleeps, logs } = fixture(t, [limited(2)]);
  await webhook();
  assert.deepEqual(sleeps, [2000]);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[1], sent[0]);
  assert.deepEqual(logs, []);
});

for (const [reason, responses, waits] of [
  ['repeated 429', [limited(3), limited(1)], [3000]],
  ['long retry_after', [limited(60)], []],
  ['missing retry_after', [limited()], []],
  ['network failure', [new TypeError('https://api.telegram.org/botprivate-token/sendMessage sensitive')], []],
  ['non-JSON upstream failure', [new Response('sensitive', { status: 502 })], []],
]) {
  it('acknowledges ' + reason + ' without a fallback to the same chat', async t => {
    const { webhook, sent, sleeps, db, logs } = fixture(t, responses);
    await webhook();
    assert.deepEqual(sleeps, waits);
    assert.equal(sent.length, waits.length + 1);
    assert.equal(db.some(x => x.method === 'PATCH'), false);
    assert.ok(logs.length);
  });
}

it('checks the secret before parsing and ignores unsupported updates', async t => {
  const { post, db, sent } = fixture(t);
  assert.equal((await post('{', 'wrong')).status, 403);
  for (const body of ['{', 'null', '[]']) assert.equal((await post(body)).status, 400);
  assert.equal((await post('{}')).status, 200);
  assert.deepEqual([db, sent], [[], []]);
});

it('keeps administrative broadcast failures visible to the caller', async () => {
  const handle = createBot({
    url: 'https://db.invalid', serviceKey: 'fake', anonKey: 'anon', token: 'fake', secret, group,
    fetch: async () => { throw new TypeError('offline'); },
  });
  const res = await handle(new Request('http://localhost/telegram-bot/broadcast', {
    method: 'POST', headers: { authorization: 'Bearer fake' }, body: '{}',
  }));
  assert.equal(res.status, 500);
});

for (const path of ['/rest/v1/telegram_updates', '/rest/v1/rpc/telegram_account', blockedPath]) {
  it('logs and acknowledges a database error at ' + path, async t => {
    const { webhook, logs, sent, db } = fixture(t, [failure(403, 'sensitive')], path);
    await webhook();
    assert.equal(db.at(-1).path, path);
    assert.equal(sent.length, path === blockedPath ? 1 : 0);
    assert.ok(logs.length >= (path === blockedPath ? 2 : 1));
  });
}

it('does not report a failed media copy to the group as sent or block the sender', async t => {
  const { webhook, sent, db } = fixture(t, [null, failure(400, 'sensitive')]);
  await webhook({ ...start, text: undefined, photo: [{}] });
  assert.deepEqual(sent.map(x => [x.method, x.chat_id]), [
    ['sendMessage', group], ['copyMessage', group], ['sendMessage', id],
  ]);
  assert.equal(sent.at(-1).text, messages.ru.error);
  assert.deepEqual(db.filter(x => x.method === 'PATCH').map(x => x.body), [{ group_message_id: 1 }]);
});

it('handles both an undelivered organizer reply and a failed notification to the group', async t => {
  const { webhook, sent, db, logs } = fixture(t, [failure(403, 'blocked'), failure(403, 'group unavailable')]);
  await webhook({
    from: { id: 5 }, chat: { id: group, type: 'group' }, message_id: 55,
    reply_to_message: { message_id: 10 }, photo: [{}],
  });
  assert.deepEqual(sent.map(x => [x.method, x.chat_id]), [['copyMessage', id], ['sendMessage', group]]);
  assert.deepEqual(db.filter(x => x.method === 'PATCH').map(x => x.path), [blockedPath]);
  assert.equal(logs.length, 2);
});
