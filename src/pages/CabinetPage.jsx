import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Check,
  Compass,
  Copy,
  CreditCard,
  Crown,
  FileUp,
  LogOut,
  RefreshCw,
  Shield,
  UserPlus,
  Users,
} from 'lucide-react';
import { ROLES } from '../../shared/registration.js';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { authText } from '../i18n/auth';

export default function CabinetPage() {
  const { language, t } = useLanguage();
  const at = authText[language] || authText.ru;
  const { isConfigured, user, profile, isAdmin, loading: authLoading, refreshProfile, signOut } = useAuth();

  const [team, setTeam] = useState(null);
  const [roster, setRoster] = useState([]);
  const [payment, setPayment] = useState(null);
  const [submission, setSubmission] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Create team form
  const [teamName, setTeamName] = useState('');
  const [teamCase, setTeamCase] = useState('olzha');
  const [creatingTeam, setCreatingTeam] = useState(false);

  // Join team form
  const [joinTeamId, setJoinTeamId] = useState('');
  const [joinRoleOverride, setJoinRoleOverride] = useState(null);
  const [joiningTeam, setJoiningTeam] = useState(false);

  // Payment form
  const [kaspiTxId, setKaspiTxId] = useState('');
  const [sendingPayment, setSendingPayment] = useState(false);
  const [paymentSuccess, setPaymentSuccess] = useState(false);

  const [copied, setCopied] = useState(false);
  const [actionError, setActionError] = useState('');

  const createTeamInputRef = useRef(null);
  const joinTeamInputRef = useRef(null);

  const [reloadTick, setReloadTick] = useState(0);
  const loadCabinetData = useCallback(() => {
    setReloadTick((n) => n + 1);
  }, []);

  const participation =
    profile?.participation || user?.user_metadata?.participation || 'solo';
  const preferredRole =
    profile?.preferred_role || user?.user_metadata?.preferred_role || '';
  const joinRole =
    joinRoleOverride || (ROLES.includes(preferredRole) ? preferredRole : 'backend');

  useEffect(() => {
    if (authLoading || !supabase || !user) return undefined;
    let active = true;

    (async () => {
      try {
        const { data: membership, error: memErr } = await supabase
          .from('team_members')
          .select('team_id, role_in_team')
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
          setRoster([]);
          setPayment(null);
          setSubmission(null);
          setError('');
          setLoading(false);
          return;
        }

        const [teamRes, rosterRes, payRes, subRes] = await Promise.all([
          supabase
            .from('teams')
            .select('id, name, case_id, captain_id, status, created_at')
            .eq('id', membership.team_id)
            .maybeSingle(),
          supabase.rpc('get_team_roster', { p_team_id: membership.team_id }),
          supabase
            .from('payments')
            .select('id, team_id, kaspi_transaction_id, amount, status, confirmed_at, created_at')
            .eq('team_id', membership.team_id)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle(),
          supabase
            .from('submissions')
            .select('id, updated_at, links_verified')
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
        setRoster(Array.isArray(rosterRes.data) ? rosterRes.data : []);
        setPayment(payRes.data || null);
        setSubmission(subRes.data || null);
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

  const focusAndScrollTo = (ref) => {
    const el = ref.current;
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.focus({ preventScroll: true });
  };

  const handleCreateTeam = async (event) => {
    event.preventDefault();
    if (!supabase || !user || creatingTeam) return;
    setActionError('');

    if (teamName.trim().length < 2) {
      setActionError(t.portal.register.errors.requiredFields);
      return;
    }

    setCreatingTeam(true);
    try {
      const { error: createErr } = await supabase.from('teams').insert({
        name: teamName.trim(),
        case_id: teamCase,
        captain_id: user.id,
        status: 'draft',
      });

      if (createErr) {
        setActionError(createErr.message);
        return;
      }

      setTeamName('');
      await refreshProfile();
      await loadCabinetData();
    } catch {
      setActionError(t.portal.common.networkError);
    } finally {
      setCreatingTeam(false);
    }
  };

  const handleJoinTeam = async (event) => {
    event.preventDefault();
    if (!supabase || !user || joiningTeam) return;
    setActionError('');

    const trimmedId = joinTeamId.trim();
    if (!trimmedId) {
      setActionError(t.portal.register.errors.requiredFields);
      return;
    }

    setJoiningTeam(true);
    try {
      const { error: joinErr } = await supabase.rpc('join_team_by_id', {
        p_team_id: trimmedId,
        p_role_in_team: joinRole,
      });

      if (joinErr) {
        setActionError(joinErr.message);
        return;
      }

      setJoinTeamId('');
      await loadCabinetData();
    } catch {
      setActionError(t.portal.common.networkError);
    } finally {
      setJoiningTeam(false);
    }
  };

  const handleSubmitPayment = async (event) => {
    event.preventDefault();
    if (!supabase || !team || !isCaptain || sendingPayment) return;
    setActionError('');
    setPaymentSuccess(false);

    if (kaspiTxId.trim().length < 3) {
      setActionError(t.portal.register.errors.requiredFields);
      return;
    }

    setSendingPayment(true);
    try {
      const { error: payErr } = await supabase.from('payments').insert({
        team_id: team.id,
        kaspi_transaction_id: kaspiTxId.trim(),
        status: 'pending',
      });

      if (payErr) {
        setActionError(payErr.message);
        return;
      }

      setKaspiTxId('');
      setPaymentSuccess(true);
      await loadCabinetData();
    } catch {
      setActionError(t.portal.common.networkError);
    } finally {
      setSendingPayment(false);
    }
  };

  const handleCopyTeamId = async () => {
    if (!team?.id) return;
    try {
      await navigator.clipboard.writeText(team.id);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  };

  if (effectiveLoading) {
    return (
      <section className="qt-page">
        <div className="qt-container">
          <div className="qt-empty-state">
            <p>{t.portal.common.loading}</p>
          </div>
        </div>
      </section>
    );
  }

  if (!isConfigured) {
    return (
      <section className="qt-page">
        <div className="qt-page-narrow">
          <div className="qt-portal-card">
            <div className="qt-alert qt-alert-warn" role="alert">
              <AlertCircle size={18} aria-hidden="true" />
              <span>{t.portal.common.supabaseMissing}</span>
            </div>
          </div>
        </div>
      </section>
    );
  }

  if (!user) {
    return (
      <section className="qt-page">
        <div className="qt-page-narrow">
          <div className="qt-portal-card">
            <h1 className="qt-portal-h1">{t.portal.common.authRequiredTitle}</h1>
            <p className="qt-portal-sub">{t.portal.common.authRequiredDesc}</p>
            <div className="qt-form-actions">
              <Link to="/login" className="qt-regbtn qt-regbtn-sm">
                {t.portal.common.goLogin}
              </Link>
              <Link to="/#register" className="qt-btn-secondary">
                {t.portal.common.goRegister}
              </Link>
            </div>
          </div>
        </div>
      </section>
    );
  }

  const paymentStatusKey = payment?.status === 'confirmed'
    ? 'confirmed'
    : payment?.status === 'pending'
    ? 'pending'
    : 'none';

  const nextStepVariant =
    participation === 'captain'
      ? 'captain'
      : participation === 'member'
        ? 'member'
        : 'solo';

  return (
    <section className="qt-page">
      <div className="qt-container">
        <div className="qt-portal-head">
          <div>
            <div className="qt-card-tag">{t.portal.cabinet.kicker}</div>
            <h1 className="qt-portal-h1">{t.portal.cabinet.title}</h1>
          </div>

          <div className="qt-portal-head-actions">
            <Link to="/lobby" className="qt-btn-secondary">
              <Users size={15} aria-hidden="true" />
              {t.portal.cabinet.openLobbyBtn}
            </Link>
            {isAdmin && (
              <Link to="/admin" className="qt-btn-primary">
                <Shield size={15} aria-hidden="true" />
                {t.portal.nav.admin}
              </Link>
            )}
            <button type="button" className="qt-btn-secondary" onClick={signOut}>
              <LogOut size={15} aria-hidden="true" />
              {t.portal.nav.logout}
            </button>
          </div>
        </div>

        {error && (
          <div className="qt-alert qt-alert-error" role="alert">
            <AlertCircle size={18} aria-hidden="true" />
            <div className="qt-alert-row">
              <span>{error}</span>
              <button type="button" className="qt-btn-ghost-sm" onClick={loadCabinetData}>
                <RefreshCw size={14} aria-hidden="true" />
                {t.portal.common.retry}
              </button>
            </div>
          </div>
        )}

        {actionError && (
          <div className="qt-alert qt-alert-error" role="alert">
            <AlertCircle size={18} aria-hidden="true" />
            <span>{actionError}</span>
          </div>
        )}

        <div className="qt-cabinet-grid">
          {/* Профиль */}
          <article className="qt-elevated-card">
            <h2 className="qt-portal-h2">{t.portal.cabinet.profileTitle}</h2>
            <dl className="qt-dl">
              <div>
                <dt>{t.portal.register.fullName}</dt>
                <dd>{profile?.full_name || user.email}</dd>
              </div>
              <div>
                <dt>{t.portal.cabinet.schoolLabel}</dt>
                <dd>{profile?.school_or_university || '—'}</dd>
              </div>
              <div>
                <dt>{t.portal.cabinet.phoneLabel}</dt>
                <dd>{profile?.phone || '—'}</dd>
              </div>
              <div>
                <dt>{t.portal.cabinet.birthDateLabel}</dt>
                <dd>{profile?.birth_date || '—'}</dd>
              </div>
              <div>
                <dt>{t.portal.cabinet.roleLabel}</dt>
                <dd>
                  <span className="qt-tag">
                    {t.portal.common.roles[profile?.role || 'participant']}
                  </span>
                </dd>
              </div>
            </dl>
          </article>

          {/* Команда */}
          <article className="qt-elevated-card">
            <h2 className="qt-portal-h2">{t.portal.cabinet.teamTitle}</h2>

            {!team ? (
              <div className="qt-stack">
                <div className="qt-subpanel qt-next-step-card" role="region" aria-label={at.cabinet.nextStepLabel}>
                  <div className="qt-next-step-kicker">
                    {nextStepVariant === 'captain' ? (
                      <Crown size={16} aria-hidden="true" />
                    ) : nextStepVariant === 'member' ? (
                      <UserPlus size={16} aria-hidden="true" />
                    ) : (
                      <Compass size={16} aria-hidden="true" />
                    )}
                    <span>{at.cabinet.nextStepLabel}</span>
                  </div>
                  <h3>
                    {nextStepVariant === 'captain'
                      ? at.cabinet.nextStepCaptainTitle
                      : nextStepVariant === 'member'
                        ? at.cabinet.nextStepMemberTitle
                        : at.cabinet.nextStepSoloTitle}
                  </h3>
                  <p className="qt-small-muted">
                    {nextStepVariant === 'captain'
                      ? at.cabinet.nextStepCaptainDesc
                      : nextStepVariant === 'member'
                        ? at.cabinet.nextStepMemberDesc
                        : at.cabinet.nextStepSoloDesc}
                  </p>
                  <div className="qt-next-step-actions">
                    {nextStepVariant === 'captain' ? (
                      <button
                        type="button"
                        className="qt-regbtn qt-regbtn-sm"
                        onClick={() => focusAndScrollTo(createTeamInputRef)}
                      >
                        {at.cabinet.nextStepCaptainBtn}
                        <ArrowRight size={16} aria-hidden="true" />
                      </button>
                    ) : nextStepVariant === 'member' ? (
                      <button
                        type="button"
                        className="qt-regbtn qt-regbtn-sm"
                        onClick={() => focusAndScrollTo(joinTeamInputRef)}
                      >
                        {at.cabinet.nextStepMemberBtn}
                        <ArrowRight size={16} aria-hidden="true" />
                      </button>
                    ) : (
                      <Link to="/lobby" className="qt-regbtn qt-regbtn-sm">
                        {at.cabinet.nextStepSoloBtn}
                        <ArrowRight size={16} aria-hidden="true" />
                      </Link>
                    )}
                  </div>
                </div>

                <p className="qt-card-meta">
                  <strong>{t.portal.cabinet.noTeamTitle}.</strong> {t.portal.cabinet.noTeamDesc}
                </p>

                <form onSubmit={handleCreateTeam} className="qt-subpanel qt-form" noValidate>
                  <h3>{t.portal.cabinet.createTeamTitle}</h3>
                  <label className="qt-field">
                    <span>{t.portal.cabinet.teamName}</span>
                    <input
                      ref={createTeamInputRef}
                      type="text"
                      required
                      maxLength={80}
                      value={teamName}
                      onChange={(e) => setTeamName(e.target.value)}
                      placeholder={t.portal.cabinet.teamNamePlaceholder}
                      disabled={creatingTeam}
                    />
                  </label>
                  <label className="qt-field">
                    <span>{t.portal.cabinet.selectCase}</span>
                    <select
                      value={teamCase}
                      onChange={(e) => setTeamCase(e.target.value)}
                      disabled={creatingTeam}
                    >
                      <option value="olzha">{t.portal.common.cases.olzha}</option>
                      <option value="alur">{t.portal.common.cases.alur}</option>
                    </select>
                  </label>
                  <button
                    type="submit"
                    className="qt-regbtn qt-regbtn-sm"
                    disabled={creatingTeam}
                  >
                    {creatingTeam ? t.portal.common.saving : t.portal.cabinet.createTeamBtn}
                  </button>
                </form>

                <form onSubmit={handleJoinTeam} className="qt-subpanel qt-form" noValidate>
                  <h3>{t.portal.cabinet.joinTeamTitle}</h3>
                  <label className="qt-field">
                    <span>{t.portal.cabinet.teamIdLabel}</span>
                    <input
                      ref={joinTeamInputRef}
                      type="text"
                      required
                      value={joinTeamId}
                      onChange={(e) => setJoinTeamId(e.target.value)}
                      placeholder={t.portal.cabinet.teamIdPlaceholder}
                      disabled={joiningTeam}
                    />
                  </label>
                  <label className="qt-field">
                    <span>{t.portal.cabinet.yourRoleInTeam}</span>
                    <select
                      value={joinRole}
                      onChange={(e) => setJoinRoleOverride(e.target.value)}
                      disabled={joiningTeam}
                    >
                      {Object.entries(t.portal.common.teamRoles).map(([code, label]) => (
                        <option key={code} value={code}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button type="submit" className="qt-btn-primary" disabled={joiningTeam}>
                    {joiningTeam ? t.portal.common.loading : t.portal.cabinet.joinTeamBtn}
                  </button>
                </form>
              </div>
            ) : (
              <div className="qt-stack">
                <div className="qt-team-summary">
                  <div>
                    <strong className="qt-team-name">{team.name}</strong>
                    <div className="qt-team-meta">
                      <span className="qt-tag">
                        {t.portal.common.cases[team.case_id] || team.case_id}
                      </span>
                      <span className="qt-tag">
                        {t.portal.common.teamStatuses[team.status] || team.status}
                      </span>
                    </div>
                  </div>
                </div>

                <div className={`qt-subpanel ${isCaptain ? 'qt-next-step-card' : ''}`}>
                  <h3>{t.portal.cabinet.inviteTitle}</h3>
                  <p className="qt-small-muted">
                    {isCaptain ? at.cabinet.sendIdHint : t.portal.cabinet.inviteDesc}
                  </p>
                  <div className="qt-copy-row">
                    <code className="qt-code-id">{team.id}</code>
                    <button type="button" className="qt-btn-secondary qt-btn-sm" onClick={handleCopyTeamId}>
                      {copied ? <Check size={14} /> : <Copy size={14} />}
                      {copied ? t.portal.common.copied : t.portal.common.copy}
                    </button>
                  </div>
                </div>

                <div className="qt-subpanel">
                  <h3>
                    {t.portal.cabinet.membersTitle} ({roster.length}/4)
                  </h3>
                  <ul className="qt-roster-list">
                    {roster.map((m) => (
                      <li key={m.profile_id}>
                        <span>
                          <strong>{m.full_name}</strong>
                          {m.is_captain ? ` · ${t.portal.common.roles.captain}` : ''}
                        </span>
                        <span className="qt-tag">
                          {t.portal.common.teamRoles[m.role_in_team] || m.role_in_team}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {roster.length < 2 && (
                    <p className="qt-small-warn">{t.portal.cabinet.membersCountHint}</p>
                  )}
                </div>
              </div>
            )}
          </article>

          {/* Оплата */}
          {team && (
            <article className="qt-elevated-card">
              <div className="qt-card-head-row">
                <h2 className="qt-portal-h2">
                  <CreditCard size={19} aria-hidden="true" />
                  {t.portal.cabinet.paymentTitle}
                </h2>
                <span className={`qt-status-badge qt-status-${paymentStatusKey}`}>
                  {t.portal.common.paymentStatuses[paymentStatusKey]}
                </span>
              </div>

              <p className="qt-card-meta">{t.portal.cabinet.paymentAmountNote}</p>

              {payment && (
                <div className="qt-subpanel">
                  <div className="qt-small-muted">
                    {t.portal.cabinet.kaspiTxLabel}: <strong>{payment.kaspi_transaction_id}</strong>
                  </div>
                </div>
              )}

              {paymentSuccess && (
                <div className="qt-alert qt-alert-ok" role="status">
                  <span>{t.portal.cabinet.paymentSent}</span>
                </div>
              )}

              {paymentStatusKey !== 'confirmed' && (
                isCaptain ? (
                  <form onSubmit={handleSubmitPayment} className="qt-form" noValidate>
                    <label className="qt-field">
                      <span>{t.portal.cabinet.kaspiTxLabel} *</span>
                      <input
                        type="text"
                        required
                        value={kaspiTxId}
                        onChange={(e) => setKaspiTxId(e.target.value)}
                        placeholder={t.portal.cabinet.kaspiTxPlaceholder}
                        disabled={sendingPayment}
                      />
                    </label>
                    <button
                      type="submit"
                      className="qt-btn-primary"
                      disabled={sendingPayment}
                    >
                      {sendingPayment ? t.portal.common.saving : t.portal.cabinet.submitPaymentBtn}
                    </button>
                  </form>
                ) : (
                  <p className="qt-small-muted">{t.portal.cabinet.paymentOnlyCaptain}</p>
                )
              )}
            </article>
          )}

          {/* Сдача проекта */}
          {team && (
            <article className="qt-elevated-card">
              <h2 className="qt-portal-h2">
                <FileUp size={19} aria-hidden="true" />
                {t.portal.cabinet.submissionTitle}
              </h2>
              <p className="qt-card-meta">{t.portal.cabinet.submissionDeadlineLabel}</p>
              <p className="qt-small-muted">
                {submission ? t.portal.cabinet.submissionStatusDone : t.portal.cabinet.submissionStatusNone}
              </p>
              {submission?.links_verified && (
                <span className="qt-status-badge qt-status-confirmed">
                  {t.portal.submit.verifiedBadge}
                </span>
              )}
              <div className="qt-form-actions" style={{ marginTop: 'auto' }}>
                <Link to="/cabinet/submit" className="qt-regbtn qt-regbtn-sm">
                  {t.portal.cabinet.submissionLinkBtn}
                  <ArrowRight size={16} aria-hidden="true" />
                </Link>
              </div>
            </article>
          )}
        </div>
      </div>
    </section>
  );
}
