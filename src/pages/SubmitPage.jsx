import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  Circle,
  Lock,
  RefreshCw,
} from 'lucide-react';
import { isBeforeSubmissionDeadline } from '../config';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { authText } from '../i18n/auth';
import '../styles/portal.css';

function isValidHttpsUrl(value, optional = false) {
  const trimmed = (value || '').trim();
  if (!trimmed) return optional;
  return /^https:\/\/[^\s/$.?#].[^\s]*$/i.test(trimmed);
}

export default function SubmitPage() {
  const { language, t } = useLanguage();
  useDocumentTitle('submit');
  const at = authText[language] || authText.ru;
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

  const deadlineOpen = isBeforeSubmissionDeadline();

  const [reloadTick, setReloadTick] = useState(0);
  const loadSubmission = useCallback(() => {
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
          setError(memErr.message);
          setLoading(false);
          return;
        }

        if (!membership?.team_id) {
          setTeam(null);
          setError('');
          setLoading(false);
          return;
        }

        const [teamRes, rosterRes, subRes] = await Promise.all([
          supabase
            .from('teams')
            .select('id, name, case_id, captain_id, status')
            .eq('id', membership.team_id)
            .maybeSingle(),
          supabase.rpc('get_team_roster', { p_team_id: membership.team_id }),
          supabase
            .from('submissions')
            .select('id, repo_url, video_url, pdf_url, demo_url, description, data_sources, self_made_confirmed, links_verified, updated_at')
            .eq('team_id', membership.team_id)
            .maybeSingle(),
        ]);

        if (!active) return;
        if (teamRes.error) {
          setError(teamRes.error.message);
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
  }, [authLoading, user, reloadTick, t.portal.common.networkError]);

  const effectiveLoading = authLoading || (Boolean(user) && isConfigured && loading);

  const isCaptain = Boolean(team && user && team.captain_id === user.id);
  const validTeamSize = memberCount >= 2 && memberCount <= 4;
  const canEdit = deadlineOpen && isCaptain && validTeamSize;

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
    setSavedNotice(false);

    if (!isBeforeSubmissionDeadline()) {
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
        repo_url: repoUrl.trim(),
        video_url: videoUrl.trim(),
        pdf_url: pdfUrl.trim(),
        demo_url: demoUrl.trim() || null,
        description: description.trim(),
        data_sources: dataSources.trim(),
        self_made_confirmed: true,
      };

      const { error: saveErr } = existingId
        ? await supabase.from('submissions').update(payload).eq('id', existingId)
        : await supabase.from('submissions').insert(payload);

      if (saveErr) {
        setError(saveErr.message);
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

  const checklistItems = [
    {
      id: 'repo',
      title: at.submit.checkRepoTitle,
      meta: at.submit.checkRepoMeta,
      ready: isValidHttpsUrl(repoUrl, false),
      optional: false,
    },
    {
      id: 'video',
      title: at.submit.checkVideoTitle,
      meta: at.submit.checkVideoMeta,
      ready: isValidHttpsUrl(videoUrl, false),
      optional: false,
    },
    {
      id: 'pdf',
      title: at.submit.checkPdfTitle,
      meta: at.submit.checkPdfMeta,
      ready: isValidHttpsUrl(pdfUrl, false),
      optional: false,
    },
    {
      id: 'demo',
      title: at.submit.checkDemoTitle,
      meta: at.submit.checkDemoMeta,
      ready: Boolean(demoUrl.trim()) && isValidHttpsUrl(demoUrl, true),
      optional: true,
    },
  ];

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

          {/* Deadline Note */}
          <div className="qt-portal-deadline" role="note">
            <CalendarClock size={18} aria-hidden="true" />
            <span>{at.submit.deadlineNote}</span>
          </div>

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
                <span className="qt-tag">{t.portal.common.cases[team.case_id] || team.case_id}</span>
                {linksVerified && (
                  <span className="qt-status-badge qt-status-confirmed">
                    <CheckCircle2 size={14} aria-hidden="true" />
                    {t.portal.submit.verifiedBadge}
                  </span>
                )}
              </div>

              {/* Required Links Checklist */}
              <div className="qt-portal-checklist" role="region" aria-label={at.submit.checklistTitle}>
                <div className="qt-portal-checklist-head">
                  <h2>{at.submit.checklistTitle}</h2>
                  <p className="qt-small-muted">{at.submit.checklistDesc}</p>
                </div>
                <ul className="qt-portal-checklist-list">
                  {checklistItems.map((item) => (
                    <li
                      key={item.id}
                      className={`qt-portal-checklist-item ${item.ready ? 'is-done' : ''}`}
                    >
                      <div className="qt-portal-checklist-main">
                        {item.ready ? (
                          <CheckCircle2 size={18} className="qt-portal-checklist-icon" aria-hidden="true" />
                        ) : (
                          <Circle size={18} className="qt-portal-checklist-icon" aria-hidden="true" />
                        )}
                        <div>
                          <span className="qt-portal-checklist-title">{item.title}</span>
                          <span className="qt-portal-checklist-meta">{item.meta}</span>
                        </div>
                      </div>
                      <span className="qt-portal-checklist-badge">
                        {item.ready
                          ? at.submit.statusReady
                          : item.optional
                            ? at.submit.statusOptional
                            : at.submit.statusRequired}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              {deadlineOpen && !isCaptain && (
                <div className="qt-alert qt-alert-info">
                  <span>{t.portal.submit.notCaptainNotice}</span>
                </div>
              )}

              {deadlineOpen && isCaptain && !validTeamSize && (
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
                  <span>{t.portal.submit.videoUrl} *</span>
                  <input
                    type="url"
                    required
                    value={videoUrl}
                    onChange={(e) => {
                      setVideoUrl(e.target.value);
                      clearFieldError('videoUrl');
                    }}
                    placeholder="https://youtu.be/..."
                    disabled={!canEdit || submitting}
                    aria-invalid={Boolean(fieldErrors.videoUrl)}
                    aria-describedby={fieldErrors.videoUrl ? 'submit-video-error' : undefined}
                  />
                  {fieldErrors.videoUrl && (
                    <span id="submit-video-error" className="qt-portal-field-error" role="alert">
                      <AlertCircle size={14} aria-hidden="true" />
                      <span>{fieldErrors.videoUrl}</span>
                    </span>
                  )}
                </label>

                <label className="qt-field">
                  <span>{t.portal.submit.pdfUrl} *</span>
                  <input
                    type="url"
                    required
                    value={pdfUrl}
                    onChange={(e) => {
                      setPdfUrl(e.target.value);
                      clearFieldError('pdfUrl');
                    }}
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
                  <span>{t.portal.submit.demoUrl}</span>
                  <input
                    type="url"
                    value={demoUrl}
                    onChange={(e) => {
                      setDemoUrl(e.target.value);
                      clearFieldError('demoUrl');
                    }}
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

                {canEdit && (
                  <button
                    type="submit"
                    className="qt-regbtn qt-btn-full"
                    disabled={submitting}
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
