import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, CheckCircle2, ExternalLink, RefreshCw, ShieldAlert } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useCases } from '../hooks/useCases';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { casesText } from '../i18n/cases';
import { fill, judgeText } from '../i18n/judge';
import { caseText, levelOf } from '../lib/cases';
import {
  COMMENT_MAX,
  ROUNDS,
  describeCriteria,
  getJudgingSettings,
  invalidCriteria,
  listJudgeTeams,
  maxTotal,
  saveScore,
  scoresFromRow,
  totalOf,
} from '../lib/judging';
import { CriterionLevels } from './CaseContent';
import { SubmissionPreview } from './SubmissionPreview';
import '../styles/portal.css';
import '../styles/judge.css';
import '../styles/cases.css';

const LOCALES = { ru: 'ru-RU', kz: 'kk-KZ', en: 'en-GB' };
const SAFE_URL = /^https:\/\//i;

// Unsaved drafts survive network errors and page reloads on this device.
const draftStorageKey = (userId, round, teamId) => `qt_judge_draft:${userId}:${round}:${teamId}`;

function readStoredDraft(userId, round, teamId) {
  try {
    const raw = localStorage.getItem(draftStorageKey(userId, round, teamId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || typeof parsed.scores !== 'object') return null;
    const scores = {};
    for (const [id, v] of Object.entries(parsed.scores || {})) scores[id] = v === null || v === '' ? null : Number(v);
    return { scores, comment: typeof parsed.comment === 'string' ? parsed.comment.slice(0, COMMENT_MAX) : '' };
  } catch {
    return null;
  }
}

function writeStoredDraft(userId, round, teamId, draft) {
  try {
    localStorage.setItem(
      draftStorageKey(userId, round, teamId),
      JSON.stringify({ scores: draft.scores, comment: draft.comment }),
    );
  } catch {
    // Storage may be unavailable (private mode); the in-memory draft is still kept.
  }
}

function clearStoredDraft(userId, round, teamId) {
  try {
    localStorage.removeItem(draftStorageKey(userId, round, teamId));
  } catch {
    // ignore storage access errors
  }
}

const sameDraft = (a, b) =>
  [...new Set([...Object.keys(a.scores), ...Object.keys(b.scores)])].every((id) => (a.scores[id] ?? null) === (b.scores[id] ?? null))
  && (a.comment || '') === (b.comment || '');

const savedDraftOf = (team) => ({ scores: scoresFromRow(team, team?.criteria || undefined), comment: team?.comment || '' });

export default function JudgePage() {
  const { language } = useLanguage();
  useDocumentTitle('judge');
  const jt = judgeText[language] || judgeText.ru;
  const { isConfigured, user, profile, loading: authLoading } = useAuth();
  const role = profile?.role;
  const allowed = role === 'judge' || role === 'admin';
  const userId = user?.id || null;
  const cases = useCases(Boolean(user) && allowed);

  const [round, setRound] = useState('online');
  const [tick, setTick] = useState(0);
  // Loaded data is keyed by user, round and reload tick, so stale rows are never shown for another round.
  const [loaded, setLoaded] = useState({ key: '', teams: [], settings: null, error: null });
  const [drafts, setDrafts] = useState({}); // `${round}:${teamId}` -> { scores, comment, restored }
  const [selectedId, setSelectedId] = useState(null);
  const [status, setStatus] = useState(null); // { key, kind: 'saving'|'saved'|'error', code, time }
  const headingRef = useRef(null);
  const focusOnSelectRef = useRef(false);

  const loadKey = userId && allowed ? `${userId}:${round}:${tick}` : '';

  useEffect(() => {
    if (!loadKey) return undefined;
    let active = true;
    (async () => {
      const [teamsRes, settingsRes] = await Promise.all([listJudgeTeams(round), getJudgingSettings()]);
      if (!active) return;
      const teams = teamsRes.data || [];
      setLoaded({
        key: loadKey,
        teams,
        settings: settingsRes.data || null,
        error: teamsRes.error ? teamsRes.error.code : null,
      });
      // Restore unsaved drafts from this device; drop ones identical to the saved sheet.
      const restored = {};
      for (const team of teams) {
        const stored = readStoredDraft(userId, round, team.team_id);
        // A draft made for another scale (the criteria of the case changed) cannot be continued.
        if (!stored || !Object.keys(stored.scores).every((id) => id in savedDraftOf(team).scores)) continue;
        if (sameDraft(stored, savedDraftOf(team))) {
          clearStoredDraft(userId, round, team.team_id);
        } else {
          restored[`${round}:${team.team_id}`] = { ...stored, restored: true };
        }
      }
      setDrafts((prev) => ({ ...restored, ...prev }));
    })();
    return () => {
      active = false;
    };
  }, [loadKey, round, userId]);

  const loading = Boolean(loadKey) && loaded.key !== loadKey;
  const current = loaded.key.startsWith(`${userId}:${round}:`) ? loaded : { teams: [], settings: null, error: null };
  const teams = current.teams;
  const isOpen = Boolean(current.settings?.[round]?.is_open);
  const selected = teams.find((t) => t.team_id === selectedId) || null;
  const { byId } = cases;
  const criteria = useMemo(
    () => (selected ? describeCriteria(selected.criteria, caseText(byId(selected.case_id), language).text?.criteria, jt.criteria) : []),
    [selected, byId, language, jt],
  );
  const draftKey = selected ? `${round}:${selected.team_id}` : '';
  const draft = (selected && drafts[draftKey]) || (selected ? savedDraftOf(selected) : null);
  const dirty = Boolean(selected && drafts[draftKey] && !sameDraft(drafts[draftKey], savedDraftOf(selected)));
  const doneCount = teams.filter((t) => t.total !== null && t.total !== undefined).length;
  const locale = LOCALES[language] || LOCALES.ru;
  const caseName = useCallback((id) => (id ? jt.cases[id] || id : jt.caseNone), [jt]);

  useEffect(() => {
    if (focusOnSelectRef.current && selected) {
      focusOnSelectRef.current = false;
      headingRef.current?.focus();
    }
  }, [selected]);

  const selectTeam = (teamId) => {
    focusOnSelectRef.current = true;
    setSelectedId(teamId);
  };

  const changeRound = (next) => {
    if (next === round) return;
    setRound(next);
    setSelectedId(null);
    setStatus(null);
  };

  const updateDraft = (patch) => {
    if (!selected) return;
    const base = drafts[draftKey] || savedDraftOf(selected);
    const next = { ...base, ...patch, scores: { ...base.scores, ...(patch.scores || {}) }, restored: false };
    setDrafts((prev) => ({ ...prev, [draftKey]: next }));
    writeStoredDraft(userId, round, selected.team_id, next);
    if (status?.key === draftKey && status.kind !== 'saving') setStatus(null);
  };

  const setScore = (criterion, raw) => {
    const value = raw === '' ? null : Math.round(Number(raw));
    updateDraft({ scores: { [criterion.id]: Number.isFinite(value) ? value : null } });
  };

  const handleSave = async (event) => {
    event.preventDefault();
    if (!selected || !draft || !isOpen) return;
    const key = draftKey;
    const teamId = selected.team_id;
    const bad = invalidCriteria(draft.scores, criteria);
    if (bad.length) {
      setStatus({ key, kind: 'error', code: 'invalid' });
      document.getElementById(`judge-${bad[0]}-number`)?.focus();
      return;
    }
    writeStoredDraft(userId, round, teamId, draft);
    setStatus({ key, kind: 'saving' });
    const { data, error } = await saveScore({ round, teamId, scores: draft.scores, comment: draft.comment });
    if (error) {
      setStatus({ key, kind: 'error', code: error.code });
      return;
    }
    clearStoredDraft(userId, round, teamId);
    setLoaded((prev) => ({
      ...prev,
      teams: prev.teams.map((t) =>
        t.team_id === teamId
          ? {
              ...t,
              scores: data?.scores ?? draft.scores,
              total: data?.total ?? totalOf(draft.scores, criteria),
              comment: data ? data.comment : draft.comment,
              scored_at: data?.updated_at ?? new Date().toISOString(),
            }
          : t,
      ),
    }));
    setDrafts((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setStatus({
      key,
      kind: 'saved',
      time: new Date().toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }),
    });
  };

  const nextUnscored = useMemo(() => {
    if (!selected) return null;
    const start = teams.findIndex((t) => t.team_id === selected.team_id);
    const ordered = [...teams.slice(start + 1), ...teams.slice(0, start)];
    return ordered.find((t) => t.total === null || t.total === undefined) || null;
  }, [teams, selected]);

  // --- Access states ---------------------------------------------------------
  const head = (
    <div className="qt-portal-head">
      <div>
        <div className="qt-card-tag">{jt.kicker}</div>
        <h1 className="qt-portal-h1">{jt.title}</h1>
      </div>
    </div>
  );

  if (authLoading) {
    return (
      <section className="qt-page qt-portal-shell qt-judge">
        <div className="qt-container">
          {head}
          <div className="qt-empty-state" role="status">
            <p>{jt.loading}</p>
          </div>
        </div>
      </section>
    );
  }

  if (!isConfigured || !user || !allowed) {
    const title = !isConfigured ? jt.deniedTitle : !user ? jt.signInTitle : jt.deniedTitle;
    const text = !isConfigured ? jt.notConfigured : !user ? jt.signInText : jt.deniedText;
    return (
      <section className="qt-page qt-portal-shell qt-judge">
        <div className="qt-page-narrow">
          {head}
          <div className="qt-portal-card">
            <div className="qt-alert qt-alert-error" role="alert">
              <ShieldAlert size={20} aria-hidden="true" />
              <div>
                <strong>{title}</strong>
                <div>{text}</div>
              </div>
            </div>
            <div className="qt-form-actions">
              <Link to="/" className="qt-btn-secondary">
                {jt.goHome}
              </Link>
              {isConfigured && !user && (
                <Link to="/login" className="qt-regbtn qt-regbtn-sm">
                  {jt.signIn}
                </Link>
              )}
            </div>
          </div>
        </div>
      </section>
    );
  }

  // --- Main view -------------------------------------------------------------
  const assignment =
    role === 'admin'
      ? jt.assignment.admin
      : profile?.judge_case_id
        ? fill(jt.assignment.one, { case: caseName(profile.judge_case_id) })
        : jt.assignment.all;
  const currentStatus = status && status.key === draftKey ? status : null;
  const total = draft ? totalOf(draft.scores, criteria) : null;
  const invalid = draft ? invalidCriteria(draft.scores, criteria) : [];
  const caseT = casesText[language] || casesText.ru;
  const errorText = (code) => (code === 'invalid' ? jt.invalid : jt.errors[code] || jt.errors.unknown);

  return (
    <section className="qt-page qt-portal-shell qt-judge">
      <div className="qt-container">
        <div className="qt-portal-head">
          <div>
            <div className="qt-card-tag">{jt.kicker}</div>
            <h1 className="qt-portal-h1">{jt.title}</h1>
            <p className="qt-portal-sub">{jt.subtitle}</p>
            <p className="qt-judge-assignment">{assignment}</p>
          </div>
          <div className="qt-portal-head-actions">
            <button
              type="button"
              className="qt-btn-secondary"
              onClick={() => setTick((n) => n + 1)}
              disabled={loading}
            >
              <RefreshCw size={16} aria-hidden="true" />
              {jt.reload}
            </button>
          </div>
        </div>

        <div className="qt-judge-toolbar">
          <div className="qt-judge-rounds" role="group" aria-label={jt.roundLabel}>
            {ROUNDS.map((r) => (
              <button
                key={r}
                type="button"
                className={`qt-pill ${round === r ? 'is-active' : ''}`}
                aria-pressed={round === r}
                onClick={() => changeRound(r)}
              >
                {jt.rounds[r]}
              </button>
            ))}
          </div>
          {!loading && !current.error && (
            <div className="qt-judge-progress">
              <span id="judge-progress-label">{fill(jt.progress, { done: doneCount, total: teams.length })}</span>
              <progress
                max={Math.max(teams.length, 1)}
                value={doneCount}
                aria-labelledby="judge-progress-label"
              />
            </div>
          )}
        </div>

        {!loading && current.settings && (
          <p className={`qt-judge-state ${isOpen ? 'is-open' : 'is-closed'}`}>
            {isOpen ? jt.open : jt.closed}
          </p>
        )}

        {loading ? (
          <div className="qt-empty-state" role="status">
            <p>{jt.loading}</p>
          </div>
        ) : current.error ? (
          <div className="qt-alert qt-alert-error" role="alert">
            <AlertCircle size={20} aria-hidden="true" />
            <div className="qt-alert-row">
              <span>{jt.errors[current.error] || jt.errors.unknown}</span>
              <button type="button" className="qt-btn-ghost-sm" onClick={() => setTick((n) => n + 1)}>
                {jt.retry}
              </button>
            </div>
          </div>
        ) : teams.length === 0 ? (
          <div className="qt-empty-state">
            <p>{jt.noTeams}</p>
          </div>
        ) : (
          <div className="qt-judge-layout">
            <nav className="qt-judge-list" aria-labelledby="judge-teams-title">
              <h2 id="judge-teams-title" className="qt-judge-list-title">
                {jt.teamsTitle}
              </h2>
              <ul>
                {teams.map((team) => {
                  const scored = team.total !== null && team.total !== undefined;
                  const hasDraft = Boolean(drafts[`${round}:${team.team_id}`]);
                  const isSelected = team.team_id === selectedId;
                  return (
                    <li key={team.team_id}>
                      <button
                        type="button"
                        className={`qt-judge-team-btn ${isSelected ? 'is-selected' : ''}`}
                        aria-current={isSelected ? 'true' : undefined}
                        onClick={() => selectTeam(team.team_id)}
                      >
                        <span className="qt-judge-team-name">{team.team_name}</span>
                        <span className="qt-judge-team-meta">{caseName(team.case_id)}</span>
                        <span className={`qt-judge-badge ${scored ? 'is-scored' : ''}`}>
                          {scored ? fill(jt.scored, { total: `${team.total}/${maxTotal(team.criteria || undefined)}` }) : jt.notScored}
                        </span>
                        {hasDraft && <span className="qt-judge-badge is-draft">{jt.draftBadge}</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </nav>

            <div className="qt-judge-detail">
              {!selected ? (
                <div className="qt-empty-state">
                  <p>{jt.selectHint}</p>
                </div>
              ) : (
                <article className="qt-portal-card qt-judge-card" aria-labelledby="judge-team-heading">
                  <h2 id="judge-team-heading" className="qt-judge-team-heading" tabIndex={-1} ref={headingRef}>
                    {selected.team_name}
                  </h2>
                  <p className="qt-judge-team-sub">
                    {caseName(selected.case_id)} · {fill(jt.members, { n: selected.member_count ?? 0 })}
                  </p>

                  <section className="qt-judge-submission" aria-labelledby="judge-submission-title">
                    <h3 id="judge-submission-title">{jt.submission}</h3>
                    {selected.repo_url || selected.video_url || selected.pdf_url ? (
                      <ul className="qt-judge-links">
                        {[
                          ['repo', selected.repo_url],
                          ['video', selected.video_url],
                          ['pdf', selected.pdf_url],
                          ['demo', selected.demo_url],
                          ['frozen', selected.frozen_url],
                        ]
                          .filter(([, url]) => url && SAFE_URL.test(url))
                          .map(([kind, url]) => (
                            <li key={kind}>
                              <a href={url} target="_blank" rel="noopener noreferrer">
                                <ExternalLink size={15} aria-hidden="true" />
                                {kind === 'frozen' ? jt.frozenCode : jt.links[kind]}
                                <span className="qt-judge-sr">{jt.newTab}</span>
                              </a>
                            </li>
                          ))}
                      </ul>
                    ) : (
                      <p className="qt-small-muted">{jt.noSubmission}</p>
                    )}
                    <SubmissionPreview key={selected.team_id} submission={selected} language={language} />
                    {(selected.changed_after_deadline || selected.repo_unavailable) && (
                      <p className="qt-judge-note" role="note">
                        {selected.changed_after_deadline ? jt.changedAfter : jt.repoUnavailable}
                      </p>
                    )}
                    {selected.description && (
                      <div className="qt-judge-description">
                        <h4>{jt.description}</h4>
                        <p>{selected.description}</p>
                      </div>
                    )}
                    {selected.data_sources && (
                      <div className="qt-judge-description">
                        <h4>{jt.dataSources}</h4>
                        <p>{selected.data_sources}</p>
                      </div>
                    )}
                  </section>

                  <form className="qt-judge-form" onSubmit={handleSave} noValidate aria-labelledby="judge-form-title">
                    <h3 id="judge-form-title">{jt.formTitle}</h3>
                    {drafts[draftKey]?.restored && (
                      <p className="qt-judge-note" role="status">
                        {jt.draftRestored}
                      </p>
                    )}
                    {!isOpen && <p className="qt-judge-note">{jt.closed}</p>}

                    {criteria.map((c) => {
                      const value = draft.scores[c.id] ?? null;
                      const level = levelOf(value, c.max);
                      const hintId = `judge-${c.id}-hint`;
                      const isBad = currentStatus?.code === 'invalid' && invalid.includes(c.id);
                      return (
                        <fieldset key={c.id} className="qt-judge-criterion" disabled={!isOpen}>
                          <legend>
                            <span>{c.name}</span>
                            <span className="qt-judge-max">
                              {fill(jt.pointsOf, { max: c.max })}{c.bonus && ` · ${caseT.bonusPoints}`}
                            </span>
                          </legend>
                          <div className="qt-judge-inputs">
                            <input
                              type="range"
                              id={`judge-${c.id}-range`}
                              min={0}
                              max={c.max}
                              step={1}
                              value={value ?? 0}
                              aria-label={c.name}
                              aria-describedby={hintId}
                              aria-valuetext={value === null ? '—' : `${value} / ${c.max}`}
                              className={value === null ? 'is-empty' : ''}
                              onChange={(e) => setScore(c, e.target.value)}
                            />
                            <input
                              type="number"
                              id={`judge-${c.id}-number`}
                              min={0}
                              max={c.max}
                              step={1}
                              inputMode="numeric"
                              value={value ?? ''}
                              aria-label={fill(jt.pointsInput, { name: c.name, max: c.max })}
                              aria-invalid={isBad || undefined}
                              onChange={(e) => setScore(c, e.target.value)}
                            />
                          </div>
                          <details className="qt-judge-hints">
                            <summary>{jt.whatAssessed}</summary>
                            <ul id={hintId}>
                              {c.hints.map((h) => (
                                <li key={h}>{h}</li>
                              ))}
                            </ul>
                            {c.levels.length > 0 && <CriterionLevels item={c} ct={caseT} active={level} />}
                          </details>
                          {c.levels.length > 0 && level >= 0 && (
                            <p className="qt-judge-level"><strong>{caseT.levels[level]}.</strong> {c.levels[level]}</p>
                          )}
                        </fieldset>
                      );
                    })}

                    <div className="qt-judge-total">
                      <span>{jt.total}</span>
                      <output htmlFor={criteria.map((c) => `judge-${c.id}-number`).join(' ')}>
                        <strong>{total ?? '—'}</strong> / {maxTotal(criteria)}
                      </output>
                    </div>

                    <label className="qt-field">
                      <span className="qt-field-head">
                        <span>{jt.comment}</span>
                        <span className="qt-counter" aria-hidden="true">
                          {(draft.comment || '').length}/{COMMENT_MAX}
                        </span>
                      </span>
                      <textarea
                        rows={4}
                        maxLength={COMMENT_MAX}
                        value={draft.comment || ''}
                        disabled={!isOpen}
                        aria-describedby="judge-comment-hint"
                        onChange={(e) => updateDraft({ comment: e.target.value })}
                      />
                      <span id="judge-comment-hint" className="qt-small-muted">
                        {jt.commentHint}
                      </span>
                    </label>

                    <div aria-live="polite" role="status" className="qt-judge-live">
                      {currentStatus?.kind === 'saving' && jt.saving}
                      {currentStatus?.kind === 'saved' && (
                        <span className="qt-judge-saved">
                          <CheckCircle2 size={16} aria-hidden="true" />
                          {fill(jt.saved, { time: currentStatus.time })}
                        </span>
                      )}
                    </div>
                    {currentStatus?.kind === 'error' && (
                      <div className="qt-alert qt-alert-error" role="alert">
                        <AlertCircle size={18} aria-hidden="true" />
                        <span>{errorText(currentStatus.code)}</span>
                      </div>
                    )}
                    {!currentStatus && selected.scored_at && !dirty && (
                      <p className="qt-small-muted">
                        {fill(jt.savedAt, { time: new Date(selected.scored_at).toLocaleString(locale) })}
                      </p>
                    )}

                    <div className="qt-form-actions qt-judge-actions">
                      <button
                        type="submit"
                        className="qt-regbtn qt-regbtn-sm"
                        disabled={!isOpen || currentStatus?.kind === 'saving'}
                      >
                        {currentStatus?.kind === 'saving' ? jt.saving : jt.save}
                      </button>
                      {currentStatus?.kind === 'saved' && nextUnscored && (
                        <button
                          type="button"
                          className="qt-btn-secondary"
                          onClick={() => selectTeam(nextUnscored.team_id)}
                        >
                          {jt.next}
                        </button>
                      )}
                    </div>
                  </form>
                </article>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
