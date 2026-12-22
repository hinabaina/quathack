// HTTP side of the submission check: who is asking, which team, what to save.
import { checkLinks } from './links.js';

const LINK_FIELDS = ['repo_url', 'video_url', 'pdf_url', 'demo_url'];
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const ERROR_STATUS = { not_allowed: 403, no_team: 403, no_submission: 404, too_soon: 429 };

const pickLinks = (source) => Object.fromEntries(
  LINK_FIELDS.map((field) => [field, typeof source?.[field] === 'string' ? source[field].trim().slice(0, 2000) : '']),
);
const sameLinks = (a, b) => LINK_FIELDS.every((field) => a[field] === b[field]);

/**
 * POST { repo_url, video_url, pdf_url, demo_url }: a team member checks links, saved or not yet.
 * POST { team_id }: an organizer checks the saved submission of any team.
 * The report is stored only when it describes the links of the saved submission.
 */
export function createHandler({ url, anonKey, serviceKey, fetch: api = fetch, check = checkLinks }) {
  const reply = (status, body) => new Response(JSON.stringify(body), {
    status, headers: { ...CORS, 'Content-Type': 'application/json' },
  });

  async function rest(path, options = {}) {
    const response = await api(`${url}/rest/v1/${path}`, {
      ...options,
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json', ...options.headers },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`rest ${path.split('?')[0]} ${response.status}`);
    const body = await response.text();
    return body ? JSON.parse(body) : null;
  }

  return async function handle(request) {
    if (request.method === 'OPTIONS') return new Response('ok', { headers: CORS });
    if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' });
    try {
      const authorization = request.headers.get('authorization') || '';
      const auth = await api(`${url}/auth/v1/user`, {
        headers: { apikey: anonKey, Authorization: authorization }, signal: AbortSignal.timeout(8000),
      });
      const user = auth.ok ? await auth.json() : null;
      if (!user?.id) return reply(401, { error: 'not_authenticated' });

      const body = await request.json().catch(() => ({}));
      const foreign = body?.team_id;
      if (foreign && !/^[0-9a-f-]{36}$/i.test(foreign)) return reply(403, { error: 'not_allowed' });
      const context = await rest('rpc/start_submission_check', {
        method: 'POST', body: JSON.stringify({ p_user_id: user.id, p_team_id: foreign || null }),
      });
      if (context?.error) return reply(ERROR_STATUS[context.error] || 400, { error: context.error });
      const teamId = context.team_id;
      const saved = context.saved && pickLinks(context.saved);
      const links = foreign ? saved : pickLinks(body);

      const report = await check(links, context.requirements || {});
      const checkedAt = new Date().toISOString();
      const stored = Boolean(saved && sameLinks(saved, links));
      if (stored) {
        await rest(`submission_checks?team_id=eq.${teamId}`, {
          method: 'PATCH', headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({ links, report, checked_at: checkedAt }),
        });
      }
      return reply(200, { links, report, checked_at: checkedAt, stored });
    } catch (error) {
      console.error('check-submission', error?.message);
      return reply(500, { error: 'check_failed' });
    }
  };
}
