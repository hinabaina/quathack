import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';
import { parseEnv } from 'node:util';
import fontkit from '@pdf-lib/fontkit';
import * as pdfLib from 'pdf-lib';
import { certificateText } from '../src/i18n/certificate.js';
import { finalDayText } from '../src/i18n/finalDay.js';
import { createHandler } from '../supabase/functions/certificate/handler.js';
import { LAYOUTS, buildCertificate } from '../supabase/functions/certificate/pdf.js';

// The certificate Edge Function with a fake network, and its SQL on the local Supabase stack.

// The smallest valid JPEG header: pdf-lib reads only the size from it.
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 1, 0, 1, 3, 1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);
const fontOf = (kind) => readFile(new URL(`../supabase/functions/certificate/fonts/${LAYOUTS[kind].font}`, import.meta.url));

/** The structure of a translation: keys and list lengths. */
const shape = (value) => (Array.isArray(value) ? value.map(shape)
  : typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shape(v)])) : typeof value);

it('certificate and final day texts have the same structure in all languages', () => {
  for (const text of [certificateText, finalDayText]) {
    for (const lang of ['kz', 'en']) assert.deepEqual(shape(text[lang]), shape(text.ru));
  }
  const times = (lang) => finalDayText[lang].rows.map(([time]) => time);
  for (const lang of ['kz', 'en']) assert.deepEqual(times(lang), times('ru'));
});

describe('certificate PDF', () => {
  for (const kind of Object.keys(LAYOUTS)) {
    it(`${kind}: fonts have every Kazakh letter and a long name stays on the line`, async () => {
      const font = await fontOf(kind);
      const letters = new Set(fontkit.create(font).characterSet);
      for (const ch of 'ӘәҒғҚқҢңӨөҰұҮүҺһІіЁё-’') assert.ok(letters.has(ch.codePointAt(0)), ch);

      const drawn = [];
      const spy = { ...pdfLib, PDFDocument: { create: async () => {
        const pdf = await pdfLib.PDFDocument.create();
        const addPage = pdf.addPage.bind(pdf);
        pdf.addPage = (size) => {
          const page = addPage(size);
          const drawText = page.drawText.bind(page);
          page.drawText = (text, options) => { drawn.push({ text, ...options, width: options.font.widthOfTextAtSize(text, options.size) }); drawText(text, options); };
          return page;
        };
        return pdf;
      } } };
      for (const name of ['Асель', 'Нұрмұхаммед '.repeat(5).trim()]) {
        const bytes = await buildCertificate({ pdfLib: spy, fontkit, kind, name, template: JPEG, font });
        assert.equal((await pdfLib.PDFDocument.load(bytes)).getPageCount(), 1);
      }
      const { left, width, size } = LAYOUTS[kind];
      assert.equal(drawn[0].size, size);
      assert.ok(drawn[1].size < size);
      for (const d of drawn) assert.ok(d.x >= left - 0.01 && d.x + d.width <= left + width + 0.01, JSON.stringify(d.x));
    });
  }
});

describe('certificate handler', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  function setup({ user = { id }, certificate = { kind: 'finalist', name: 'Асель' }, broken = '' } = {}) {
    const calls = [];
    const built = [];
    const api = async (url, options = {}) => {
      calls.push({ url, ...options });
      if (broken && url.includes(broken)) return new Response('no', { status: 500 });
      if (url.endsWith('/auth/v1/user')) return new Response(JSON.stringify(user), { status: user ? 200 : 401 });
      if (url.endsWith('/rpc/certificate_for')) return new Response(JSON.stringify(certificate));
      if (url.includes('/object/sign/')) return new Response(JSON.stringify({ signedURL: '/object/sign/certificates/x.pdf?token=t' }));
      return new Response('bytes');
    };
    const handle = createHandler({
      url: 'https://db', anonKey: 'anon', serviceKey: 'service', fetch: api,
      build: async (input) => { built.push(input); return new Uint8Array([1]); },
    });
    const send = async (method = 'POST') => {
      const response = await handle(new Request('https://fn', { method, headers: { Authorization: 'Bearer user' } }));
      return { status: response.status, body: await response.json() };
    };
    return { send, calls, built };
  }

  it('makes the certificate of the signed-in user and answers with a download link', async () => {
    const { send, calls, built } = setup();
    assert.deepEqual(await send(), {
      status: 200, body: { url: 'https://db/storage/v1/object/sign/certificates/x.pdf?token=t&download=QUATATHON-2027-Finalist-Certificate.pdf' },
    });
    assert.equal(built[0].name, 'Асель');
    assert.equal(calls[0].headers.Authorization, 'Bearer user');
    assert.deepEqual(JSON.parse(calls[1].body), { p_user_id: id });
    assert.ok(calls.some((c) => c.method === 'POST' && c.url === `https://db/storage/v1/object/certificates/issued/${id}.pdf`));
    const downloads = () => calls.filter((c) => c.url.includes('/templates/')).length;
    assert.equal(downloads(), 2);
    await send();
    assert.equal(downloads(), 2, 'templates are downloaded once');
  });

  it('refuses strangers, people without a certificate and other methods', async () => {
    assert.equal((await setup({ user: null }).send()).status, 401);
    const none = setup({ certificate: null });
    assert.deepEqual(await none.send(), { status: 403, body: { error: 'no_certificate' } });
    assert.equal(none.built.length, 0);
    assert.equal((await setup().send('GET')).status, 405);
  });

  it('reports a storage failure', async () => {
    assert.deepEqual(await setup({ broken: '/templates/' }).send(), { status: 500, body: { error: 'certificate_failed' } });
  });
});

async function localConfig() {
  try {
    const env = parseEnv(await readFile(new URL('../.work/local-supabase.env', import.meta.url), 'utf8'));
    assert.equal(env.VITE_SUPABASE_URL, 'http://127.0.0.1:54321');
    const health = await fetch(env.VITE_SUPABASE_URL + '/auth/v1/health', {
      headers: { apikey: env.VITE_SUPABASE_ANON_KEY }, signal: AbortSignal.timeout(3000),
    });
    return health.ok ? { api: env.VITE_SUPABASE_URL, key: env.VITE_SUPABASE_ANON_KEY } : { skip: 'Local Supabase is not healthy' };
  } catch (error) {
    if (error instanceof assert.AssertionError) throw error;
    return { skip: 'Local Supabase is not available' };
  }
}
const { api, key, skip } = await localConfig();
const run = randomUUID().slice(0, 8);
const password = 'Cert-' + randomUUID();
const psql = (query) => execFileSync('docker', [
  'exec', '-i', 'supabase_db_qt-supa', 'psql', '-U', 'postgres', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-tAc', query,
], { encoding: 'utf8' }).trim();
async function request(path, { body, token } = {}) {
  const r = await fetch(api + path, {
    method: body ? 'POST' : 'GET',
    headers: { apikey: key, 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    body: body && JSON.stringify(body),
  });
  return { status: r.status, data: await r.json().catch(() => null) };
}

describe('Who gets a certificate', { skip, concurrency: false }, () => {
  const people = {
    finalist: 'Бақыт  ильхан ӘДІЛҰЛЫ', judged: 'Асель Әбдіқадыр-Smith А.', unjudged: 'No Result',
  };
  const users = {};
  let published;
  const mine = (name) => request('/rest/v1/rpc/my_certificate', { body: {}, token: users[name].token });

  before(async () => {
    published = psql(`select results_published from public.judging_settings where round = 'online'`);
    psql(`update public.judging_settings set results_published = true where round = 'online'`);
    for (const [name, fullName] of Object.entries(people)) {
      const email = `qt-cert-${run}-${name}@example.kz`;
      const created = await request('/auth/v1/signup', { body: { email, password } });
      const id = created.data.id ?? created.data.user?.id;
      psql(`update auth.users set email_confirmed_at = now() where id = '${id}';
            insert into public.profiles (id, full_name, birth_date, phone, school_or_university, grade, role, participation, preferred_role, consent_at)
            values ('${id}', '${fullName}', '2010-06-01', '+77001234567', 'Test School', 10, 'captain', 'captain', 'backend', now());`);
      const team = psql(`insert into public.teams (name, case_id, captain_id) values ('CERT ${run} ${name}', 'case2', '${id}') returning id`);
      if (name !== 'unjudged') {
        psql(`insert into public.team_results (round, team_id, case_id, place, teams_count, total, scores, feedback)
              values ('online', '${team}', 'case2', 1, 2, 50, '{}', 'ok')`);
      }
      if (name === 'finalist') psql(`update public.teams set status = 'finalist' where id = '${team}'`);
      const session = await request('/auth/v1/token?grant_type=password', { body: { email, password } });
      users[name] = { id, token: session.data.access_token };
    }
  });
  after(() => {
    psql(`update public.judging_settings set results_published = ${published === 't'} where round = 'online';
          delete from public.teams where name like 'CERT ${run} %'; delete from auth.users where email like 'qt-cert-${run}-%'`);
  });

  it('gives the kind by the team and the name from the profile', async () => {
    assert.deepEqual((await mine('finalist')).data, { kind: 'finalist', name: 'Бақыт Ильхан Әділұлы' });
    assert.deepEqual((await mine('judged')).data, { kind: 'participant', name: 'Асель Әбдіқадыр-Smith А.' });
    assert.equal((await mine('unjudged')).data, null);
  });

  it('gives nothing before the results are published', async () => {
    psql(`update public.judging_settings set results_published = false where round = 'online'`);
    try {
      assert.equal((await mine('finalist')).data, null);
    } finally {
      psql(`update public.judging_settings set results_published = true where round = 'online'`);
    }
  });

  it('hides other people, the templates and the issued files', async () => {
    const { token } = users.judged;
    assert.ok((await request('/rest/v1/rpc/certificate_for', { body: { p_user_id: users.finalist.id }, token })).status >= 400);
    assert.ok((await request('/rest/v1/rpc/my_certificate', { body: {} })).status >= 400);
    assert.equal(psql(`select public from storage.buckets where id = 'certificates'`), 'f');
    assert.deepEqual((await request('/storage/v1/object/list/certificates', { body: { prefix: 'templates' }, token })).data, []);
    assert.ok((await request('/storage/v1/object/authenticated/certificates/templates/finalist.jpg', { token })).status >= 400);
  });
});
