import { AlertCircle, CheckCircle2, Circle, RefreshCw } from 'lucide-react';
import { fill, formatDateTime } from '../i18n/community';
import { checkState, sameLinks } from '../lib/cases';
import { visibleItems } from '../lib/submissionReport';

const RANK = { ok: 0, unknown: 1, warn: 2, fail: 3 };

const minutes = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

function itemText(item, ct) {
  const value = item.id === 'video_length' && item.value ? minutes(item.value) : item.value;
  return fill(item.code ? ct.codes[item.code] || ct.codes.no_answer : ct.ok[item.id.replace(/_\d+$/, '')], { value, limit: item.limit });
}

const itemsOf = (report, group) => (report?.items || []).filter((item) => item.id.startsWith(`${group}_`));
// A detail that could not be read (YouTube often hides the length from servers) stays a note:
// the row is "not checked" only when the material itself did not answer.
const worst = (items) => items
  .filter((item) => item.status !== 'unknown' || item.id.endsWith('_open'))
  .reduce((max, item) => (RANK[item.status] > RANK[max] ? item.status : max), 'ok');

function Issues({ items, ct }) {
  if (items.length === 0) return null;
  return (
    <ul className="qt-check-issues">
      {items.map((item) => <li key={item.id} className={`is-${item.status}`}>{itemText(item, ct)}</li>)}
    </ul>
  );
}

/** Checklist of everything a submission needs; link rows are filled in by the automatic check. */
export function SubmissionCheck({ ct, language, links, check, checking, failed, saved, facts, limits, demoRequired, onRun }) {
  const report = check && sameLinks(check.links, links) ? { items: visibleItems(check.report, links) } : null;
  const linkRow = (group, field, hint) => {
    const items = itemsOf(report, group);
    const state = !links[field] ? 'fail' : report ? worst(items) : 'wait';
    return { id: group, state, hint, issues: links[field] ? items.filter((item) => item.status !== 'ok') : [], done: items.filter((item) => item.status === 'ok') };
  };
  const demo = linkRow('demo', 'demo_url');
  const rows = [
    { id: 'team', state: facts.memberCount >= 2 && facts.memberCount <= 4 ? 'ok' : 'fail', hint: fill(ct.hints.teamCount, { n: facts.memberCount }) },
    { id: 'case', state: facts.hasCase ? 'ok' : 'fail' },
    linkRow('repo', 'repo_url'),
    linkRow('video', 'video_url', fill(ct.hints.videoLimit, { n: limits.video })),
    linkRow('pdf', 'pdf_url', fill(ct.hints.pdfLimit, { n: limits.pdf })),
    { id: 'description', state: facts.hasDescription ? 'ok' : 'fail' },
    { id: 'selfMade', state: facts.selfMade ? 'ok' : 'fail' },
    links.demo_url || demoRequired ? demo : { id: 'demo', state: 'optional' },
  ];
  const count = (state) => rows.filter((row) => row.state === state).length;

  let summary;
  if (checking) summary = ct.running;
  else if (check && !report && links.repo_url) summary = ct.stale;
  else if (count('fail')) summary = fill(ct.problems, { n: count('fail') });
  else if (count('wait')) summary = ct.waiting;
  else if (count('unknown')) summary = ct.partly;
  else if (!saved) summary = ct.readyUnsaved;
  else summary = count('warn') ? fill(ct.remarks, { n: count('warn') }) : ct.ready;
  const allGood = !checking && !count('fail') && !count('wait') && !count('unknown') && (report || !check);

  return (
    <div className="qt-portal-checklist" role="region" aria-label={ct.title}>
      <div className="qt-check-head">
        <div>
          <h2>{ct.title}</h2>
          <p className="qt-small-muted">{ct.desc}</p>
        </div>
        <button type="button" className="qt-btn-secondary" onClick={onRun} disabled={checking || !(links.repo_url || links.video_url || links.pdf_url)}>
          <RefreshCw size={15} className={checking ? 'qt-check-spin' : undefined} aria-hidden="true" />
          {ct.run}
        </button>
      </div>
      <p className="qt-check-summary" role="status">
        {allGood ? <CheckCircle2 size={18} color="#10B981" aria-hidden="true" /> : <AlertCircle size={18} aria-hidden="true" />}
        {summary}
        {report && !checking && <small>{fill(ct.checkedAt, { date: formatDateTime(check.checked_at, language) })}</small>}
      </p>
      {failed && !checking && <p className="qt-small-warn" role="alert">{ct.error}</p>}
      <ul className="qt-portal-checklist-list">
        {rows.map((row) => (
          <li key={row.id} data-row={row.id} data-state={row.state} className={`qt-portal-checklist-item ${row.state === 'ok' ? 'is-done' : `is-${row.state}`}`}>
            <div className="qt-portal-checklist-main">
              {row.state === 'ok' ? <CheckCircle2 size={18} className="qt-portal-checklist-icon" aria-hidden="true" />
                : ['fail', 'warn'].includes(row.state) ? <AlertCircle size={18} className="qt-portal-checklist-icon" aria-hidden="true" />
                  : <Circle size={18} className="qt-portal-checklist-icon" aria-hidden="true" />}
              <div>
                <span className="qt-portal-checklist-title">{ct.rows[row.id]}</span>
                {row.done?.length > 0
                  ? <span className="qt-portal-checklist-meta">{row.done.map((item) => itemText(item, ct)).join(' · ')}</span>
                  : row.hint && <span className="qt-portal-checklist-meta">{row.hint}</span>}
                {row.issues && <Issues items={row.issues} ct={ct} />}
              </div>
            </div>
            <span className="qt-portal-checklist-badge">{ct.states[row.state]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Compact result for the organizers' table. */
export function AdminCheck({ ct, language, submission, check, busy, onRun }) {
  const state = checkState(submission, check);
  const items = state === 'ready' || state === 'problems' ? visibleItems(check.report, check.links).filter((item) => item.status !== 'ok') : [];
  const label = {
    none: ct.admin.notChecked, stale: ct.admin.stale, ready: ct.check.ready,
    problems: fill(ct.check.problems, { n: items.filter((item) => item.status === 'fail').length }),
  }[state];
  const tone = { none: 'none', stale: 'pending', ready: 'confirmed', problems: 'rejected' }[state];
  return (
    <div className="qt-stack" data-check={state} style={{ gap: 8, marginTop: 8 }}>
      <div className="qt-team-meta">
        <span className={`qt-status-badge qt-status-${tone}`} title={check?.checked_at ? formatDateTime(check.checked_at, language) : undefined}>{label}</span>
        <button type="button" className="qt-btn-ghost-sm" onClick={onRun} disabled={busy}>
          <RefreshCw size={13} className={busy ? 'qt-check-spin' : undefined} aria-hidden="true" />
          {ct.admin.checkOne}
        </button>
      </div>
      <Issues items={items} ct={ct.check} />
    </div>
  );
}
