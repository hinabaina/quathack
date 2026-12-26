import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { deflateSync } from 'node:zlib';
import {
  checkLinks, countPdfPages, parsePdfLink, parseRepo, parseYoutubeId, safeUrl,
} from '../supabase/functions/check-submission/links.js';
import { createHandler } from '../supabase/functions/check-submission/handler.js';

// Unit tests of the check-submission Edge Function with a fake network.

const README = `# Project\n\n## Запуск\n\npip install -r requirements.txt\npython app.py\n\n${'Описание решения. '.repeat(15)}`;
const pdf = (pages) => `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Outlines 9 0 R >>\nendobj\n2 0 obj\n<< /Kids [3 0 R] /Count ${pages} /Type /Pages >>\nendobj\n9 0 obj\n<< /Type /Outlines /Count 77 >>\nendobj\n%%EOF`;
const bytes = (value) => new TextEncoder().encode(value);

/** routes: { 'https://…': [status, body, headers] }; everything else answers 404. */
function network(routes) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    const route = routes[url];
    if (route instanceof Error) throw route;
    const [status, body = '', headers = {}] = route || [404];
    return new Response([204, 301, 302].includes(status) ? null : body, { status, headers });
  };
  return { fetchImpl, calls };
}
const oembed = (id) => `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=' + id)}`;
const drive = 'https://drive.usercontent.google.com/download?export=download&confirm=t&id=FILE';
const GOOD = {
  'https://github.com/team/app': [200, '<html>'],
  'https://raw.githubusercontent.com/team/app/HEAD/README.md': [200, README],
  'https://raw.githubusercontent.com/team/app/HEAD/requirements.txt': [200, 'pandas'],
  [oembed('abcdefghijk')]: [200, '{}'],
  'https://www.youtube.com/watch?v=abcdefghijk': [200, '…"lengthSeconds":"170"…'],
  [drive]: [200, pdf(5)],
  'https://demo.example.com/': [200, 'ok'],
};
const LINKS = {
  repo_url: 'https://github.com/team/app',
  video_url: 'https://youtu.be/abcdefghijk?si=x',
  pdf_url: 'https://drive.google.com/file/d/FILE/view?usp=sharing',
  demo_url: 'https://demo.example.com/',
};
async function run(links, requirements = {}, routes = GOOD) {
  const { items } = await checkLinks(links, requirements, network(routes).fetchImpl);
  return Object.fromEntries(items.map((item) => [item.id, item.code || item.status]));
}

describe('check-submission: links', () => {
  it('reports a complete submission as ready', async () => {
    assert.deepEqual(await run(LINKS, { video_max_min: 3, pdf_max_pages: 5, repo_any: ['requirements.txt'] }), {
      repo_open: 'ok', repo_readme: 'ok', repo_run: 'ok', repo_files: 'ok',
      video_open: 'ok', video_length: 'ok', pdf_open: 'ok', pdf_pages: 'ok', demo_open: 'ok',
    });
  });

  it('requires a results file with the right columns', async () => {
    const must = { repo_all: [{ name: 'results.csv', columns: ['transaction_id', 'risk_score'] }] };
    const url = 'https://raw.githubusercontent.com/team/app/HEAD/results.csv';
    const answer = async (csv) => (await run(LINKS, must, csv === undefined ? GOOD : { ...GOOD, [url]: [200, csv] })).repo_required_0;
    assert.equal(await answer('transaction_id,risk_score\nT000001,4\n'), 'ok');
    assert.equal(await answer('\uFEFF"Transaction_ID";"risk_score"\r\nT000001;4\r\n'), 'ok');
    assert.equal(await answer('id,score\nT000001,4\n'), 'bad_columns');
    assert.equal(await answer(), 'no_file');
  });

  it('names every missing material', async () => {
    assert.deepEqual(await run({}), { repo_open: 'missing', video_open: 'missing', pdf_open: 'missing' });
    assert.equal((await run({}, { demo_required: true })).demo_open, 'missing');
  });

  it('applies the limits of the case', async () => {
    const result = await run(LINKS, { video_max_min: 2, pdf_max_pages: 4, repo_any: ['Dockerfile'], repo_data_folder: true }, {
      ...GOOD,
      'https://api.github.com/repos/team/app/git/trees/HEAD?recursive=1': [200, '{"tree":[{"path":"package.json"},{"path":"src/app.py"}]}'],
    });
    assert.equal(result.video_length, 'long_video');
    assert.equal(result.pdf_pages, 'long_pdf');
    assert.equal(result.repo_files, 'no_file');
    assert.equal(result.repo_data, 'no_data_folder');
    const withData = await run(LINKS, { repo_data_folder: true }, {
      ...GOOD,
      'https://api.github.com/repos/team/app/git/trees/HEAD?recursive=1': [200, '{"tree":[{"path":"benchmark/sentences.csv"}]}'],
    });
    assert.equal(withData.repo_data, 'ok');
  });

  it('finds closed and wrong links', async () => {
    const closed = await run(LINKS, {}, {
      [oembed('abcdefghijk')]: [401],
      [drive]: [302, '', { location: 'https://accounts.google.com/v3/signin/identifier' }],
      'https://accounts.google.com/v3/signin/identifier': [200, '<!DOCTYPE html>'],
    });
    assert.deepEqual(closed, { repo_open: 'closed_repo', video_open: 'closed_video', pdf_open: 'closed_pdf', demo_open: 'demo_silent' });

    const wrong = await run({
      repo_url: 'https://github.com/team', video_url: 'https://vimeo.com/1', pdf_url: 'https://drive.google.com/drive/folders/X',
    });
    assert.deepEqual(wrong, { repo_open: 'bad_repo', video_open: 'not_youtube', pdf_open: 'folder' });
    assert.equal((await run({ ...LINKS, pdf_url: 'https://demo.example.com/' })).pdf_open, 'not_pdf');
  });

  it('a Drive download quota is not reported as a closed file', async () => {
    const quota = [200, '<!DOCTYPE html><title>Google Drive - Quota exceeded</title>'];
    const viewer = (name) => ({ ...GOOD, [drive]: quota, 'https://drive.google.com/file/d/FILE/view': [200, `<meta property="og:title" content="${name}">`] });
    assert.equal((await run(LINKS, {}, viewer('Команда.pdf'))).pdf_open, 'ok');
    assert.equal((await run(LINKS, {}, viewer('photo.png'))).pdf_open, 'not_pdf');
    assert.equal((await run(LINKS, {}, { ...GOOD, [drive]: quota })).pdf_open, 'no_answer');
  });

  it('a service that does not answer is "unknown", never a failure of the team', async () => {
    const down = new Error('timeout');
    const { items } = await checkLinks(LINKS, {}, async () => { throw down; });
    assert.deepEqual([...new Set(items.filter((i) => i.id !== 'demo_open').map((i) => i.status))], ['unknown']);
  });

  it('warns about secrets in .env and a README without launch steps', async () => {
    const env = 'https://raw.githubusercontent.com/team/app/HEAD/.env';
    assert.equal((await run(LINKS, {}, { ...GOOD, [env]: [200, 'OPENAI_API_KEY=sk-1234567890abcdef'] })).repo_secrets, 'env_committed');
    assert.equal((await run(LINKS, {}, { ...GOOD, [env]: [200, 'PORT=3000\nAPI_KEY='] })).repo_secrets, undefined);
    const readme = 'https://raw.githubusercontent.com/team/app/HEAD/README.md';
    assert.equal((await run(LINKS, {}, { ...GOOD, [readme]: [200, 'Мой проект. '.repeat(40)] })).repo_run, 'no_run_steps');
    assert.equal((await run(LINKS, {}, { ...GOOD, [readme]: [404] })).repo_readme, 'no_readme');
  });

  it('never opens internal addresses, directly or through a redirect', async () => {
    for (const bad of ['http://a.kz', 'https://localhost/x', 'https://127.0.0.1/', 'https://[::1]/', 'https://10.0.0.1/', 'https://db.internal/', 'https://a.kz:5432/', 'https://user:pw@a.kz/', 'file:///etc/passwd', '']) {
      assert.equal(safeUrl(bad), null, bad);
    }
    const net = network({ 'https://demo.example.com/': [302, '', { location: 'http://169.254.169.254/latest' }] });
    await checkLinks({ demo_url: 'https://demo.example.com/' }, {}, net.fetchImpl);
    assert.deepEqual(net.calls, ['https://demo.example.com/']);
  });

  it('understands the usual forms of links', () => {
    assert.equal(parseRepo('https://github.com/team/app.git').page, 'https://github.com/team/app');
    assert.equal(parseRepo('https://www.github.com/team/app/tree/main/src').page, 'https://github.com/team/app');
    assert.equal(parseRepo('https://gitlab.com/group/sub/app/-/tree/main').page, 'https://gitlab.com/group/sub/app');
    for (const link of ['https://www.youtube.com/watch?v=abcdefghijk&t=5', 'https://m.youtube.com/watch?v=abcdefghijk', 'https://youtube.com/shorts/abcdefghijk', 'https://youtu.be/abcdefghijk']) {
      assert.equal(parseYoutubeId(link), 'abcdefghijk', link);
    }
    assert.equal(parseYoutubeId('https://www.youtube.com/@channel'), null);
    assert.equal(parsePdfLink('https://drive.google.com/open?id=FILE').file, drive);
    assert.equal(parsePdfLink('https://github.com/t/a/blob/main/docs/p.pdf').file, 'https://raw.githubusercontent.com/t/a/main/docs/p.pdf');
    assert.equal(parsePdfLink('https://docs.google.com/presentation/d/ID/edit').converted, true);
  });

  it('counts pages in plain and compressed PDFs', async () => {
    assert.equal(await countPdfPages(bytes(pdf(12))), 12);
    const packed = deflateSync(Buffer.from('<</Type/Catalog/Pages 2 0 R>><</Type/Pages/Kids[3 0 R]/Count 8>><</Type/Page/Parent 2 0 R>>'));
    const file = Buffer.concat([Buffer.from('%PDF-1.7\n5 0 obj\n<</Type/ObjStm/N 3/First 10/Filter/FlateDecode>>stream\r\n'), packed, Buffer.from('\r\nendstream\nendobj')]);
    assert.equal(await countPdfPages(new Uint8Array(file)), 8);
    assert.equal(await countPdfPages(bytes('%PDF-1.7 encrypted')), null);
  });
});

describe('check-submission: who may check what', () => {
  const TEAM = '11111111-1111-4111-8111-111111111111';
  // The service role may only call start_submission_check and write submission_checks.
  function server({ context = { team_id: TEAM, saved: LINKS, requirements: { pdf_max_pages: 7 } }, user = { id: 'u1' } } = {}) {
    const writes = [];
    const starts = [];
    const api = async (url, options = {}) => {
      const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
      if (url.endsWith('/auth/v1/user')) return user ? json(user) : json({}, 401);
      if (url.endsWith('/rest/v1/rpc/start_submission_check')) {
        starts.push(JSON.parse(options.body));
        return json(context);
      }
      if (url.includes('/rest/v1/submission_checks?')) {
        writes.push(JSON.parse(options.body));
        return new Response(null, { status: 204 });
      }
      throw new Error('unexpected ' + url);
    };
    const seen = [];
    const handle = createHandler({
      url: 'http://supabase', anonKey: 'anon', serviceKey: 'service', fetch: api,
      check: async (links, requirements) => { seen.push({ links, requirements }); return { items: [] }; },
    });
    const post = async (body) => {
      const res = await handle(new Request('http://f/', { method: 'POST', headers: { authorization: 'Bearer t' }, body: JSON.stringify(body) }));
      return { status: res.status, body: await res.json() };
    };
    return { handle, post, writes, seen, starts };
  }

  it('checks a draft with the limits of the case and does not store it', async () => {
    const s = server();
    const res = await s.post({ ...LINKS, demo_url: 'https://other.example.com/' });
    assert.equal(res.status, 200);
    assert.equal(res.body.stored, false);
    assert.deepEqual(s.seen[0].requirements, { pdf_max_pages: 7 });
    assert.equal(s.writes.length, 0);
  });

  it('stores the report of the saved submission', async () => {
    const s = server();
    assert.equal((await s.post(LINKS)).body.stored, true);
    assert.deepEqual(s.writes[0].links, LINKS);
  });

  it('an organizer checks the saved links of another team', async () => {
    const s = server();
    const res = await s.post({ team_id: TEAM, repo_url: 'https://github.com/other/links' });
    assert.equal(res.body.stored, true);
    assert.deepEqual(s.starts, [{ p_user_id: 'u1', p_team_id: TEAM }]);
    assert.deepEqual(s.seen[0].links, LINKS);
    assert.equal((await server().post({ team_id: "x' or 1=1" })).status, 403);
  });

  it('passes on every refusal of the database and refuses strangers', async () => {
    for (const [error, status] of [['not_allowed', 403], ['no_team', 403], ['no_submission', 404], ['too_soon', 429]]) {
      const s = server({ context: { error } });
      assert.deepEqual(await s.post(LINKS), { status, body: { error } });
      assert.equal(s.seen.length, 0);
    }
    assert.equal((await server({ user: null }).post(LINKS)).status, 401);
    const preflight = await server().handle(new Request('http://f/', { method: 'OPTIONS' }));
    assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
  });
});
