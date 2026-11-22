import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { brotliCompress, constants as zlibConstants, gzip } from 'node:zlib';
import { applyChatCors, createChatApiMiddleware } from './server/chatApi.js';

const projectDir = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(projectDir, 'dist');

async function loadLocalEnv() {
  try {
    const text = await readFile(path.join(projectDir, '.env'), 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (!match || match[1].startsWith('#') || process.env[match[1]] !== undefined) continue;

      let value = match[2];
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      process.env[match[1]] = value;
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

const contentTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

const COMPRESSIBLE_EXTENSIONS = new Set([
  '.html',
  '.js',
  '.css',
  '.svg',
  '.json',
  '.txt',
  '.map',
]);

const brotliCompressAsync = promisify(brotliCompress);
const gzipAsync = promisify(gzip);

const MAX_CACHE_BYTES = 50 * 1024 * 1024;
let currentCacheBytes = 0;
const compressionCache = new Map();
const inFlightCompression = new Map();

function parseAcceptEncoding(header) {
  const headerStr = Array.isArray(header) ? header.join(', ') : header;
  if (!headerStr || typeof headerStr !== 'string') return null;

  let brQ = null;
  let gzipQ = null;
  let starQ = null;

  for (const rawToken of headerStr.split(',')) {
    const trimmed = rawToken.trim();
    if (!trimmed) continue;

    const parts = trimmed.split(';');
    const encoding = parts[0].trim().toLowerCase();

    let q = 1;
    for (let i = 1; i < parts.length; i++) {
      const match = parts[i].trim().match(/^q\s*=\s*([0-9.]+)/i);
      if (match) {
        const val = parseFloat(match[1]);
        if (!Number.isNaN(val)) q = val;
      }
    }

    if (encoding === 'br') {
      brQ = q;
    } else if (encoding === 'gzip') {
      gzipQ = q;
    } else if (encoding === '*') {
      starQ = q;
    }
  }

  const brAllowed = brQ !== null ? brQ > 0 : starQ !== null && starQ > 0;
  if (brAllowed) return 'br';

  const gzipAllowed = gzipQ !== null ? gzipQ > 0 : starQ !== null && starQ > 0;
  if (gzipAllowed) return 'gzip';

  return null;
}

async function getCompressedBuffer(absolutePath, mtimeMs, size, encoding) {
  const cacheKey = `${absolutePath}:${mtimeMs}:${size}:${encoding}`;

  if (compressionCache.has(cacheKey)) {
    return compressionCache.get(cacheKey);
  }

  if (currentCacheBytes >= MAX_CACHE_BYTES) {
    return null;
  }

  let promise = inFlightCompression.get(cacheKey);
  if (!promise) {
    promise = (async () => {
      const raw = await readFile(absolutePath);
      if (encoding === 'br') {
        return brotliCompressAsync(raw, {
          params: {
            [zlibConstants.BROTLI_PARAM_QUALITY]: 11,
          },
        });
      }
      return gzipAsync(raw, {
        level: 9,
      });
    })();
    inFlightCompression.set(cacheKey, promise);
  }

  let compressed;
  try {
    compressed = await promise;
  } finally {
    inFlightCompression.delete(cacheKey);
  }

  if (compressionCache.has(cacheKey)) {
    return compressionCache.get(cacheKey);
  }

  if (currentCacheBytes + compressed.length > MAX_CACHE_BYTES) {
    return null;
  }

  compressionCache.set(cacheKey, compressed);
  currentCacheBytes += compressed.length;
  return compressed;
}

function sendText(res, status, message) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(message);
}

async function serveStatic(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return sendText(res, 405, 'Method not allowed');
  }

  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url || '/', 'http://localhost').pathname);
  } catch {
    return sendText(res, 400, 'Invalid URL');
  }

  const requestedPath = path.resolve(distDir, `.${pathname}`);
  if (requestedPath !== distDir && !requestedPath.startsWith(`${distDir}${path.sep}`)) {
    return sendText(res, 403, 'Forbidden');
  }

  let filePath = requestedPath;
  let fileInfo;
  try {
    fileInfo = await stat(filePath);
    if (fileInfo.isDirectory()) {
      filePath = path.join(filePath, 'index.html');
      fileInfo = await stat(filePath);
    }
  } catch {
    if (!pathname.startsWith('/assets/') && req.headers.accept?.includes('text/html')) {
      filePath = path.join(distDir, 'index.html');
      try {
        fileInfo = await stat(filePath);
      } catch {
        return sendText(res, 503, 'Build the site first with npm run build.');
      }
    } else {
      return sendText(res, 404, 'Not found');
    }
  }

  const extension = path.extname(filePath).toLowerCase();
  const isCompressible = COMPRESSIBLE_EXTENSIONS.has(extension);

  res.statusCode = 200;
  res.setHeader('Content-Type', contentTypes[extension] || 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader(
    'Cache-Control',
    pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
  );

  if (isCompressible) {
    res.setHeader('Vary', 'Accept-Encoding');
  }

  const absolutePath = path.resolve(filePath);
  const isUnderDist = absolutePath.startsWith(`${distDir}${path.sep}`);

  let compressedBuffer = null;
  let chosenEncoding = null;

  if (isCompressible && fileInfo.size > 1024 && isUnderDist) {
    chosenEncoding = parseAcceptEncoding(req.headers['accept-encoding']);
    if (chosenEncoding) {
      try {
        compressedBuffer = await getCompressedBuffer(
          absolutePath,
          fileInfo.mtimeMs,
          fileInfo.size,
          chosenEncoding,
        );
      } catch {
        if (!res.headersSent) sendText(res, 500, 'Unable to read file');
        return;
      }
    }
  }

  if (compressedBuffer && chosenEncoding) {
    res.setHeader('Content-Encoding', chosenEncoding);
    res.setHeader('Content-Length', compressedBuffer.length);
    if (req.method === 'HEAD') return res.end();
    return res.end(compressedBuffer);
  }

  res.setHeader('Content-Length', fileInfo.size);
  if (req.method === 'HEAD') return res.end();

  const stream = createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) sendText(res, 500, 'Unable to read file');
    else res.destroy();
  });
  stream.pipe(res);
}

if (process.env.NODE_ENV !== 'test') await loadLocalEnv();

const chatApiMiddleware = createChatApiMiddleware();
const server = createServer((req, res) => {
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

  if (req.method === 'GET' && req.url.split('?')[0] === '/healthz') {
    applyChatCors(req, res);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    return res.end(JSON.stringify({ ok: true }));
  }

  chatApiMiddleware(req, res, () => {
    serveStatic(req, res).catch(() => sendText(res, 500, 'Internal server error'));
  }).catch(() => sendText(res, 500, 'Internal server error'));
});

const port = Number(process.env.PORT) || 4173;
const host = process.env.HOST || (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1');
server.listen(port, host, () => {
  console.log(`Quatathon server listening on http://${host}:${port}`);
});
