// HTTP side of the certificates: who is asking, which certificate, a short link to the PDF.
import { LAYOUTS } from './pdf.js';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const FILE_NAMES = { finalist: 'QUATATHON-2027-Finalist-Certificate.pdf', participant: 'QUATATHON-2027-Certificate.pdf' };
const LINK_SECONDS = 600;

/**
 * POST with the user's token answers { url }: a signed link that downloads the certificate of this user.
 * The PDF is made again on every request, so a corrected name is on it at once.
 * build({ kind, name, template, font }) returns the bytes of the PDF.
 */
export function createHandler({ url, anonKey, serviceKey, build, fetch: api = fetch }) {
  const reply = (status, body) => new Response(JSON.stringify(body), {
    status, headers: { ...CORS, 'Content-Type': 'application/json' },
  });

  async function service(path, options = {}) {
    const response = await api(url + path, {
      ...options,
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json', ...options.headers },
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`${path.split('/').slice(0, 5).join('/')} ${response.status}`);
    return response;
  }

  // Templates and fonts do not change while the function is running.
  const assets = new Map();
  async function asset(name) {
    if (!assets.has(name)) {
      const response = await service(`/storage/v1/object/certificates/templates/${name}`);
      assets.set(name, new Uint8Array(await response.arrayBuffer()));
    }
    return assets.get(name);
  }

  return async function handle(request) {
    if (request.method === 'OPTIONS') return new Response('ok', { headers: CORS });
    if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' });
    try {
      const auth = await api(`${url}/auth/v1/user`, {
        headers: { apikey: anonKey, Authorization: request.headers.get('authorization') || '' }, signal: AbortSignal.timeout(8000),
      });
      const user = auth.ok ? await auth.json() : null;
      if (!user?.id) return reply(401, { error: 'not_authenticated' });

      const certificate = await (await service('/rest/v1/rpc/certificate_for', {
        method: 'POST', body: JSON.stringify({ p_user_id: user.id }),
      })).json();
      if (!certificate) return reply(403, { error: 'no_certificate' });

      const { kind, name } = certificate;
      const [template, font] = await Promise.all([asset(LAYOUTS[kind].template), asset(LAYOUTS[kind].font)]);
      const pdf = await build({ kind, name, template, font });
      const file = `certificates/issued/${user.id}.pdf`;
      await service(`/storage/v1/object/${file}`, {
        method: 'POST', body: pdf, headers: { 'Content-Type': 'application/pdf', 'x-upsert': 'true', 'cache-control': 'no-cache' },
      });
      const { signedURL } = await (await service(`/storage/v1/object/sign/${file}`, {
        method: 'POST', body: JSON.stringify({ expiresIn: LINK_SECONDS }),
      })).json();
      return reply(200, { url: `${url}/storage/v1${signedURL}&download=${FILE_NAMES[kind]}` });
    } catch (error) {
      console.error('certificate', error?.message);
      return reply(500, { error: 'certificate_failed' });
    }
  };
}
