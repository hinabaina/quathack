import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Lock,
  RefreshCw,
} from 'lucide-react';
import { CONFIG, isBeforeSubmissionDeadline } from '../config';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { usePortalLanguage } from '../hooks/usePortalLanguage';
import { DeadlineCountdown } from '../components/DeadlineCountdown';
import { InAppBrowserNote } from '../components/InAppBrowserNote';
import { useCases } from '../hooks/useCases';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { authText } from '../i18n/auth';
import { casesText } from '../i18n/cases';
import { fill } from '../i18n/community';
import { checkSubmission, linksOf, sameLinks } from '../lib/cases';
import { useRegistrationSettings } from './communityHooks';
import { SubmissionCheck } from './SubmissionCheck';
import '../styles/portal.css';
import '../styles/cases.css';

function isValidHttpsUrl(value, optional = false) {
  const trimmed = (value || '').trim();
  if (!trimmed) return optional;
  return /^https:\/\/[^\s/$.?#].[^\s]*$/i.test(trimmed);
}

// The database accepts only a lower-case "https://" prefix (submissions_*_url_check), so a scheme
// typed as "HTTPS://" or "Https://" is lower-cased before saving.
function normalizeUrl(value) {
  return (value || '').trim().replace(/^https:\/\//i, 'https://');
}

// Maps a Supabase error from saving a submission to a translated text; database messages
// (table and constraint names) are never shown to the user.
function saveErrorText(err, t, deadlinePassed) {
  const code = String(err?.code || '');
  const message = String(err?.message || '');
  if (!code && /failed to fetch|network|load failed/i.test(message)) return t.portal.common.networkError;
  if (code === '42501' || /row-level security/i.test(message)) {
    return deadlinePassed ? t.portal.submit.errors.deadlinePassed : t.portal.submit.errors.notAllowed;
  }
  if (code === '23514') {
    return /description/i.test(message) ? t.portal.submit.errors.descLimit : t.portal.submit.errors.httpsRequired;
  }
  // enforce_submission_rules: the team must have 2–4 members.
  if (code === 'P0001' && /2.*4/.test(message)) return t.portal.submit.needTeamSizeNotice;
  // enforce_submission_case: the team has not chosen a case yet.
  if (code === 'P0001' && /case_required/.test(message)) return t.portal.submit.errors.caseRequired;
  return t.portal.submit.errors.saveFailed;
}

export default function SubmitPage() {
  const { language, t } = usePortalLanguage();
  useDocumentTitle('submit');
  const at = authText[language] || authText.ru;
  const caseT = casesText[language] || casesText.ru;
  const { isConfigured, user, loading: authLoading } = useAuth();

  const [team, setTeam] = useState(null);
  const [memberCount, setMemberCount] = useState(0);
  const [existingId, setExistingId] = useState(null);
  const [linksVerified, setLinksVerified] = useState(false);
  const [updatedAt, setUpdatedAt] = useState(null);

  const [repoUrl, setRepoUrl] = useState('');
  const [videoUrl, setVideoUrl] = useState('');
  const [pdfUrl, setPdfUrl] = useState('');
  const [demoUrl, setDemoUrl] = useState('');
  const [description, setDescription] = useState('');
  const [dataSources, setDataSources] = useState('');
  const [selfMade, setSelfMade] = useState(false);

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [savedNotice, setSavedNotice] = useState(false);
  // A teammate saved the submission after this page had loaded it.
  const [conflict, setConflict] = useState(false);

  // Automatic check of the links: { links, report, checked_at } of the last answer.
  const [check, setCheck] = useState(null);
  const [checking, setChecking] = useState(false);
  const [checkFailed, setCheckFailed] = useState(false);
  const [savedLinks, setSavedLinks] = useState(null);
  const lastCheck = useRef({ run: 0, links: null, busy: false });

  // Deadline from registration_settings; the built-in date applies until the row has loaded.
  const settings = useRegistrationSettings();
  const deadlineIso = settings?.submission_deadline || CONFIG.SUBMISSION_DEADLINE_ISO;
  const deadlineOpen = isBeforeSubmissionDeadline(deadlineIso);

  const cases = useCases(Boolean(user));
  const requirements = cases.byId(team?.case_id)?.requirements || {};
  const limits = { video: requirements.video_max_min || 3, pdf: requirements.pdf_max_pages || 10 };

  // One check at a time. Links changed meanwhile are checked right after it, only in their newest form.
  const runCheck = useCallback(async (links) => {
    const queue = lastCheck.current;
    queue.links = links;
    queue.run += 1;
    if (queue.busy) return;
    queue.busy = true;
    setChecking(true);
    setCheckFailed(false);
    let answer;
    let run;
    do {
      run = queue.run;
      answer = await checkSubmission(queue.links).catch(() => ({ data: null, error: 'network' }));
    } while (run !== queue.run);
    queue.busy = false;
    setChecking(false);
    setCheckFailed(Boolean(answer.error));
    if (answer.data) setCheck(answer.data);
    // A failed check may be repeated for the same links.
    else queue.links = null;
  }, []);

  const [reloadTick, setReloadTick] = useState(0);
  const loadSubmission = useCallback(() => {
    setConflict(false);
    setReloadTick((n) => n + 1);
  }, []);

  useEffect(() => {
    if (authLoading || !supabase || !user) return undefined;
    let active = true;

    (async () => {
      try {
        const { data: membership, error: memErr } = await supabase
          .from('team_members')
          .select('team_id')
          .eq('profile_id', user.id)
          .maybeSingle();

        if (!active) return;
        if (memErr) {
          setError(t.portal.common.networkError);
          setLoading(false);
          return;
        }

        if (!membership?.team_id) {
          setTeam(null);
          setError('');
          setLoading(false);
          return;
        }

        const [teamRes, rosterRes, subRes, checkRes] = await Promise.all([
          supabase
            .from('teams')
            .select('id, name, case_id, status')
            .eq('id', membership.team_id)
            .maybeSingle(),
          supabase.rpc('get_team_roster', { p_team_id: membership.team_id }),
          supabase
            .from('submissions')
            .select('id, repo_url, video_url, pdf_url, demo_url, description, data_sources, self_made_confirmed, links_verified, updated_at')
            .eq('team_id', membership.team_id)
            .maybeSingle(),
          supabase.from('submission_checks').select('links, report, checked_at').eq('team_id', membership.team_id).maybeSingle(),
        ]);

        if (!active) return;
        if (teamRes.error) {
          setError(t.portal.common.networkError);
          setLoading(false);
          return;
        }

        setError('');
        setTeam(teamRes.data || null);
        setMemberCount(Array.isArray(rosterRes.data) ? rosterRes.data.length : 0);

        if (subRes.data) {
          setExistingId(subRes.data.id);
          setRepoUrl(subRes.data.repo_url || '');
          setVideoUrl(subRes.data.video_url || '');
          setPdfUrl(subRes.data.pdf_url || '');
          setDemoUrl(subRes.data.demo_url || '');
          setDescription(subRes.data.description || '');
          setDataSources(subRes.data.data_sources || '');
          setSelfMade(Boolean(subRes.data.self_made_confirmed));
          setLinksVerified(Boolean(subRes.data.links_verified));
          setUpdatedAt(subRes.data.updated_at || null);
          const links = linksOf(subRes.data);
          setSavedLinks(links);
          // A saved submission without a fresh report is checked right away; so is one that was just saved.
          if (checkRes.data?.report && sameLinks(checkRes.data.links, links)) setCheck(checkRes.data);
          else runCheck(links);
        }
      } catch {
        if (active) setError(t.portal.common.networkError);
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [authLoading, user, reloadTick, runCheck, t.portal.common.networkError]);

  const effectiveLoading = authLoading || (Boolean(user) && isConfigured && loading);

  const validTeamSize = memberCount >= 2 && memberCount <= 4;
  // A submission is accepted only after the team has chosen a published case (enforce_submission_case).
  const hasCase = Boolean(team?.case_id);
  // Any member of the team may save the submission, not only the captain (20270108_members_submit.sql).
  const canEdit = deadlineOpen && validTeamSize && hasCase;

  const links = Object.fromEntries(
    Object.entries({ repo_url: repoUrl, video_url: videoUrl, pdf_url: pdfUrl, demo_url: demoUrl }).map(([key, value]) => [key, normalizeUrl(value)]),
  );
  // Leaving a link field starts the check by itself once every filled link looks like an address.
  const checkOnBlur = () => {
    const filled = Object.values(links).filter(Boolean);
    if (!filled.length || !filled.every((value) => isValidHttpsUrl(value))) return;
    if (sameLinks(lastCheck.current.links || check?.links, links)) return;
    runCheck(links);
  };

  const clearFieldError = (key) => {
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleSave = async (event) => {
    event.preventDefault();
    if (!supabase || !team || !canEdit || submitting) return;

    setError('');
    setConflict(false);
    setSavedNotice(false);

    if (!isBeforeSubmissionDeadline(deadlineIso)) {
      setError(t.portal.submit.errors.deadlinePassed);
      return;
    }

    const nextFieldErrors = {};
    if (!isValidHttpsUrl(repoUrl, false)) nextFieldErrors.repoUrl = at.submit.errors.httpsUrl;
    if (!isValidHttpsUrl(videoUrl, false)) nextFieldErrors.videoUrl = at.submit.errors.httpsUrl;
    if (!isValidHttpsUrl(pdfUrl, false)) nextFieldErrors.pdfUrl = at.submit.errors.httpsUrl;
    if (!isValidHttpsUrl(demoUrl, true)) nextFieldErrors.demoUrl = at.submit.errors.optionalHttpsUrl;
    if (!description.trim() || description.length > 500) {
      nextFieldErrors.description = at.submit.errors.descRequired;
    }
    if (!selfMade) {
      nextFieldErrors.selfMade = t.portal.submit.errors.selfMadeRequired;
    }

    setFieldErrors(nextFieldErrors);

    if (
      !isValidHttpsUrl(repoUrl, false)
      || !isValidHttpsUrl(videoUrl, false)
      || !isValidHttpsUrl(pdfUrl, false)
      || !isValidHttpsUrl(demoUrl, true)
    ) {
      setError(t.portal.submit.errors.httpsRequired);
      return;
    }

    if (!description.trim() || description.length > 500) {
      setError(t.portal.submit.errors.descLimit);
      return;
    }

    if (!selfMade) {
      setError(t.portal.submit.errors.selfMadeRequired);
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        team_id: team.id,
        repo_url: normalizeUrl(repoUrl),
        video_url: normalizeUrl(videoUrl),
        pdf_url: normalizeUrl(pdfUrl),
        demo_url: normalizeUrl(demoUrl) || null,
        description: description.trim(),
        data_sources: dataSources.trim(),
        self_made_confirmed: true,
      };

      // Only the version this page has loaded is replaced: teammates may fill in the form at the same time.
      // An update the row-level policy filters out (deadline passed) also returns no error and no rows.
      const { data: saved, error: saveErr } = existingId
        ? await supabase.from('submissions').update(payload).eq('id', existingId).eq('updated_at', updatedAt).select('id')
        : await supabase.from('submissions').insert(payload);
      const refused = existingId && !saveErr && !(Array.isArray(saved) && saved.length);

      // 23505: a teammate made the first submission while this form was open.
      if (refused || saveErr?.code === '23505') {
        const { data: current } = await supabase.from('submissions').select('id, updated_at').eq('team_id', team.id).maybeSingle();
        if (current && current.updated_at !== updatedAt && isBeforeSubmissionDeadline(deadlineIso)) {
          // The typed text stays in the form; saving once more replaces the teammate's version.
          setExistingId(current.id);
          setUpdatedAt(current.updated_at);
          setConflict(true);
          return;
        }
      }

      if (saveErr || refused) {
        const deadlinePassed = !isBeforeSubmissionDeadline(deadlineIso);
        setError(saveErrorText(saveErr || { code: '42501' }, t, deadlinePassed));
        return;
      }

      setSavedNotice(true);
      await loadSubmission();
    } catch {
      setError(t.portal.common.networkError);
    } finally {
      setSubmitting(false);
    }
  };

  if (effectiveLoading) {
    return (
      <section className="qt-page qt-portal-shell">
        <div className="qt-page-narrow">
          <div className="qt-empty-state">
            <p>{t.portal.common.loading}</p>
          </div>
        </div>
      </section>
    );
  }

  if (!isConfigured || !user) {
    return (
      <section className="qt-page qt-portal-shell">
        <div className="qt-page-narrow">
          <div className="qt-portal-card">
            <h1 className="qt-portal-h1">{t.portal.common.authRequiredTitle}</h1>
            <p className="qt-portal-sub" style={{ marginBottom: 20 }}>
              {isConfigured ? t.portal.common.authRequiredDesc : t.portal.common.supabaseMissing}
            </p>
            <Link to="/login" className="qt-regbtn qt-regbtn-sm">
              {t.portal.common.goLogin}
            </Link>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="qt-page qt-portal-shell">
      <div className="qt-page-narrow">
        <div className="qt-portal-back-wrap">
          <Link to="/cabinet" className="qt-portal-back-link">
            <ArrowLeft size={16} aria-hidden="true" />
            {t.portal.submit.backToCabinet}
          </Link>
        </div>

        <div className="qt-portal-card">
          <div className="qt-card-tag">{t.portal.submit.kicker}</div>
          <h1 className="qt-portal-h1">{t.portal.submit.title}</h1>
          <p className="qt-portal-sub">{t.portal.submit.subtitle}</p>

          <InAppBrowserNote text={caseT.inApp} />
          <DeadlineCountdown ct={caseT} language={language} deadlineIso={deadlineIso} offsetMs={cases.offsetMs} submitted={Boolean(savedLinks)} />

          {!deadlineOpen && (
            <div className="qt-alert qt-alert-warn" role="alert">
              <Lock size={18} aria-hidden="true" />
              <div>
                <strong>{t.portal.submit.closedBanner}</strong>
                <div>{t.portal.submit.closedDesc}</div>
              </div>
            </div>
          )}

          {!team ? (
            <div className="qt-alert qt-alert-info">
              <div className="qt-alert-row">
                <span>{t.portal.submit.noTeamNotice}</span>
                <Link to="/cabinet" className="qt-btn-ghost-sm">
                  {t.portal.submit.backToCabinet}
                </Link>
              </div>
            </div>
          ) : (
            <>
              <div className="qt-team-meta" style={{ marginBottom: 16 }}>
                <span className="qt-tag">{team.name}</span>
                {hasCase && (
                  <Link to={`/cabinet/cases/${team.case_id}`} className="qt-tag">
                    {cases.titleOf(team.case_id, language, t.portal.common.cases[team.case_id])}
                  </Link>
                )}
                {linksVerified && (
                  <span className="qt-status-badge qt-status-confirmed">
                    <CheckCircle2 size={14} aria-hidden="true" />
                    {t.portal.submit.verifiedBadge}
                  </span>
                )}
              </div>

              <SubmissionCheck
                ct={caseT.check}
                language={language}
                links={links}
                check={check}
                checking={checking}
                failed={checkFailed}
                saved={Boolean(savedLinks) && sameLinks(savedLinks, links)}
                facts={{ memberCount, hasCase, hasDescription: Boolean(description.trim()), selfMade }}
                limits={limits}
                demoRequired={Boolean(requirements.demo_required)}
                onRun={() => runCheck(links)}
              />

              {deadlineOpen && !hasCase && (
                <div className="qt-alert qt-alert-warn" role="status">
                  <Lock size={18} aria-hidden="true" />
                  <div className="qt-alert-row">
                    <span>{t.portal.submit.caseRequiredNotice}</span>
                    <Link to="/cabinet/cases" className="qt-btn-ghost-sm">{caseT.cabinet.openAll}</Link>
                  </div>
                </div>
              )}

              {deadlineOpen && hasCase && !validTeamSize && (
                <div className="qt-alert qt-alert-warn">
                  <AlertCircle size={18} aria-hidden="true" />
                  <span>{t.portal.submit.needTeamSizeNotice}</span>
                </div>
              )}

              {error && (
                <div className="qt-alert qt-alert-error" role="alert">
                  <AlertCircle size={18} aria-hidden="true" />
                  <div className="qt-alert-row">
                    <span>{error}</span>
                    <button type="button" className="qt-btn-ghost-sm" onClick={loadSubmission}>
                      <RefreshCw size={14} aria-hidden="true" />
                      {t.portal.common.retry}
                    </button>
                  </div>
                </div>
              )}

              {savedNotice && (
                <div className="qt-alert qt-alert-ok" role="status">
                  <CheckCircle2 size={18} aria-hidden="true" />
                  <span>{t.portal.common.saved}</span>
                </div>
              )}

              <form onSubmit={handleSave} className="qt-form" noValidate>
                <label className="qt-field">
                  <span>{t.portal.submit.repoUrl} *</span>
                  <input
                    type="url"
                    required
                    value={repoUrl}
                    onChange={(e) => {
                      setRepoUrl(e.target.value);
                      clearFieldError('repoUrl');
                    }}
                    onBlur={checkOnBlur}
                    placeholder="https://github.com/team/quatathon-solution"
                    disabled={!canEdit || submitting}
                    aria-invalid={Boolean(fieldErrors.repoUrl)}
                    aria-describedby={fieldErrors.repoUrl ? 'submit-repo-error' : undefined}
                  />
                  {fieldErrors.repoUrl && (
                    <span id="submit-repo-error" className="qt-portal-field-error" role="alert">
                      <AlertCircle size={14} aria-hidden="true" />
                      <span>{fieldErrors.repoUrl}</span>
                    </span>
                  )}
                </label>

                <label className="qt-field">
                  <span>{fill(caseT.form.videoUrl, { n: limits.video })} *</span>
                  <input
                    type="url"
                    required
                    value={videoUrl}
                    onChange={(e) => {
                      setVideoUrl(e.target.value);
                      clearFieldError('videoUrl');
                    }}
                    onBlur={checkOnBlur}
                    placeholder="https://youtu.be/..."
                    disabled={!canEdit || submitting}
                    aria-invalid={Boolean(fieldErrors.videoUrl)}
                    aria-describedby={fieldErrors.videoUrl ? 'submit-video-hint submit-video-error' : 'submit-video-hint'}
                  />
                  <small id="submit-video-hint" className="qt-small-muted">{fill(caseT.form.videoHint, { n: limits.video })}</small>
                  {fieldErrors.videoUrl && (
                    <span id="submit-video-error" className="qt-portal-field-error" role="alert">
                      <AlertCircle size={14} aria-hidden="true" />
                      <span>{fieldErrors.videoUrl}</span>
                    </span>
                  )}
                </label>

                <label className="qt-field">
                  <span>{fill(caseT.form.pdfUrl, { n: limits.pdf })} *</span>
                  <input
                    type="url"
                    required
                    value={pdfUrl}
                    onChange={(e) => {
                      setPdfUrl(e.target.value);
                      clearFieldError('pdfUrl');
                    }}
                    onBlur={checkOnBlur}
                    placeholder="https://drive.google.com/file/d/..."
                    disabled={!canEdit || submitting}
                    aria-invalid={Boolean(fieldErrors.pdfUrl)}
                    aria-describedby={fieldErrors.pdfUrl ? 'submit-pdf-error' : undefined}
                  />
                  {fieldErrors.pdfUrl && (
                    <span id="submit-pdf-error" className="qt-portal-field-error" role="alert">
                      <AlertCircle size={14} aria-hidden="true" />
                      <span>{fieldErrors.pdfUrl}</span>
                    </span>
                  )}
                </label>

                <label className="qt-field">
                  <span>{requirements.demo_required ? t.portal.submit.demoUrlRequired : t.portal.submit.demoUrl}</span>
                  <input
                    type="url"
                    value={demoUrl}
                    onChange={(e) => {
                      setDemoUrl(e.target.value);
                      clearFieldError('demoUrl');
                    }}
                    onBlur={checkOnBlur}
                    placeholder="https://demo.example.com"
                    disabled={!canEdit || submitting}
                    aria-invalid={Boolean(fieldErrors.demoUrl)}
                    aria-describedby={fieldErrors.demoUrl ? 'submit-demo-error' : undefined}
                  />
                  {fieldErrors.demoUrl && (
                    <span id="submit-demo-error" className="qt-portal-field-error" role="alert">
                      <AlertCircle size={14} aria-hidden="true" />
                      <span>{fieldErrors.demoUrl}</span>
                    </span>
                  )}
                </label>

                <label className="qt-field">
                  <div className="qt-field-head">
                    <span>{t.portal.submit.description} *</span>
                    <span className="qt-counter">{description.length}/500</span>
                  </div>
                  <textarea
                    rows={4}
                    maxLength={500}
                    required
                    value={description}
                    onChange={(e) => {
                      setDescription(e.target.value);
                      clearFieldError('description');
                    }}
                    disabled={!canEdit || submitting}
                    aria-invalid={Boolean(fieldErrors.description)}
                    aria-describedby={fieldErrors.description ? 'submit-desc-error' : undefined}
                  />
                  {fieldErrors.description && (
                    <span id="submit-desc-error" className="qt-portal-field-error" role="alert">
                      <AlertCircle size={14} aria-hidden="true" />
                      <span>{fieldErrors.description}</span>
                    </span>
                  )}
                </label>

                <label className="qt-field">
                  <span>{t.portal.submit.dataSources}</span>
                  <textarea
                    rows={3}
                    value={dataSources}
                    onChange={(e) => setDataSources(e.target.value)}
                    disabled={!canEdit || submitting}
                  />
                </label>

                <div>
                  <label className="qt-checkbox">
                    <input
                      type="checkbox"
                      checked={selfMade}
                      onChange={(e) => {
                        setSelfMade(e.target.checked);
                        clearFieldError('selfMade');
                      }}
                      disabled={!canEdit || submitting}
                      aria-invalid={Boolean(fieldErrors.selfMade)}
                      aria-describedby={fieldErrors.selfMade ? 'submit-selfmade-error' : undefined}
                    />
                    <span>{t.portal.submit.selfMade} *</span>
                  </label>
                  {fieldErrors.selfMade && (
                    <span id="submit-selfmade-error" className="qt-portal-field-error" role="alert">
                      <AlertCircle size={14} aria-hidden="true" />
                      <span>{fieldErrors.selfMade}</span>
                    </span>
                  )}
                </div>

                {updatedAt && (
                  <p className="qt-small-muted">
                    {t.portal.submit.updatedAt}: {new Date(updatedAt).toLocaleString()}
                  </p>
                )}

                {conflict && (
                  <div className="qt-alert qt-alert-warn" role="alert">
                    <AlertCircle size={18} aria-hidden="true" />
                    <div className="qt-alert-row">
                      <span>{t.portal.submit.conflictNotice}</span>
                      <button type="button" className="qt-btn-ghost-sm" onClick={loadSubmission}>
                        <RefreshCw size={14} aria-hidden="true" />
                        {t.portal.submit.conflictLoad}
                      </button>
                    </div>
                  </div>
                )}

                {(canEdit || (deadlineOpen && !hasCase)) && (
                  <button
                    type="submit"
                    className="qt-regbtn qt-btn-full"
                    disabled={submitting || !canEdit}
                  >
                    {submitting ? t.portal.common.saving : t.portal.submit.submitBtn}
                  </button>
                )}
              </form>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
