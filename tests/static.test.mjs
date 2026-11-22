import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const projectDir = path.resolve('.');
const distDir = path.join(projectDir, 'dist');
const distExists = fs.existsSync(distDir) && fs.existsSync(path.join(distDir, 'index.html'));

if (!distExists) {
  test('Static file serving (skipped)', (t) => {
    t.skip('Build output dist/ does not exist. Run npm run build first.');
  });
} else {
  let serverProcess;
  let port;
  const tempDbPath = path.join(
    os.tmpdir(),
    `test-static-reg-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`,
  );

  async function getFreePort() {
    return new Promise((resolve, reject) => {
      const srv = http.createServer();
      srv.listen(0, '127.0.0.1', () => {
        const allocatedPort = srv.address().port;
        srv.close((err) => (err ? reject(err) : resolve(allocatedPort)));
      });
    });
  }

  function makeRequest({ method = 'GET', pathname = '/', headers = {} }) {
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port,
          path: pathname,
          method,
          headers,
        },
        (res) => {
          const chunks = [];
          res.on('data', (chunk) => chunks.push(chunk));
          res.on('end', () => {
            const body = Buffer.concat(chunks);
            resolve({
              statusCode: res.statusCode,
              headers: res.headers,
              body,
            });
          });
        },
      );
      req.on('error', reject);
      req.end();
    });
  }

  test.before(async () => {
    port = await getFreePort();
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('server.js timed out waiting to listen'));
      }, 5000);

      serverProcess = spawn(process.execPath, [path.join(projectDir, 'server.js')], {
        env: {
          ...process.env,
          PORT: String(port),
          HOST: '127.0.0.1',
          REGISTRATIONS_DB_PATH: tempDbPath,
          NODE_ENV: 'test',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      serverProcess.stdout.on('data', (data) => {
        if (data.toString().includes('Quatathon server listening')) {
          clearTimeout(timer);
          resolve();
        }
      });

      serverProcess.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });

      serverProcess.on('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`server.js exited early with code ${code}`));
      });
    });
  });

  test.after(async () => {
    if (serverProcess && !serverProcess.killed) {
      serverProcess.kill('SIGTERM');
      await new Promise((resolve) => {
        serverProcess.on('exit', resolve);
        setTimeout(resolve, 1000);
      });
    }

    for (const ext of ['', '-wal', '-shm']) {
      try {
        fs.unlinkSync(`${tempDbPath}${ext}`);
      } catch {
        // Ignore cleanup errors
      }
    }
  });

  test('GET / with Accept-Encoding: br returns brotli compressed HTML', async () => {
    const res = await makeRequest({
      method: 'GET',
      pathname: '/',
      headers: { 'Accept-Encoding': 'br' },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['content-encoding'], 'br');
    assert.match(res.headers['vary'] || '', /Accept-Encoding/i);
    assert.equal(Number(res.headers['content-length']), res.body.length);

    const decompressed = zlib.brotliDecompressSync(res.body).toString('utf8');
    assert.match(decompressed, /<div id="root">/);
  });

  test('GET / with Accept-Encoding: gzip returns gzip compressed HTML', async () => {
    const res = await makeRequest({
      method: 'GET',
      pathname: '/',
      headers: { 'Accept-Encoding': 'gzip' },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['content-encoding'], 'gzip');
    assert.match(res.headers['vary'] || '', /Accept-Encoding/i);
    assert.equal(Number(res.headers['content-length']), res.body.length);

    const decompressed = zlib.gunzipSync(res.body).toString('utf8');
    assert.match(decompressed, /<div id="root">/);
  });

  test('GET / with no Accept-Encoding returns uncompressed plain HTML', async () => {
    const res = await makeRequest({
      method: 'GET',
      pathname: '/',
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['content-encoding'], undefined);
    assert.match(res.headers['vary'] || '', /Accept-Encoding/i);
    assert.equal(Number(res.headers['content-length']), res.body.length);

    const text = res.body.toString('utf8');
    assert.match(text, /<div id="root">/);
  });

  test('main JS asset with br compressed size is < 50% of original disk size', async () => {
    const indexHtml = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
    const match = indexHtml.match(/src="(\/assets\/[^"]+\.js)"/);
    assert.ok(match, 'Main JS script tag should be present in dist/index.html');

    const jsUrl = match[1];
    const diskPath = path.join(distDir, jsUrl.replace(/^\//, ''));
    const diskSize = fs.statSync(diskPath).size;

    const res = await makeRequest({
      method: 'GET',
      pathname: jsUrl,
      headers: { 'Accept-Encoding': 'br' },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['content-encoding'], 'br');
    assert.equal(Number(res.headers['content-length']), res.body.length);
    assert.ok(
      res.body.length < diskSize * 0.5,
      `Expected compressed size ${res.body.length} to be < 50% of original ${diskSize}`,
    );
  });

  test('HEAD / with br returns same content-encoding and content-length as GET, empty body', async () => {
    const getRes = await makeRequest({
      method: 'GET',
      pathname: '/',
      headers: { 'Accept-Encoding': 'br' },
    });

    const headRes = await makeRequest({
      method: 'HEAD',
      pathname: '/',
      headers: { 'Accept-Encoding': 'br' },
    });

    assert.equal(headRes.statusCode, 200);
    assert.equal(headRes.headers['content-encoding'], getRes.headers['content-encoding']);
    assert.equal(headRes.headers['content-length'], getRes.headers['content-length']);
    assert.equal(headRes.headers['content-type'], getRes.headers['content-type']);
    assert.equal(headRes.headers['vary'], getRes.headers['vary']);
    assert.equal(headRes.body.length, 0);
  });

  test('an image (/logo-64.png) has no content-encoding and is served uncompressed', async () => {
    const res = await makeRequest({
      method: 'GET',
      pathname: '/logo-64.png',
      headers: { 'Accept-Encoding': 'br, gzip' },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['content-encoding'], undefined);
    assert.equal(res.headers['vary'], undefined);
    assert.equal(res.headers['content-type'], 'image/png');

    const diskSize = fs.statSync(path.join(distDir, 'logo-64.png')).size;
    assert.equal(res.body.length, diskSize);
    assert.equal(Number(res.headers['content-length']), diskSize);
  });

  test('GET /some/client/route with Accept: text/html and br returns compressed index.html', async () => {
    const res = await makeRequest({
      method: 'GET',
      pathname: '/some/client/route',
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Encoding': 'br',
      },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['content-encoding'], 'br');
    assert.match(res.headers['vary'] || '', /Accept-Encoding/i);
    assert.equal(Number(res.headers['content-length']), res.body.length);

    const decompressed = zlib.brotliDecompressSync(res.body).toString('utf8');
    assert.match(decompressed, /<div id="root">/);
  });

  test('GET / with Accept-Encoding ignoring ;q=0 entries (e.g. gzip, br;q=0 chooses gzip)', async () => {
    const res = await makeRequest({
      method: 'GET',
      pathname: '/',
      headers: { 'Accept-Encoding': 'gzip, br;q=0' },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['content-encoding'], 'gzip');
    const decompressed = zlib.gunzipSync(res.body).toString('utf8');
    assert.match(decompressed, /<div id="root">/);
  });

  test('compressible file <= 1024 bytes is served uncompressed with Vary header', async () => {
    const files = fs.readdirSync(path.join(distDir, 'assets'));
    const smallJs = files.find((f) => {
      if (!f.endsWith('.js')) return false;
      const s = fs.statSync(path.join(distDir, 'assets', f));
      return s.size <= 1024;
    });

    if (smallJs) {
      const res = await makeRequest({
        method: 'GET',
        pathname: `/assets/${smallJs}`,
        headers: { 'Accept-Encoding': 'br' },
      });
      assert.equal(res.statusCode, 200);
      assert.equal(res.headers['content-encoding'], undefined);
      assert.match(res.headers['vary'] || '', /Accept-Encoding/i);
      const originalSize = fs.statSync(path.join(distDir, 'assets', smallJs)).size;
      assert.equal(res.body.length, originalSize);
    }
  });
}
