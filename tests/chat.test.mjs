import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const site = 'https://site.example';
const host = '127.0.0.1';

async function startServer(t, trustProxy = '0') {
  const probe = createServer();
  probe.listen(0, host);
  await once(probe, 'listening');
  const { port } = probe.address();
  await new Promise((resolve, reject) => probe.close((err) => err ? reject(err) : resolve()));

  const server = spawn(process.execPath, [fileURLToPath(new URL('../server.js', import.meta.url))], {
    env: {
      ...process.env, NODE_ENV: 'test', PORT: String(port), HOST: host,
      CHAT_ALLOWED_ORIGINS: site, TRUST_PROXY: trustProxy, GROQ_API_KEY: '',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(async () => {
    if (server.exitCode !== null || server.signalCode !== null) return;
    const closed = once(server, 'close');
    server.kill();
    await closed;
  });
  const [output] = await once(server.stdout, 'data', { signal: AbortSignal.timeout(5000) });
  assert.match(output.toString(), /Quatathon server listening/);
  return 'http://' + host + ':' + port;
}

function post(base, headers = {}) {
  return fetch(base + '/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ messages: [{ role: 'user', content: 'Hello' }] }),
  });
}

test('health check returns uncached JSON with CORS for the site', async (t) => {
  const base = await startServer(t);
  const res = await fetch(base + '/healthz', { headers: { Origin: site } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('Content-Type'), /application\/json/);
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), site);
  assert.equal(res.headers.get('Vary'), 'Origin');
  assert.deepEqual(await res.json(), { ok: true });
});

test('chat preflight permits only configured origins', async (t) => {
  const base = await startServer(t);
  function preflight(origin) {
    return fetch(base + '/api/chat', {
      method: 'OPTIONS',
      headers: {
        Origin: origin,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type',
      },
    });
  }
  const allowed = await preflight(site);
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get('Access-Control-Allow-Origin'), site);
  assert.equal(allowed.headers.get('Vary'), 'Origin');
  assert.equal(allowed.headers.get('Access-Control-Allow-Methods'), 'POST, OPTIONS');
  assert.equal(allowed.headers.get('Access-Control-Allow-Headers'), 'Content-Type');
  assert.equal(allowed.headers.get('Access-Control-Max-Age'), '600');

  const denied = await preflight('https://evil.example');
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get('Access-Control-Allow-Origin'), null);
});

test('POST preserves configuration errors with and without an Origin', async (t) => {
  const base = await startServer(t);
  for (const origin of [site, null]) {
    const res = await post(base, origin ? { Origin: origin } : {});
    assert.equal(res.status, 503);
    assert.match((await res.json()).error, /не настроен/);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), origin);
  }
});

for (const trustProxy of ['0', '1']) {
  test('the 21st POST is rate limited with TRUST_PROXY=' + trustProxy, async (t) => {
    const base = await startServer(t, trustProxy);
    for (let i = 1; i <= 21; i++) {
      const forwarded = trustProxy === '1' ? '192.0.2.1, 192.0.2.' + i : '192.0.2.' + i;
      const res = await post(base, { Origin: site, 'X-Forwarded-For': forwarded });
      if (i <= 20) {
        assert.equal(res.status, 503);
      } else {
        assert.equal(res.status, 429);
        assert.equal(res.headers.get('Access-Control-Allow-Origin'), site);
        const seconds = Number(res.headers.get('Retry-After'));
        assert.ok(Number.isInteger(seconds) && seconds > 0 && seconds <= 600);
      }
      await res.json();
    }
    if (trustProxy === '1') {
      const other = await post(base, { 'X-Forwarded-For': '192.0.2.2, 192.0.2.21' });
      assert.equal(other.status, 503);
    }
  });
}
