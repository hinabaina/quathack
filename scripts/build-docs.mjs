import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { RULE_LANGS, rulesContent, getOrganizerContacts } from '../src/i18n/rules.js';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const DOCS_PDF_DIR = path.join(ROOT_DIR, 'public', 'docs');
// The site font (public/fonts/quatathon-sans.woff2) is a variable font: Chrome embeds variable fonts in PDF
// as Type 3, and PDF viewers then cannot search or copy the text properly. The document uses the static
// macOS font Helvetica Neue instead (Cyrillic, all Kazakh letters and ₸); Chrome embeds a TrueType subset.
const PDF_FONT_STACK = '"Helvetica Neue", Arial, sans-serif';
const CHROME_PATH = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderCriteriaSection(doc) {
  const section = doc.sections.find((s) => s.criteriaRubric);
  const rubric = section?.criteriaRubric;
  if (!rubric) return '';
  // Criterion cards continue the clause numbering of the section.
  const firstIndex = section.clauses.length + 1;

  const summaryRows = rubric.items
    .map(
      (item) => `
      <tr>
        <td class="col-name">${escapeHtml(item.name)}</td>
        <td class="col-focus">${escapeHtml(item.focus)}</td>
        <td class="col-weight"><strong>${item.weight}</strong> ${escapeHtml(doc.ui.pointsUnit)} (${item.weight}%)</td>
      </tr>`,
    )
    .join('');

  const detailCards = rubric.items
    .map(
      (item, index) => `
      <div class="criterion-card">
        <div class="criterion-head">
          <div class="criterion-title-wrap">
            <span class="criterion-index">${escapeHtml(section.number)}.${firstIndex + index}</span>
            <h4>${escapeHtml(item.name)}</h4>
          </div>
          <span class="criterion-badge">${item.weight} ${escapeHtml(doc.ui.pointsUnit)} · ${item.weight}%</span>
        </div>

        <div class="criterion-subblock">
          <h5>${escapeHtml(doc.ui.assessLabel)}</h5>
          <ul class="bullet-list">
            ${item.assess.map((point) => `<li>${escapeHtml(point)}</li>`).join('')}
          </ul>
        </div>

        <div class="criterion-subblock">
          <h5>${escapeHtml(doc.ui.scaleLabel)}</h5>
          <table class="scale-table">
            <thead>
              <tr>
                <th>${escapeHtml(doc.ui.levelCol)}</th>
                <th>${escapeHtml(doc.ui.percentCol)}</th>
                <th>${escapeHtml(doc.ui.pointsCol)}</th>
                <th>${escapeHtml(doc.ui.descCol)}</th>
              </tr>
            </thead>
            <tbody>
              ${item.levels
                .map(
                  (lvl) => `
                <tr>
                  <td class="lvl-name">${escapeHtml(lvl.level)}</td>
                  <td class="lvl-share">${escapeHtml(lvl.share)}</td>
                  <td class="lvl-pts">${escapeHtml(lvl.points)}</td>
                  <td>${escapeHtml(lvl.desc)}</td>
                </tr>`,
                )
                .join('')}
            </tbody>
          </table>
        </div>

        <div class="examples-grid">
          <div class="example-box strong">
            <h5>${escapeHtml(doc.ui.strongLabel)}</h5>
            <p>${escapeHtml(item.strong)}</p>
          </div>
          <div class="example-box weak">
            <h5>${escapeHtml(doc.ui.weakLabel)}</h5>
            <p>${escapeHtml(item.weak)}</p>
          </div>
        </div>
      </div>`,
    )
    .join('');

  return `
    <p class="rubric-intro">${escapeHtml(rubric.intro)}</p>
    <table class="summary-table">
      <thead>
        <tr>
          <th>${escapeHtml(doc.ui.criterionCol)}</th>
          <th>${escapeHtml(doc.ui.summaryCol)}</th>
          <th>${escapeHtml(doc.ui.weightCol)}</th>
        </tr>
      </thead>
      <tbody>
        ${summaryRows}
      </tbody>
      <tfoot>
        <tr>
          <td colspan="2"><strong>${escapeHtml(doc.ui.totalLabel)}</strong></td>
          <td class="col-weight"><strong>${rubric.totalPoints} ${escapeHtml(doc.ui.pointsUnit)} (100%)</strong></td>
        </tr>
      </tfoot>
    </table>
    <div class="criteria-list">
      ${detailCards}
    </div>`;
}

function renderContactsSection(doc, lang) {
  const { organizers, contacts, channels } = getOrganizerContacts(lang);

  const directCards = contacts
    .map(
      (person) => `
      <div class="contact-card">
        <div class="contact-name">${escapeHtml(person.name)}</div>
        <div class="contact-line">${escapeHtml(doc.ui.emailLabel)}: ${escapeHtml(person.email)}</div>
        <div class="contact-line">${escapeHtml(doc.ui.phoneLabel)}: <span class="nowrap">${escapeHtml(person.phoneDisplay)}</span></div>
      </div>`,
    )
    .join('');

  const orgRows = organizers
    .map(
      (org) => `
      <li><strong>${escapeHtml(org.name)}</strong> — ${escapeHtml(org.role)}</li>`,
    )
    .join('');

  return `
    <div class="contacts-layout">
      <div class="contacts-group">
        <h4>${escapeHtml(doc.ui.contactsDirectHeading)}</h4>
        <div class="contacts-grid">
          ${directCards}
        </div>
      </div>
      <div class="contacts-split">
        <div class="contacts-box">
          <h4>${escapeHtml(doc.ui.contactsOrgHeading)}</h4>
          <ul class="bullet-list compact">
            ${orgRows}
          </ul>
        </div>
        <div class="contacts-box">
          <h4>${escapeHtml(doc.ui.channelsHeading)}</h4>
          <ul class="bullet-list compact">
            <li><strong>${escapeHtml(doc.ui.instagramLabel)}:</strong> ${escapeHtml(channels.instagramHandle)} (${escapeHtml(channels.instagramUrl)})</li>
            <li><strong>${escapeHtml(doc.ui.telegramLabel)}:</strong> ${escapeHtml(channels.telegramUrl)}</li>
          </ul>
        </div>
      </div>
    </div>`;
}

function buildHtml(lang) {
  const doc = rulesContent[lang];
  const tocItems = doc.sections
    .map(
      (sec) => `
      <li>
        <a href="#${escapeHtml(sec.id)}">
          <span class="toc-num">${escapeHtml(sec.number)}.</span>
          <span class="toc-title">${escapeHtml(sec.title)}</span>
        </a>
      </li>`,
    )
    .join('');

  const sectionsHtml = doc.sections
    .map((sec) => {
      const clausesHtml = sec.clauses
        .map(
          (clause) => `
          <div class="clause">
            <p class="clause-text"><span class="clause-num">${escapeHtml(clause.num)}.</span> ${escapeHtml(clause.text)}</p>
            ${
              clause.bullets
                ? `<ul class="bullet-list">${clause.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join('')}</ul>`
                : ''
            }
          </div>`,
        )
        .join('');

      const extraHtml = sec.criteriaRubric
        ? renderCriteriaSection(doc)
        : sec.hasContactsBlock
          ? renderContactsSection(doc, lang)
          : '';

      return `
        <section id="${escapeHtml(sec.id)}" class="reg-section">
          <h2 class="section-heading">
            <span class="section-num">${escapeHtml(sec.number)}</span>
            <span>${escapeHtml(sec.title)}</span>
          </h2>
          ${clausesHtml}
          ${extraHtml}
        </section>`;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="${escapeHtml(doc.htmlLang)}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(doc.pageTitle)}</title>
  <style>
    @page {
      size: A4;
      margin: 18mm 15mm 18mm 15mm;
    }

    :root {
      --purple: #6D28D9;
      --purple-deep: #5B21B6;
      --purple-soft: #EDE9FE;
      --purple-line: #DDD6FE;
      --ink: #0B0A10;
      --muted: #4A465C;
      --line: #DDD9EB;
      --tint: #F6F4FB;
      --strong-bg: #F3EFFD;
      --weak-bg: #F8F7FA;
    }

    * {
      box-sizing: border-box;
    }

    html, body {
      margin: 0;
      padding: 0;
      color: var(--ink);
      background: #FFFFFF;
      font-family: ${PDF_FONT_STACK};
      /* Ligature glyphs (ﬁ, ﬃ) break text search in PDF viewers. */
      font-variant-ligatures: none;
      font-size: 10.2pt;
      line-height: 1.5;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }

    .doc-shell {
      max-width: 100%;
      margin: 0 auto;
    }

    .title-banner {
      border: 1px solid var(--purple-line);
      border-top: 5px solid var(--purple);
      border-radius: 10px;
      background: linear-gradient(180deg, #FAF8FF 0%, #FFFFFF 100%);
      padding: 18px 20px 16px;
      margin-bottom: 16px;
      break-inside: avoid;
    }

    .brand-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 10px;
    }

    .brand-badge {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-weight: 800;
      font-size: 11pt;
      letter-spacing: 0.04em;
      color: var(--purple-deep);
    }

    .brand-bolt {
      width: 22px;
      height: 22px;
      border-radius: 6px;
      background: var(--purple);
      color: #FFFFFF;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }

    .kicker {
      font-size: 8.5pt;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: var(--purple);
      background: var(--purple-soft);
      padding: 3px 9px;
      border-radius: 999px;
    }

    h1.doc-title {
      margin: 0 0 8px;
      font-size: 17pt;
      line-height: 1.22;
      font-weight: 800;
      letter-spacing: -0.02em;
      color: var(--ink);
    }

    .doc-subtitle {
      margin: 0 0 12px;
      font-size: 9.8pt;
      color: var(--muted);
    }

    .meta-bar {
      display: flex;
      flex-wrap: wrap;
      gap: 10px 20px;
      padding-top: 10px;
      border-top: 1px solid var(--line);
      font-size: 8.8pt;
      color: var(--muted);
    }

    .meta-bar strong {
      color: var(--ink);
    }

    .toc-box {
      border: 1px solid var(--line);
      border-radius: 8px;
      background: var(--tint);
      padding: 12px 16px;
      margin-bottom: 18px;
      break-inside: avoid;
    }

    .toc-box h3 {
      margin: 0 0 8px;
      font-size: 9.5pt;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--purple-deep);
    }

    .toc-list {
      margin: 0;
      padding: 0;
      list-style: none;
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 4px 18px;
      font-size: 9.2pt;
    }

    .toc-list a {
      color: var(--ink);
      text-decoration: none;
      display: flex;
      gap: 6px;
    }

    .toc-num {
      color: var(--purple);
      font-weight: 700;
      min-width: 18px;
    }

    .reg-section {
      margin-bottom: 16px;
    }

    .section-heading {
      display: flex;
      align-items: center;
      gap: 9px;
      margin: 14px 0 8px;
      padding-bottom: 5px;
      border-bottom: 2px solid var(--purple-soft);
      font-size: 12.5pt;
      font-weight: 800;
      line-height: 1.25;
      color: var(--ink);
      break-after: avoid;
      page-break-after: avoid;
    }

    .section-num {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 22px;
      height: 22px;
      padding: 0 6px;
      border-radius: 6px;
      background: var(--purple);
      color: #FFFFFF;
      font-size: 9.5pt;
      font-weight: 800;
    }

    .clause {
      margin-bottom: 7px;
      break-inside: avoid;
    }

    .clause-text {
      margin: 0;
    }

    .clause-num {
      font-weight: 700;
      color: var(--purple-deep);
    }

    .bullet-list {
      margin: 5px 0 6px 18px;
      padding: 0;
    }

    .bullet-list li {
      margin-bottom: 3px;
    }

    .bullet-list.compact {
      margin-left: 16px;
      font-size: 9.2pt;
    }

    .rubric-intro {
      margin: 8px 0 8px;
      font-weight: 600;
      color: var(--ink);
      break-after: avoid;
    }

    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 12px;
      font-size: 9.1pt;
      break-inside: avoid;
    }

    th, td {
      border: 1px solid var(--line);
      padding: 6px 8px;
      text-align: left;
      vertical-align: top;
    }

    th {
      background: var(--tint);
      color: var(--purple-deep);
      font-weight: 700;
      font-size: 8.6pt;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }

    .summary-table tfoot td {
      background: var(--purple-soft);
      color: var(--ink);
    }

    .col-name {
      width: 30%;
      font-weight: 700;
    }

    .col-weight {
      width: 19%;
      white-space: nowrap;
      text-align: right;
    }

    .criteria-list {
      display: block;
    }

    .criterion-card {
      border: 1px solid var(--line);
      border-left: 4px solid var(--purple);
      border-radius: 8px;
      padding: 10px 12px;
      margin-bottom: 11px;
      background: #FFFFFF;
    }

    .criterion-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 6px;
      padding-bottom: 5px;
      border-bottom: 1px solid var(--line);
      break-after: avoid;
    }

    .criterion-title-wrap {
      display: flex;
      align-items: center;
      gap: 7px;
    }

    .criterion-index {
      font-size: 9pt;
      font-weight: 800;
      color: var(--purple);
    }

    .criterion-head h4 {
      margin: 0;
      font-size: 10.6pt;
      font-weight: 800;
      color: var(--ink);
    }

    .criterion-badge {
      font-size: 8.8pt;
      font-weight: 700;
      color: var(--purple-deep);
      background: var(--purple-soft);
      padding: 2px 8px;
      border-radius: 999px;
      white-space: nowrap;
    }

    .criterion-subblock {
      margin-bottom: 7px;
      break-inside: avoid;
    }

    .criterion-subblock h5 {
      margin: 0 0 4px;
      font-size: 8.8pt;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--muted);
    }

    .scale-table {
      margin-bottom: 4px;
      font-size: 8.6pt;
    }

    .scale-table th, .scale-table td {
      padding: 4px 6px;
    }

    .lvl-name {
      width: 21%;
      font-weight: 700;
    }

    .lvl-share {
      width: 10%;
      white-space: nowrap;
    }

    .lvl-pts {
      width: 11%;
      white-space: nowrap;
      font-weight: 700;
      color: var(--purple-deep);
    }

    .examples-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
      margin-top: 6px;
      break-inside: avoid;
    }

    .example-box {
      border-radius: 6px;
      padding: 7px 9px;
      font-size: 8.8pt;
      border: 1px solid var(--line);
    }

    .example-box.strong {
      background: var(--strong-bg);
      border-color: var(--purple-line);
    }

    .example-box.weak {
      background: var(--weak-bg);
    }

    .example-box h5 {
      margin: 0 0 3px;
      font-size: 8.2pt;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--purple-deep);
    }

    .example-box.weak h5 {
      color: var(--muted);
    }

    .example-box p {
      margin: 0;
    }

    .contacts-layout {
      margin-top: 8px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .contacts-group,
    .contacts-split {
      break-inside: avoid;
    }

    .nowrap {
      white-space: nowrap;
    }

    .contacts-group h4,
    .contacts-box h4 {
      margin: 0 0 6px;
      font-size: 9.2pt;
      font-weight: 700;
      color: var(--purple-deep);
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }

    .contacts-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 8px;
    }

    .contact-card {
      border: 1px solid var(--line);
      border-radius: 7px;
      padding: 8px 10px;
      background: var(--tint);
      font-size: 8.8pt;
    }

    .contact-name {
      font-weight: 800;
      margin-bottom: 3px;
      color: var(--ink);
    }

    .contact-line {
      color: var(--muted);
      word-break: break-word;
    }

    .contacts-split {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
    }

    .contacts-box {
      border: 1px solid var(--line);
      border-radius: 7px;
      padding: 8px 10px;
      background: #FFFFFF;
    }
  </style>
</head>
<body>
  <main class="doc-shell">
    <header class="title-banner">
      <div class="brand-row">
        <div class="brand-badge">
          <span class="brand-bolt" aria-hidden="true">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
              <path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" />
            </svg>
          </span>
          <span>${escapeHtml(doc.meta.brand)}</span>
        </div>
        <span class="kicker">${escapeHtml(doc.meta.kicker)}</span>
      </div>
      <h1 class="doc-title">${escapeHtml(doc.meta.title)}</h1>
      <p class="doc-subtitle">${escapeHtml(doc.meta.subtitle)}</p>
      <div class="meta-bar">
        <span><strong>${escapeHtml(doc.meta.versionLabel)}:</strong> ${escapeHtml(doc.meta.version)}</span>
        <span><strong>${escapeHtml(doc.meta.dateLabel)}:</strong> ${escapeHtml(doc.meta.effectiveDate)}</span>
        <span>${escapeHtml(doc.meta.timezoneNote)}</span>
      </div>
    </header>

    <nav class="toc-box" aria-label="${escapeHtml(doc.ui.tocTitle)}">
      <h3>${escapeHtml(doc.ui.tocTitle)}</h3>
      <ul class="toc-list">
        ${tocItems}
      </ul>
    </nav>

    ${sectionsHtml}
  </main>
</body>
</html>
`;
}

async function launchChrome(userDataDir) {
  const args = [
    '--headless=new',
    '--use-mock-keychain',
    '--password-store=basic',
    `--user-data-dir=${userDataDir}`,
    '--remote-debugging-port=0',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    'about:blank',
  ];

  const proc = spawn(CHROME_PATH, args, { stdio: ['ignore', 'pipe', 'pipe'] });

  const wsUrl = await new Promise((resolve, reject) => {
    let stderrBuf = '';
    const timeout = setTimeout(() => {
      proc.kill('SIGKILL');
      reject(new Error(`Timed out waiting for Chrome DevTools URL. Stderr:\n${stderrBuf}`));
    }, 15000);

    const onData = (chunk) => {
      stderrBuf += chunk.toString('utf8');
      const match = /DevTools listening on (ws:\/\/[^\s]+)/.exec(stderrBuf);
      if (match) {
        clearTimeout(timeout);
        resolve(match[1]);
      }
    };

    proc.stderr.on('data', onData);
    proc.on('error', (err) => {
      clearTimeout(timeout);
      reject(err);
    });
    proc.on('exit', (code) => {
      clearTimeout(timeout);
      reject(new Error(`Chrome exited early with code ${code}. Stderr:\n${stderrBuf}`));
    });
  });

  return { proc, wsUrl };
}

class CdpSession {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();

    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data.toString());
      if (msg.id) {
        const entry = this.pending.get(msg.id);
        if (entry) {
          this.pending.delete(msg.id);
          if (msg.error) {
            entry.reject(new Error(`${msg.error.message} (${msg.error.code})`));
          } else {
            entry.resolve(msg.result);
          }
        }
      } else if (msg.method) {
        const handlers = this.listeners.get(msg.method);
        if (handlers) {
          for (const handler of handlers) handler(msg.params || {});
        }
      }
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  waitForEvent(method, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.off(method, handler);
        reject(new Error(`Timed out waiting for ${method}`));
      }, timeoutMs);
      const handler = (params) => {
        clearTimeout(timer);
        this.off(method, handler);
        resolve(params);
      };
      this.on(method, handler);
    });
  }

  on(method, handler) {
    if (!this.listeners.has(method)) this.listeners.set(method, new Set());
    this.listeners.get(method).add(handler);
  }

  off(method, handler) {
    this.listeners.get(method)?.delete(handler);
  }
}

async function connectCdp(browserWsUrl) {
  const versionUrl = browserWsUrl.replace(/^ws:/, 'http:').replace(/\/devtools\/browser\/.*/, '/json/list');
  const res = await fetch(versionUrl);
  const targets = await res.json();
  const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
  if (!pageTarget?.webSocketDebuggerUrl) {
    throw new Error('No page target found in Chrome DevTools');
  }

  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  const cdp = new CdpSession(ws);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  return { cdp, ws };
}

async function renderPdf(cdp, htmlPath, pdfPath, doc) {
  const fileUrl = pathToFileURL(htmlPath).href;
  const loadPromise = cdp.waitForEvent('Page.loadEventFired');
  await cdp.send('Page.navigate', { url: fileUrl });
  await loadPromise;
  await cdp.send('Runtime.evaluate', {
    expression: 'document.fonts.ready.then(() => true)',
    awaitPromise: true,
  });

  const headerTemplate = `
    <div style="width:100%;padding:0 15mm;font-size:8px;font-family:${PDF_FONT_STACK.replaceAll('"', "'")};font-variant-ligatures:none;color:#4A465C;display:flex;justify-content:space-between;align-items:center;">
      <span>${escapeHtml(doc.meta.footerDoc)}</span>
      <span>${escapeHtml(doc.meta.versionLabel)} ${escapeHtml(doc.meta.version)} · ${escapeHtml(doc.meta.effectiveDate)}</span>
    </div>`;

  const footerTemplate = `
    <div style="width:100%;padding:0 15mm;font-size:8px;font-family:${PDF_FONT_STACK.replaceAll('"', "'")};font-variant-ligatures:none;color:#4A465C;display:flex;justify-content:space-between;align-items:center;">
      <span>${escapeHtml(doc.meta.timezoneNote)}</span>
      <span>${escapeHtml(doc.meta.pageLabel)} <span class="pageNumber"></span> ${escapeHtml(doc.meta.ofLabel)} <span class="totalPages"></span></span>
    </div>`;

  const { data } = await cdp.send('Page.printToPDF', {
    landscape: false,
    displayHeaderFooter: true,
    headerTemplate,
    footerTemplate,
    printBackground: true,
    paperWidth: 8.27,
    paperHeight: 11.69,
    marginTop: 0.72,
    marginBottom: 0.72,
    marginLeft: 0.58,
    marginRight: 0.58,
    preferCSSPageSize: false,
  });

  fs.writeFileSync(pdfPath, Buffer.from(data, 'base64'));
}

async function main() {
  if (!fs.existsSync(CHROME_PATH)) {
    throw new Error(`Google Chrome not found at ${CHROME_PATH}`);
  }

  fs.mkdirSync(DOCS_PDF_DIR, { recursive: true });

  // Intermediate HTML files and the Chrome profile live in a temporary folder that is removed at the end.
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quatathon-pdf-'));
  const userDataDir = path.join(workDir, 'chrome-profile');
  let chromeProc = null;
  let ws = null;

  try {
    const htmlPaths = {};
    for (const lang of RULE_LANGS) {
      const htmlPath = path.join(workDir, `regulations.${lang}.html`);
      fs.writeFileSync(htmlPath, buildHtml(lang), 'utf8');
      htmlPaths[lang] = htmlPath;
    }

    const launched = await launchChrome(userDataDir);
    chromeProc = launched.proc;
    const connected = await connectCdp(launched.wsUrl);
    ws = connected.ws;

    for (const lang of RULE_LANGS) {
      const pdfPath = path.join(DOCS_PDF_DIR, `quatathon-2027-regulations-${lang}.pdf`);
      await renderPdf(connected.cdp, htmlPaths[lang], pdfPath, rulesContent[lang]);
      const sizeKb = (fs.statSync(pdfPath).size / 1024).toFixed(1);
      console.log(`Generated PDF: ${path.relative(ROOT_DIR, pdfPath)} (${sizeKb} KB)`);
    }
  } finally {
    try {
      ws?.close();
    } catch {
      // ignore
    }
    if (chromeProc && chromeProc.exitCode === null && chromeProc.signalCode === null) {
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          chromeProc.kill('SIGKILL');
          resolve();
        }, 3000);
        chromeProc.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
        chromeProc.kill('SIGTERM');
      });
    }
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
