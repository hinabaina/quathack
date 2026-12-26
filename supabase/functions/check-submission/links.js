// Opens the links of a submission and reports what is behind them. No Supabase here: only fetch.
//
// Each item: { id, status, code?, value?, limit? }.
//   ok      the requirement is met;
//   fail    a required material is missing or cannot be opened by the jury;
//   warn    worth fixing, but the material is there;
//   unknown the service did not answer in time or refused robots: the team checks it by hand.

const TIMEOUT_MS = 8000;
const MAX_REDIRECTS = 5;
const MAX_PDF_BYTES = 20 * 1024 * 1024;
const MAX_PAGE_BYTES = 3 * 1024 * 1024;
const USER_AGENT = 'Mozilla/5.0 (compatible; submission-link-check/1.0)';
const DEFAULTS = { video_max_min: 3, pdf_max_pages: 10 };

const README_NAMES = ['README.md', 'readme.md', 'Readme.md', 'README.MD', 'README', 'README.txt', 'README.rst'];
const RUN_WORDS = /запус|устано|install|\brun\b|\bstart\b|\bpip\b|\bnpm\b|docker|python|іске қос|орнат/i;
// NAME_TOKEN=value with a value long enough to be real, not a placeholder left empty.
const SECRET_LINE = /^\s*(export\s+)?\w*(key|token|secret|password|passwd)\w*\s*=\s*['"]?[^\s'"<>]{12,}/im;
const DATA_FILE = /(^|\/)[^/]*(bench|бенч|data|dataset|test|eval|corpus|корпус)[^/]*\/(.*\/)?[^/]+\.(csv|tsv|json|jsonl)$/i;

/** Only public https addresses: the function must not be used to reach internal hosts. */
export function safeUrl(value) {
  let url;
  try {
    url = new URL(String(value || '').trim());
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return null;
  if (!host.includes('.') || host.startsWith('[') || /^[\d.]+$/.test(host)) return null;
  if (/(^|\.)(localhost|local|internal|home|lan|test|invalid)$/.test(host)) return null;
  return url;
}

export function parseRepo(value) {
  const url = safeUrl(value);
  if (!url) return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const parts = url.pathname.split('/').filter(Boolean);
  if (host === 'github.com' && parts.length >= 2) {
    const path = `${parts[0]}/${parts[1].replace(/\.git$/i, '')}`;
    return {
      page: `https://github.com/${path}`,
      raw: (name) => `https://raw.githubusercontent.com/${path}/HEAD/${name}`,
      tree: `https://api.github.com/repos/${path}/git/trees/HEAD?recursive=1`,
      paths: (data) => data?.tree?.map((entry) => entry.path),
    };
  }
  if (host === 'gitlab.com' && parts.length >= 2) {
    const end = parts.indexOf('-');
    const path = (end > 0 ? parts.slice(0, end) : parts).join('/').replace(/\.git$/i, '');
    return {
      page: `https://gitlab.com/${path}`,
      raw: (name) => `https://gitlab.com/${path}/-/raw/HEAD/${name}`,
      tree: `https://gitlab.com/api/v4/projects/${encodeURIComponent(path)}/repository/tree?recursive=true&per_page=100`,
      paths: (data) => (Array.isArray(data) ? data.map((entry) => entry.path) : undefined),
    };
  }
  return null;
}

export function parseYoutubeId(value) {
  const url = safeUrl(value);
  if (!url) return null;
  const host = url.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
  const parts = url.pathname.split('/').filter(Boolean);
  let id = null;
  if (host === 'youtu.be') id = parts[0];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    id = ['shorts', 'live', 'embed', 'v'].includes(parts[0]) ? parts[1] : url.searchParams.get('v');
  }
  return /^[\w-]{11}$/.test(id || '') ? id : null;
}

/** Turns a link to a viewer page (Google Drive, Slides, Dropbox, GitHub) into a link to the file itself. */
export function parsePdfLink(value) {
  const url = safeUrl(value);
  if (!url) return null;
  const host = url.hostname.toLowerCase();
  if (host === 'drive.google.com') {
    if (/\/folders\//.test(url.pathname)) return { folder: true };
    const id = /\/d\/([\w-]+)/.exec(url.pathname)?.[1] || url.searchParams.get('id');
    if (id) return { file: `https://drive.usercontent.google.com/download?export=download&confirm=t&id=${encodeURIComponent(id)}`, viewer: `https://drive.google.com/file/d/${encodeURIComponent(id)}/view` };
  }
  const google = /^\/(presentation|document)\/d\/([\w-]+)/.exec(url.pathname);
  if (host === 'docs.google.com' && google && google[2] !== 'e') {
    const suffix = google[1] === 'presentation' ? 'export/pdf' : 'export?format=pdf';
    return { file: `https://docs.google.com/${google[1]}/d/${google[2]}/${suffix}`, converted: true };
  }
  if (/(^|\.)dropbox\.com$/.test(host)) {
    url.searchParams.set('dl', '1');
    return { file: url.href };
  }
  const blob = /^\/([^/]+)\/([^/]+)\/blob\/(.+)$/.exec(url.pathname);
  if (host === 'github.com' && blob) return { file: `https://raw.githubusercontent.com/${blob[1]}/${blob[2]}/${blob[3]}` };
  return { file: url.href };
}

async function readBytes(response, limit) {
  const chunks = [];
  let size = 0;
  if (response.body) {
    const reader = response.body.getReader();
    while (size < limit) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.length;
    }
    if (size >= limit) await reader.cancel().catch(() => {});
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return { bytes, truncated: size >= limit };
}

/** GET with checked redirects. Returns { status, url, bytes, truncated }; status 0 means no answer. */
async function open(fetchImpl, address, limit = 0) {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let current = address;
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const url = safeUrl(current);
      if (!url) return { status: 0, url: current };
      const response = await fetchImpl(url.href, {
        redirect: 'manual', signal, headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'en' },
      });
      const location = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && location) {
        await response.body?.cancel().catch(() => {});
        current = new URL(location, url).href;
        continue;
      }
      const content = limit ? await readBytes(response, limit) : {};
      if (!limit) await response.body?.cancel().catch(() => {});
      return { status: response.status, url: url.href, ...content };
    }
  } catch {
    // Timeout or network error: reported as "no answer".
  }
  return { status: 0, url: current };
}

const text = (bytes) => new TextDecoder().decode(bytes || new Uint8Array());
const isLogin = (address) => /(^|\.)accounts\.google\.com$|sign_in|\/login/.test(new URL(address).hostname + new URL(address).pathname);
const noAnswer = (status) => status === 0 || status === 429 || status >= 500;

async function checkRepo(fetchImpl, value, requirements) {
  if (!value) return [{ id: 'repo_open', status: 'fail', code: 'missing' }];
  const repo = parseRepo(value);
  if (!repo) return [{ id: 'repo_open', status: 'fail', code: 'bad_repo' }];

  const extraNames = Array.isArray(requirements.repo_any) ? requirements.repo_any : [];
  // Files every submission must have: [{ name, columns }], columns are expected in the first line of a CSV.
  const required = Array.isArray(requirements.repo_all) ? requirements.repo_all : [];
  const [page, env, tree, readmes, extras, musts] = await Promise.all([
    open(fetchImpl, repo.page),
    open(fetchImpl, repo.raw('.env'), 50_000),
    requirements.repo_data_folder ? open(fetchImpl, repo.tree, MAX_PAGE_BYTES) : null,
    Promise.all(README_NAMES.map((name) => open(fetchImpl, repo.raw(name), 200_000))),
    Promise.all(extraNames.map((name) => open(fetchImpl, repo.raw(name)))),
    Promise.all(required.map(({ name }) => open(fetchImpl, repo.raw(name), 200_000))),
  ]);

  const readme = readmes.find((r) => r.status === 200 && !isLogin(r.url));
  const pageOpen = page.status === 200 && !isLogin(page.url);
  if (!readme && !pageOpen) {
    return [noAnswer(page.status)
      ? { id: 'repo_open', status: 'unknown', code: 'no_answer' }
      : { id: 'repo_open', status: 'fail', code: 'closed_repo' }];
  }

  const items = [{ id: 'repo_open', status: 'ok' }];
  if (readme) {
    const body = text(readme.bytes).trim();
    items.push(body.length < 200
      ? { id: 'repo_readme', status: 'warn', code: 'short_readme' }
      : { id: 'repo_readme', status: 'ok' });
    items.push(RUN_WORDS.test(body)
      ? { id: 'repo_run', status: 'ok' }
      : { id: 'repo_run', status: 'warn', code: 'no_run_steps' });
  } else {
    items.push(readmes.some((r) => noAnswer(r.status))
      ? { id: 'repo_readme', status: 'unknown', code: 'no_answer' }
      : { id: 'repo_readme', status: 'fail', code: 'no_readme' });
  }
  if (extraNames.length) {
    const found = extras.some((r) => r.status === 200 && !isLogin(r.url));
    const silent = !found && extras.some((r) => noAnswer(r.status));
    items.push({
      id: 'repo_files', value: extraNames.join(', '), status: found ? 'ok' : silent ? 'unknown' : 'warn',
      ...(!found && { code: silent ? 'no_answer' : 'no_file' }),
    });
  }
  required.forEach(({ name, columns = [] }, index) => {
    const file = musts[index];
    const id = `repo_required_${index}`;
    if (file.status === 200 && !isLogin(file.url)) {
      const header = text(file.bytes).split(/\r?\n/, 1)[0].replace(/^\uFEFF/, '').split(/[,;\t]/).map((cell) => cell.trim().replace(/^"|"$/g, '').toLowerCase());
      const complete = columns.every((column) => header.includes(column));
      items.push({ id, value: complete ? name : `${name}: ${columns.join(', ')}`, status: complete ? 'ok' : 'fail', ...(!complete && { code: 'bad_columns' }) });
    } else {
      const silent = noAnswer(file.status);
      items.push({ id, value: name, status: silent ? 'unknown' : 'fail', code: silent ? 'no_answer' : 'no_file' });
    }
  });
  if (tree) {
    let paths;
    try {
      paths = tree.status === 200 ? repo.paths(JSON.parse(text(tree.bytes))) : undefined;
    } catch {
      paths = undefined;
    }
    if (!paths) items.push({ id: 'repo_data', status: 'unknown', code: 'no_answer' });
    else if (paths.some((path) => DATA_FILE.test(path))) items.push({ id: 'repo_data', status: 'ok' });
    else items.push({ id: 'repo_data', status: 'warn', code: 'no_data_folder' });
  }
  if (env.status === 200 && !isLogin(env.url) && SECRET_LINE.test(text(env.bytes))) items.push({ id: 'repo_secrets', status: 'fail', code: 'env_committed' });
  return items;
}

async function checkVideo(fetchImpl, value, requirements) {
  if (!value) return [{ id: 'video_open', status: 'fail', code: 'missing' }];
  const id = parseYoutubeId(value);
  if (!id) return [{ id: 'video_open', status: 'fail', code: 'not_youtube' }];
  const watch = `https://www.youtube.com/watch?v=${id}`;
  const [info, page] = await Promise.all([
    open(fetchImpl, `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watch)}`),
    open(fetchImpl, watch, MAX_PAGE_BYTES),
  ]);
  if (info.status !== 200) {
    if ([400, 404].includes(info.status)) return [{ id: 'video_open', status: 'fail', code: 'no_video' }];
    if ([401, 403].includes(info.status)) return [{ id: 'video_open', status: 'fail', code: 'closed_video' }];
    return [{ id: 'video_open', status: 'unknown', code: 'no_answer' }];
  }
  const items = [{ id: 'video_open', status: 'ok' }];
  const limit = Number(requirements.video_max_min);
  const seconds = Number(/"lengthSeconds":"(\d+)"/.exec(text(page.bytes))?.[1]);
  if (!seconds) items.push({ id: 'video_length', status: 'unknown', code: 'no_length', limit });
  else {
    // A few extra seconds are not worth an alarm.
    const long = seconds > limit * 60 + 5;
    items.push({ id: 'video_length', status: long ? 'warn' : 'ok', value: seconds, limit, ...(long && { code: 'long_video' }) });
  }
  return items;
}

async function inflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
  const reader = stream.getReader();
  let out = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      out += new TextDecoder('latin1').decode(value);
    }
  } catch {
    // Bytes after the end of the compressed data: what was read so far is enough.
  }
  return out;
}

/** Number of pages, or null when it cannot be read (encrypted or unusual files). */
export async function countPdfPages(bytes) {
  const raw = new TextDecoder('latin1').decode(bytes);
  const parts = [raw];
  // PDF 1.5+ may keep the page tree inside compressed object streams.
  const objectStream = /\/ObjStm\b[^]{0,400}?stream\r?\n/g;
  for (let match = objectStream.exec(raw); match && parts.length < 400; match = objectStream.exec(raw)) {
    const start = match.index + match[0].length;
    const end = raw.indexOf('endstream', start);
    if (end > start) parts.push(await inflate(bytes.subarray(start, end)));
  }
  let total = 0;
  let single = 0;
  for (const part of parts) {
    for (const { index } of part.matchAll(/\/Type\s*\/Pages\b/g)) {
      // The dictionary around this /Type: up to the neighbouring object on both sides.
      const start = Math.max(part.lastIndexOf('endobj', index), index ? part.lastIndexOf('/Type', index - 1) : 0, 0);
      const next = part.slice(index + 5).search(/endobj|\/Type\b/);
      const count = /\/Count\s+(\d+)/.exec(part.slice(start, next < 0 ? undefined : index + 5 + next));
      total = Math.max(total, Number(count?.[1] || 0));
    }
    single += (part.match(/\/Type\s*\/Page\b(?!s)/g) || []).length;
  }
  return total || single || null;
}

async function checkPdf(fetchImpl, value, requirements) {
  if (!value) return [{ id: 'pdf_open', status: 'fail', code: 'missing' }];
  const link = parsePdfLink(value);
  if (!link) return [{ id: 'pdf_open', status: 'fail', code: 'bad_link' }];
  if (link.folder) return [{ id: 'pdf_open', status: 'fail', code: 'folder' }];
  const file = await open(fetchImpl, link.file, MAX_PDF_BYTES);
  if (noAnswer(file.status)) return [{ id: 'pdf_open', status: 'unknown', code: 'no_answer' }];
  if (file.status !== 200 || isLogin(file.url)) {
    return [{ id: 'pdf_open', status: 'fail', code: [404, 410].includes(file.status) ? 'no_pdf' : 'closed_pdf' }];
  }
  const isPdf = text(file.bytes.subarray(0, 1024)).includes('%PDF-');
  if (!isPdf) {
    // Google Drive and Docs answer with a web page when the file is closed.
    const body = text(file.bytes.subarray(0, 20_000));
    const page = /^\s*<(!doctype|html)/i.test(body);
    const google = /(^|\.)(google|googleusercontent)\.com$/.test(new URL(file.url).hostname);
    // Google limits anonymous downloads. The file is open then (a closed one leads to the sign-in page),
    // and the viewer page still tells its name.
    if (page && google && link.viewer && /quota exceeded|too many users/i.test(body)) {
      const viewer = await open(fetchImpl, link.viewer, MAX_PAGE_BYTES);
      const html = viewer.status === 200 && !isLogin(viewer.url) ? text(viewer.bytes) : '';
      const name = /<meta property="og:title" content="([^"]*)"/.exec(html)?.[1];
      if (!name) return [{ id: 'pdf_open', status: 'unknown', code: 'no_answer' }];
      if (!/\.pdf$/i.test(name.trim()) && !html.includes('"application/pdf"')) return [{ id: 'pdf_open', status: 'fail', code: 'not_pdf' }];
      return [{ id: 'pdf_open', status: 'ok' }, { id: 'pdf_pages', status: 'unknown', code: 'no_pages', limit: Number(requirements.pdf_max_pages) }];
    }
    return [{ id: 'pdf_open', status: 'fail', code: page && google ? 'closed_pdf' : 'not_pdf' }];
  }
  const items = [link.converted ? { id: 'pdf_open', status: 'warn', code: 'google_doc' } : { id: 'pdf_open', status: 'ok' }];
  const limit = Number(requirements.pdf_max_pages);
  const pages = file.truncated ? null : await countPdfPages(file.bytes);
  if (!pages) items.push({ id: 'pdf_pages', status: 'unknown', code: 'no_pages', limit });
  else items.push({ id: 'pdf_pages', status: pages > limit ? 'warn' : 'ok', value: pages, limit, ...(pages > limit && { code: 'long_pdf' }) });
  return items;
}

async function checkDemo(fetchImpl, value, requirements) {
  if (!value) return requirements.demo_required ? [{ id: 'demo_open', status: 'fail', code: 'missing' }] : [];
  if (!safeUrl(value)) return [{ id: 'demo_open', status: 'warn', code: 'bad_link' }];
  const page = await open(fetchImpl, value);
  if (page.status >= 200 && page.status < 400) return [{ id: 'demo_open', status: 'ok' }];
  return [{ id: 'demo_open', status: 'warn', code: 'demo_silent' }];
}

/** links: { repo_url, video_url, pdf_url, demo_url }; requirements: public.cases.requirements. */
export async function checkLinks(links, requirements = {}, fetchImpl = fetch) {
  const rules = { ...DEFAULTS, ...requirements };
  const groups = await Promise.all([
    checkRepo(fetchImpl, links.repo_url, rules),
    checkVideo(fetchImpl, links.video_url, rules),
    checkPdf(fetchImpl, links.pdf_url, rules),
    checkDemo(fetchImpl, links.demo_url, requirements),
  ]);
  return { items: groups.flat() };
}
