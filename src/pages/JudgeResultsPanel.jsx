import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, ChevronDown, ChevronUp, Download, RefreshCw, UserMinus, UserPlus } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { useCases } from '../hooks/useCases';
import { fill, judgeText } from '../i18n/judge';
import { caseText } from '../lib/cases';
import { downloadCsv } from '../lib/csv';
import {
  JUDGE_CASES,
  ROUNDS,
  adminInviteJudge,
  adminListJudges,
  adminResults,
  adminRoundScores,
  adminSetJudge,
  adminSetJudging,
  adminUnsetJudge,
  describeCriteria,
  getJudgingSettings,
  maxTotal,
  resultsCsvRows,
  sheetsCsvRows,
  submissionExtras,
  unequalJudging,
} from '../lib/judging';
import '../styles/judge.css';

const LOCALES = { ru: 'ru-RU', kz: 'kk-KZ', en: 'en-GB' };
const CASE_ORDER = ['case1', 'case2', 'case3', 'olzha', 'alur'];
const NO_CASE = '__none__';

const fmt = (v, locale) =>
  v === null || v === undefined ? '—' : Number(v).toLocaleString(locale, { maximumFractionDigits: 2 });

/**
 * Admin panel for jury results: ranking per stage and case, per-judge sheets, CSV export,
 * stage settings (open scoring, publish results) and jury assignment. Render it only for admins.
 */
export default function JudgeResultsPanel() {
  const { language } = useLanguage();
  const jt = judgeText[language] || judgeText.ru;
  const pt = jt.panel;
  const locale = LOCALES[language] || LOCALES.ru;

  const [round, setRound] = useState('online');
  const [caseFilter, setCaseFilter] = useState('all');
  const [tick, setTick] = useState(0);
  const [data, setData] = useState({ key: '', results: [], sheets: [], settings: null, judges: [], extras: {}, error: null });
  const [expanded, setExpanded] = useState({});
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState(null); // { kind: 'ok' | 'error', text }

  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [assignCase, setAssignCase] = useState('');

  const loadKey = `${round}:${tick}`;

  useEffect(() => {
    let active = true;
    (async () => {
      const [resultsRes, sheetsRes, settingsRes, judgesRes, extras] = await Promise.all([
        adminResults(round),
        adminRoundScores(round),
        getJudgingSettings(),
        adminListJudges(),
        submissionExtras(round),
      ]);
      if (!active) return;
      const firstError = resultsRes.error || sheetsRes.error || settingsRes.error || judgesRes.error;
      setData({
        key: `${round}:${tick}`,
        results: resultsRes.data || [],
        sheets: sheetsRes.data || [],
        settings: settingsRes.data || null,
        judges: judgesRes.data || [],
        extras,
        error: firstError ? firstError.code : null,
      });
    })();
    return () => {
      active = false;
    };
  }, [round, tick]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  const loading = data.key !== loadKey;
  const fresh = data.key.startsWith(`${round}:`) ? data : { results: [], sheets: [], settings: null, judges: [], extras: {}, error: null };
  const errorText = (code) => pt.errors[code] || jt.errors[code] || pt.errors.unknown;
  const caseName = useCallback((id) => (id ? jt.cases[id] || id : jt.caseNone), [jt]);
  const cases = useCases();
  // Online: the criteria of the case; final and teams without a case: the common scale.
  const criteriaOf = (caseId) => {
    const item = round === 'online' ? cases.byId(caseId) : null;
    return describeCriteria(item?.requirements?.criteria, caseText(item, language).text?.criteria, jt.criteria);
  };
  const roundSettings = fresh.settings?.[round] || { is_open: false, results_published: false };

  const caseOptions = useMemo(() => {
    const ids = new Set(fresh.results.map((r) => r.case_id ?? NO_CASE));
    return [...ids].sort((a, b) => {
      const ia = a === NO_CASE ? 99 : CASE_ORDER.indexOf(a) === -1 ? 50 : CASE_ORDER.indexOf(a);
      const ib = b === NO_CASE ? 99 : CASE_ORDER.indexOf(b) === -1 ? 50 : CASE_ORDER.indexOf(b);
      return ia - ib || String(a).localeCompare(String(b));
    });
  }, [fresh.results]);

  const activeCase = caseFilter === 'all' || caseOptions.includes(caseFilter) ? caseFilter : 'all';
  const visible = fresh.results.filter(
    (r) => activeCase === 'all' || (r.case_id ?? NO_CASE) === activeCase,
  );
  // Columns per criterion make sense only when every listed team is judged by the same scale.
  const scales = [...new Set(visible.map((r) => JSON.stringify(criteriaOf(r.case_id))))];
  const columns = scales.length === 1 ? JSON.parse(scales[0]) : [];
  const sheetsByTeam = useMemo(() => {
    const map = {};
    for (const s of fresh.sheets) (map[s.team_id] ||= []).push(s);
    return map;
  }, [fresh.sheets]);
  const missingJudges = useMemo(() => unequalJudging(fresh.results, fresh.sheets), [fresh.results, fresh.sheets]);
  const unequalCount = visible.filter((r) => missingJudges[r.team_id]).length;

  const csvLabels = {
    round: pt.round,
    case: pt.case,
    place: pt.place,
    team: pt.team,
    status: pt.status,
    count: pt.count,
    total: pt.total,
    judge: pt.judge,
    comment: pt.comment,
    updated: pt.updated,
    criteriaOf,
    caseName,
    roundName: (r) => jt.rounds[r] || r,
  };

  const exportResults = () => {
    const rows = visible.map((r) => ({ ...r, team_status: pt.teamStatuses[r.team_status] || r.team_status }));
    downloadCsv(`quatathon-results-${round}-${activeCase === 'all' ? 'all' : activeCase}.csv`, resultsCsvRows(round, rows, csvLabels));
  };

  const exportSheets = () => {
    const teamsById = Object.fromEntries(fresh.results.map((r) => [r.team_id, r]));
    const ids = new Set(visible.map((r) => r.team_id));
    const sheets = fresh.sheets.filter((s) => ids.has(s.team_id));
    downloadCsv(`quatathon-scores-${round}-${activeCase === 'all' ? 'all' : activeCase}.csv`, sheetsCsvRows(round, sheets, teamsById, csvLabels));
  };

  const runAction = async (name, action, okText) => {
    setBusy(name);
    setMessage(null);
    const { error } = await action();
    setBusy('');
    if (error) {
      setMessage({ kind: 'error', text: errorText(error.code) });
      return false;
    }
    if (okText) setMessage({ kind: 'ok', text: okText });
    reload();
    return true;
  };

  const toggleOpen = () =>
    runAction('open', () => adminSetJudging(round, { isOpen: !roundSettings.is_open }), null);

  const togglePublished = () => {
    if (!roundSettings.results_published && !window.confirm(pt.confirmPublish)) return;
    runAction('publish', () => adminSetJudging(round, { resultsPublished: !roundSettings.results_published }), null);
  };

  const invite = async (event) => {
    event.preventDefault();
    const value = email.trim();
    if (!value) return;
    setBusy('invite');
    setMessage(null);
    const { data: judge, error } = await adminInviteJudge({ email: value, fullName: fullName.trim(), caseId: assignCase });
    setBusy('');
    if (error) {
      setMessage({ kind: 'error', text: errorText(error.code) });
      return;
    }
    setMessage({
      kind: 'ok',
      text: fill(pt.assigned, {
        name: judge?.full_name || value,
        case: judge?.judge_case_id ? caseName(judge.judge_case_id) : pt.allCasesJudge,
      }),
    });
    setEmail('');
    setFullName('');
    setAssignCase('');
    reload();
  };

  const changeCase = (judge, caseId) =>
    runAction(
      `assign:${judge.id}`,
      () => adminSetJudge(judge.id, caseId || null),
      fill(pt.assigned, { name: judge.full_name, case: caseId ? caseName(caseId) : pt.allCasesJudge }),
    );

  const unassign = (judge) => {
    if (!window.confirm(fill(pt.confirmRemove, { name: judge.full_name }))) return;
    runAction(`remove:${judge.id}`, () => adminUnsetJudge(judge.id), fill(pt.removed, { name: judge.full_name }));
  };

  return (
    <div className="qt-judge qt-judge-panel">
      <div className="qt-judge-panel-head">
        <div>
          <h2 className="qt-portal-h2">{pt.title}</h2>
          <p className="qt-small-muted qt-judge-panel-sub">{pt.subtitle}</p>
        </div>
        <button type="button" className="qt-btn-secondary qt-btn-sm" onClick={reload} disabled={loading}>
          <RefreshCw size={15} aria-hidden="true" />
          {jt.reload}
        </button>
      </div>

      <div className="qt-judge-toolbar">
        <div className="qt-judge-rounds" role="group" aria-label={pt.round}>
          {ROUNDS.map((r) => (
            <button
              key={r}
              type="button"
              className={`qt-pill ${round === r ? 'is-active' : ''}`}
              aria-pressed={round === r}
              onClick={() => {
                setRound(r);
                setExpanded({});
              }}
            >
              {jt.rounds[r]}
            </button>
          ))}
        </div>
        {caseOptions.length > 0 && (
          <div className="qt-judge-rounds" role="group" aria-label={pt.caseFilter}>
            {['all', ...caseOptions].map((id) => (
              <button
                key={id}
                type="button"
                className={`qt-pill ${activeCase === id ? 'is-active' : ''}`}
                aria-pressed={activeCase === id}
                onClick={() => setCaseFilter(id)}
              >
                {id === 'all' ? pt.allCases : caseName(id === NO_CASE ? null : id)}
              </button>
            ))}
          </div>
        )}
      </div>

      <div aria-live="polite" role="status" className="qt-judge-live">
        {message?.kind === 'ok' && message.text}
      </div>
      {message?.kind === 'error' && (
        <div className="qt-alert qt-alert-error" role="alert">
          <AlertCircle size={18} aria-hidden="true" />
          <span>{message.text}</span>
        </div>
      )}

      {fresh.settings && (
        <section className="qt-judge-settings" aria-labelledby="judge-settings-title">
          <h3 id="judge-settings-title">
            {pt.settingsTitle}: {jt.rounds[round]}
          </h3>
          <div className="qt-judge-settings-row">
            <span className={`qt-judge-state ${roundSettings.is_open ? 'is-open' : 'is-closed'}`}>
              {roundSettings.is_open ? pt.judgingOpen : pt.judgingClosed}
            </span>
            <button type="button" className="qt-btn-secondary qt-btn-sm" onClick={toggleOpen} disabled={Boolean(busy)}>
              {roundSettings.is_open ? pt.closeJudging : pt.openJudging}
            </button>
          </div>
          <div className="qt-judge-settings-row">
            <span className={`qt-judge-state ${roundSettings.results_published ? 'is-open' : 'is-closed'}`}>
              {roundSettings.results_published ? pt.resultsPublished : pt.resultsHidden}
            </span>
            <button type="button" className="qt-btn-secondary qt-btn-sm" onClick={togglePublished} disabled={Boolean(busy)}>
              {roundSettings.results_published ? pt.unpublish : pt.publish}
            </button>
          </div>
        </section>
      )}

      {loading ? (
        <div className="qt-empty-state" role="status">
          <p>{jt.loading}</p>
        </div>
      ) : fresh.error ? (
        <div className="qt-alert qt-alert-error" role="alert">
          <AlertCircle size={18} aria-hidden="true" />
          <div className="qt-alert-row">
            <span>{errorText(fresh.error)}</span>
            <button type="button" className="qt-btn-ghost-sm" onClick={reload}>
              {jt.retry}
            </button>
          </div>
        </div>
      ) : visible.length === 0 ? (
        <div className="qt-empty-state">
          <p>{pt.empty}</p>
        </div>
      ) : (
        <>
          <div className="qt-judge-csv">
            <button type="button" className="qt-btn-secondary qt-btn-sm" onClick={exportResults}>
              <Download size={15} aria-hidden="true" />
              {pt.csvResults}
            </button>
            <button type="button" className="qt-btn-secondary qt-btn-sm" onClick={exportSheets} disabled={fresh.sheets.length === 0}>
              <Download size={15} aria-hidden="true" />
              {pt.csvSheets}
            </button>
          </div>
          {unequalCount > 0 && <p className="qt-judge-note" role="note">{fill(pt.unequal, { n: unequalCount })}</p>}
          <div className="qt-judge-table-wrap" role="region" aria-label={pt.title} tabIndex={0}>
            <table className="qt-judge-table">
              <thead>
                <tr>
                  <th scope="col">{pt.place}</th>
                  <th scope="col">{pt.team}</th>
                  <th scope="col">{pt.case}</th>
                  <th scope="col">{pt.count}</th>
                  {columns.map((c) => (
                    <th scope="col" key={c.id} title={c.name}>
                      <span className="qt-judge-th-name">{c.name}</span>
                      <span className="qt-judge-th-max">{c.bonus ? '+' : '/'}{c.max}</span>
                    </th>
                  ))}
                  <th scope="col">
                    {pt.total} <span className="qt-judge-th-max">/{maxTotal(columns.length ? columns : undefined)}</span>
                  </th>
                  <th scope="col">
                    <span className="qt-judge-sr">{pt.sheets}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => {
                  const sheets = sheetsByTeam[r.team_id] || [];
                  const isOpen = Boolean(expanded[r.team_id]);
                  const rowId = `judge-sheets-${r.team_id}`;
                  return (
                    <Fragment key={r.team_id}>
                      <tr className={r.place_in_case === 1 ? 'is-first' : ''}>
                        <td data-label={pt.place} className="qt-judge-place">
                          {r.place_in_case ?? '—'}
                        </td>
                        <th scope="row" data-label={pt.team}>
                          {r.team_name}
                          <span className="qt-judge-cell-sub">{pt.teamStatuses[r.team_status] || r.team_status}</span>
                          {fresh.extras[r.team_id]?.changed_after_deadline && <span className="qt-judge-cell-sub is-warning">{pt.changedAfter}</span>}
                          {fresh.extras[r.team_id]?.repo_unavailable && <span className="qt-judge-cell-sub is-warning">{pt.repoUnavailable}</span>}
                        </th>
                        <td data-label={pt.case}>{caseName(r.case_id)}</td>
                        <td data-label={pt.count}>
                          {r.scores_count}
                          {missingJudges[r.team_id] && (
                            <span className="qt-judge-cell-sub is-warning">{fill(pt.missingJudges, { names: missingJudges[r.team_id].join(', ') })}</span>
                          )}
                        </td>
                        {columns.map((c) => (
                          <td key={c.id} data-label={c.name} className="qt-tabular">
                            {fmt(r.averages?.[c.id], locale)}
                          </td>
                        ))}
                        <td data-label={pt.total} className="qt-tabular qt-judge-total-cell">
                          {fmt(r.total, locale)}
                        </td>
                        <td>
                          <button
                            type="button"
                            className="qt-btn-ghost-sm"
                            aria-expanded={isOpen}
                            aria-controls={rowId}
                            aria-label={fill(isOpen ? pt.hideSheets : pt.showSheets, { team: r.team_name })}
                            onClick={() => setExpanded((prev) => ({ ...prev, [r.team_id]: !prev[r.team_id] }))}
                          >
                            {isOpen ? <ChevronUp size={15} aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />}
                            {sheets.length}
                          </button>
                        </td>
                      </tr>
                      <tr id={rowId} className="qt-judge-sheets-row" hidden={!isOpen}>
                        <td colSpan={columns.length + 6}>
                          {sheets.length === 0 ? (
                            <p className="qt-small-muted">{pt.noSheets}</p>
                          ) : (
                            <ul className="qt-judge-sheets">
                              {sheets.map((s) => (
                                <li key={s.id}>
                                  <div className="qt-judge-sheet-head">
                                    <strong>{s.judge_name}</strong>
                                    <span className="qt-tabular">
                                      {s.total}/{maxTotal(criteriaOf(r.case_id))}
                                    </span>
                                  </div>
                                  <dl className="qt-judge-sheet-scores">
                                    {criteriaOf(r.case_id).map((c) => (
                                      <div key={c.id}>
                                        <dt>{c.name}</dt>
                                        <dd className="qt-tabular">
                                          {s.scores?.[c.id] ?? '—'}/{c.max}
                                        </dd>
                                      </div>
                                    ))}
                                  </dl>
                                  {s.comment && <p className="qt-judge-sheet-comment">{s.comment}</p>}
                                  <p className="qt-small-muted">
                                    {pt.updated}: {new Date(s.updated_at).toLocaleString(locale)}
                                  </p>
                                </li>
                              ))}
                            </ul>
                          )}
                        </td>
                      </tr>
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      <section className="qt-judge-judges" aria-labelledby="judge-judges-title">
        <h3 id="judge-judges-title">{pt.judgesTitle}</h3>
        {!loading && !fresh.error && fresh.judges.length === 0 && <p className="qt-small-muted">{pt.noJudges}</p>}
        {fresh.judges.length > 0 && (
          <ul className="qt-judge-judge-list">
            {fresh.judges.map((j) => {
              const selectId = `judge-case-${j.id}`;
              return (
                <li key={j.id}>
                  <div className="qt-judge-judge-info">
                    <strong>{j.full_name}</strong>
                    {j.email && <span className="qt-small-muted">{j.email}</span>}
                    <span className="qt-small-muted">
                      {fill(pt.scoresCount, { online: j.online_scores, final: j.final_scores })}
                    </span>
                  </div>
                  <div className="qt-judge-judge-actions">
                    <label htmlFor={selectId} className="qt-judge-sr">
                      {pt.judgeCase}: {j.full_name}
                    </label>
                    <select
                      id={selectId}
                      className="qt-inline-input"
                      value={j.judge_case_id || ''}
                      disabled={Boolean(busy)}
                      onChange={(e) => changeCase(j, e.target.value)}
                    >
                      <option value="">{pt.allCasesJudge}</option>
                      {JUDGE_CASES.map((c) => (
                        <option key={c} value={c}>
                          {caseName(c)}
                        </option>
                      ))}
                      {j.judge_case_id && !JUDGE_CASES.includes(j.judge_case_id) && (
                        <option value={j.judge_case_id}>{caseName(j.judge_case_id)}</option>
                      )}
                    </select>
                    <button
                      type="button"
                      className="qt-btn-danger-sm"
                      disabled={Boolean(busy)}
                      onClick={() => unassign(j)}
                      aria-label={`${pt.remove}: ${j.full_name}`}
                    >
                      <UserMinus size={15} aria-hidden="true" />
                      <span className="qt-judge-hide-sm">{pt.remove}</span>
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        <form className="qt-judge-assign" onSubmit={invite} aria-describedby="judge-assign-hint">
          <h4>{pt.assignTitle}</h4>
          <p id="judge-assign-hint" className="qt-small-muted qt-judge-assign-hint">
            {pt.assignHint}
          </p>
          <div className="qt-judge-assign-row">
            <label className="qt-field">
              <span>{pt.emailLabel}</span>
              <input
                type="email"
                autoComplete="off"
                maxLength={254}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </label>
            <label className="qt-field">
              <span>{pt.nameLabel}</span>
              <input
                type="text"
                autoComplete="off"
                maxLength={100}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
              />
            </label>
            <label className="qt-field">
              <span>{pt.judgeCase}</span>
              <select value={assignCase} onChange={(e) => setAssignCase(e.target.value)}>
                <option value="">{pt.allCasesJudge}</option>
                {JUDGE_CASES.map((c) => (
                  <option key={c} value={c}>
                    {caseName(c)}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className="qt-regbtn qt-regbtn-sm" disabled={Boolean(busy) || !email.trim()}>
              <UserPlus size={16} aria-hidden="true" />
              {pt.assign}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
