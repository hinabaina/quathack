import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Compass,
  Copy,
  CreditCard,
  Crown,
  FileUp,
  LogOut,
  RefreshCw,
  Shield,
  User,
  UserPlus,
  Users,
} from 'lucide-react';
import { ROLES } from '../../shared/registration.js';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { authText } from '../i18n/auth';
import '../styles/portal.css';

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
  const paymentInputRef = useRef(null);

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
      <section className="qt-page qt-portal-shell">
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
      <section className="qt-page qt-portal-shell">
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
      <section className="qt-page qt-portal-shell">
        <div className="qt-page-narrow">
          <div className="qt-portal-card">
            <h1 className="qt-portal-h1">{t.portal.common.authRequiredTitle}</h1>
            <p className="qt-portal-sub">{t.portal.common.authRequiredDesc}</p>
            <div className="qt-form-actions" style={{ marginTop: 20 }}>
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

  const displayName = profile?.full_name || user.email;
  const roleLabel = t.portal.common.roles[profile?.role || 'participant'];
  const participationLabel = at.cabinet.participationLabels[participation] || participation;

  // Derive top-level next step card content for both no-team and in-team states
  let nextStep = null;
  if (!team) {
    if (nextStepVariant === 'captain') {
      nextStep = {
        icon: Crown,
        title: at.cabinet.nextStepCaptainTitle,
        desc: at.cabinet.nextStepCaptainDesc,
        action: (
          <button
            type="button"
            className="qt-regbtn qt-regbtn-sm"
            onClick={() => focusAndScrollTo(createTeamInputRef)}
          >
            {at.cabinet.nextStepCaptainBtn}
            <ArrowRight size={16} aria-hidden="true" />
          </button>
        ),
      };
    } else if (nextStepVariant === 'member') {
      nextStep = {
        icon: UserPlus,
        title: at.cabinet.nextStepMemberTitle,
        desc: at.cabinet.nextStepMemberDesc,
        action: (
          <button
            type="button"
            className="qt-regbtn qt-regbtn-sm"
            onClick={() => focusAndScrollTo(joinTeamInputRef)}
          >
            {at.cabinet.nextStepMemberBtn}
            <ArrowRight size={16} aria-hidden="true" />
          </button>
        ),
      };
    } else {
      nextStep = {
        icon: Compass,
        title: at.cabinet.nextStepSoloTitle,
        desc: at.cabinet.nextStepSoloDesc,
        action: (
          <Link to="/lobby" className="qt-regbtn qt-regbtn-sm">
            {at.cabinet.nextStepSoloBtn}
            <ArrowRight size={16} aria-hidden="true" />
          </Link>
        ),
      };
    }
  } else if (roster.length < 2) {
    nextStep = {
      icon: Users,
      title: at.cabinet.nextStepNeedMembersTitle,
      desc: at.cabinet.nextStepNeedMembersDesc.replace('{count}', String(roster.length)),
      action: (
        <>
          <button
            type="button"
            className="qt-regbtn qt-regbtn-sm"
            onClick={handleCopyTeamId}
          >
            {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
            {copied ? t.portal.common.copied : at.cabinet.nextStepNeedMembersCta}
          </button>
          <Link to="/lobby" className="qt-btn-secondary">
            {t.portal.cabinet.openLobbyBtn}
          </Link>
        </>
      ),
    };
  } else if (paymentStatusKey === 'none') {
    nextStep = {
      icon: CreditCard,
      title: isCaptain ? at.cabinet.nextStepPayCaptainTitle : at.cabinet.nextStepPayMemberTitle,
      desc: isCaptain ? at.cabinet.nextStepPayCaptainDesc : at.cabinet.nextStepPayMemberDesc,
      action: isCaptain ? (
        <button
          type="button"
          className="qt-regbtn qt-regbtn-sm"
          onClick={() => focusAndScrollTo(paymentInputRef)}
        >
          {at.cabinet.nextStepPayCaptainCta}
          <ArrowRight size={16} aria-hidden="true" />
        </button>
      ) : (
        <Link to="/cabinet/submit" className="qt-btn-secondary">
          {at.cabinet.nextStepSubmitCta}
          <ArrowRight size={16} aria-hidden="true" />
        </Link>
      ),
    };
  } else if (paymentStatusKey === 'pending' && !submission) {
    nextStep = {
      icon: FileUp,
      title: at.cabinet.nextStepPayPendingTitle,
      desc: at.cabinet.nextStepPayPendingDesc,
      action: (
        <Link to="/cabinet/submit" className="qt-regbtn qt-regbtn-sm">
          {at.cabinet.nextStepSubmitCta}
          <ArrowRight size={16} aria-hidden="true" />
        </Link>
      ),
    };
  } else if (!submission) {
    nextStep = {
      icon: FileUp,
      title: at.cabinet.nextStepSubmitTitle,
      desc: at.cabinet.nextStepSubmitDesc,
      action: (
        <Link to="/cabinet/submit" className="qt-regbtn qt-regbtn-sm">
          {at.cabinet.nextStepSubmitCta}
          <ArrowRight size={16} aria-hidden="true" />
        </Link>
      ),
    };
  } else {
    nextStep = {
      icon: CheckCircle2,
      title: at.cabinet.nextStepDoneTitle,
      desc: at.cabinet.nextStepDoneDesc,
      action: (
        <Link to="/cabinet/submit" className="qt-regbtn qt-regbtn-sm">
          {at.cabinet.nextStepDoneCta}
          <ArrowRight size={16} aria-hidden="true" />
        </Link>
      ),
    };
  }

  const NextStepIcon = nextStep.icon;

  return (
    <section className="qt-page qt-portal-shell">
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

        {/* Top Summary: who I am, my team status, next step */}
        <div className="qt-portal-summary" role="region" aria-label={t.portal.cabinet.title}>
          <div className="qt-portal-summary-item">
            <span className="qt-portal-summary-label">
              <User size={14} aria-hidden="true" />
              {at.cabinet.summaryWhoTitle}
            </span>
            <span className="qt-portal-summary-value">{displayName}</span>
            <div className="qt-portal-summary-meta">
              <span className="qt-tag">{roleLabel}</span>
              <span>{user.email}</span>
            </div>
          </div>

          <div className="qt-portal-summary-item">
            <span className="qt-portal-summary-label">
              <Users size={14} aria-hidden="true" />
              {at.cabinet.summaryTeamTitle}
            </span>
            <span className="qt-portal-summary-value">
              {team ? team.name : at.cabinet.summaryNoTeam}
            </span>
            <div className="qt-portal-summary-meta">
              {team ? (
                <>
                  <span className="qt-tag">
                    {t.portal.common.teamStatuses[team.status] || team.status}
                  </span>
                  <span>
                    {at.cabinet.summaryMembersCount.replace('{count}', String(roster.length))}
                  </span>
                </>
              ) : (
                <span className="qt-tag">{participationLabel}</span>
              )}
            </div>
          </div>

          <div className="qt-portal-summary-item">
            <span className="qt-portal-summary-label">
              <NextStepIcon size={14} aria-hidden="true" />
              {at.cabinet.summaryNextTitle}
            </span>
            <span className="qt-portal-summary-value">{nextStep.title}</span>
            <div className="qt-portal-summary-meta">
              {team ? (
                <span className={`qt-status-badge qt-status-${paymentStatusKey}`}>
                  {t.portal.common.paymentStatuses[paymentStatusKey]}
                </span>
              ) : (
                <span>{t.portal.cabinet.noTeamTitle}</span>
              )}
            </div>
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

        {/* Next-Step Card First */}
        <article
          className="qt-portal-next-card"
          aria-label={at.cabinet.nextStepLabel}
        >
          <div className="qt-portal-next-body">
            <div className="qt-next-step-kicker">
              <NextStepIcon size={16} aria-hidden="true" />
              <span>{at.cabinet.nextStepLabel}</span>
            </div>
            <h2 className="qt-portal-next-title">{nextStep.title}</h2>
            <p className="qt-small-muted">{nextStep.desc}</p>
          </div>
          <div className="qt-portal-next-actions">{nextStep.action}</div>
        </article>

        <div className="qt-cabinet-grid">
          {/* Команда */}
          <article className="qt-elevated-card qt-portal-team-card">
            <div className="qt-card-head-row">
              <h2 className="qt-portal-h2">
                <Users size={19} aria-hidden="true" />
                {t.portal.cabinet.teamTitle}
              </h2>
              {team ? (
                <div className="qt-team-meta">
                  <span className="qt-tag">
                    {t.portal.common.cases[team.case_id] || team.case_id}
                  </span>
                  <span className="qt-tag">
                    {t.portal.common.teamStatuses[team.status] || team.status}
                  </span>
                </div>
              ) : (
                <span className="qt-status-badge qt-status-none">
                  {at.cabinet.summaryNoTeam}
                </span>
              )}
            </div>

            {!team ? (
              <div className="qt-stack">
                <div className="qt-alert qt-alert-info" style={{ marginBottom: 0 }}>
                  <Compass size={18} aria-hidden="true" />
                  <div className="qt-alert-row">
                    <span>
                      <strong>{t.portal.cabinet.noTeamTitle}.</strong> {t.portal.cabinet.noTeamDesc}
                    </span>
                    <Link to="/lobby" className="qt-btn-ghost-sm">
                      {t.portal.cabinet.openLobbyBtn}
                    </Link>
                  </div>
                </div>

                <div className="qt-portal-team-forms">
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
              </div>
            ) : (
              <div className="qt-stack">
                <div className="qt-team-summary">
                  <strong className="qt-team-name">{team.name}</strong>
                </div>

                <div className="qt-subpanel">
                  <h3>{t.portal.cabinet.inviteTitle}</h3>
                  <p className="qt-small-muted">
                    {isCaptain ? at.cabinet.sendIdHint : t.portal.cabinet.inviteDesc}
                  </p>
                  <div className="qt-copy-row">
                    <code className="qt-code-id">{team.id}</code>
                    <button
                      type="button"
                      className="qt-btn-secondary qt-btn-sm"
                      onClick={handleCopyTeamId}
                      aria-live="polite"
                    >
                      {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                      {copied ? t.portal.common.copied : t.portal.common.copy}
                    </button>
                  </div>
                </div>

                <div className="qt-subpanel">
                  <div className="qt-card-head-row" style={{ marginBottom: 12 }}>
                    <h3 style={{ margin: 0 }}>
                      {t.portal.cabinet.membersTitle} ({roster.length}/4)
                    </h3>
                    {roster.length < 2 && (
                      <span className="qt-status-badge qt-status-pending">
                        {roster.length}/4
                      </span>
                    )}
                  </div>

                  {roster.length === 0 ? (
                    <p className="qt-small-muted">{at.cabinet.rosterEmpty}</p>
                  ) : (
                    <div className="qt-portal-table-wrap">
                      <table className="qt-portal-table">
                        <thead>
                          <tr>
                            <th scope="col">{at.cabinet.rosterColName}</th>
                            <th scope="col">{at.cabinet.rosterColRole}</th>
                            <th scope="col">{at.cabinet.rosterColStatus}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {roster.map((m) => (
                            <tr key={m.profile_id}>
                              <td data-label={at.cabinet.rosterColName}>
                                <strong>{m.full_name}</strong>
                              </td>
                              <td data-label={at.cabinet.rosterColRole}>
                                <span className="qt-tag">
                                  {t.portal.common.teamRoles[m.role_in_team] || m.role_in_team}
                                </span>
                              </td>
                              <td data-label={at.cabinet.rosterColStatus}>
                                {m.is_captain
                                  ? t.portal.common.roles.captain
                                  : t.portal.common.roles.participant}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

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

              {payment ? (
                <div className="qt-subpanel">
                  <div className="qt-small-muted">
                    {t.portal.cabinet.kaspiTxLabel}: <strong>{payment.kaspi_transaction_id}</strong>
                  </div>
                </div>
              ) : (
                <div className="qt-subpanel">
                  <p className="qt-small-muted">{at.cabinet.paymentEmptyHint}</p>
                </div>
              )}

              {paymentSuccess && (
                <div className="qt-alert qt-alert-ok" role="status">
                  <CheckCircle2 size={18} aria-hidden="true" />
                  <span>{t.portal.cabinet.paymentSent}</span>
                </div>
              )}

              {paymentStatusKey !== 'confirmed' && (
                isCaptain ? (
                  <form onSubmit={handleSubmitPayment} className="qt-form" noValidate>
                    <label className="qt-field">
                      <span>{t.portal.cabinet.kaspiTxLabel} *</span>
                      <input
                        ref={paymentInputRef}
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
              <div className="qt-card-head-row">
                <h2 className="qt-portal-h2">
                  <FileUp size={19} aria-hidden="true" />
                  {t.portal.cabinet.submissionTitle}
                </h2>
                <span
                  className={`qt-status-badge ${
                    submission ? 'qt-status-confirmed' : 'qt-status-none'
                  }`}
                >
                  {submission
                    ? at.cabinet.submissionStatusBadgeDone
                    : at.cabinet.submissionStatusBadgeNone}
                </span>
              </div>

              <p className="qt-card-meta">{t.portal.cabinet.submissionDeadlineLabel}</p>

              <div className="qt-subpanel">
                <p className="qt-small-muted">
                  {submission ? t.portal.cabinet.submissionStatusDone : t.portal.cabinet.submissionStatusNone}
                </p>
                {submission?.updated_at && (
                  <p className="qt-small-muted" style={{ marginTop: 6 }}>
                    {t.portal.submit.updatedAt}: {new Date(submission.updated_at).toLocaleString()}
                  </p>
                )}
              </div>

              {submission?.links_verified && (
                <div>
                  <span className="qt-status-badge qt-status-confirmed">
                    <CheckCircle2 size={14} aria-hidden="true" />
                    {t.portal.submit.verifiedBadge}
                  </span>
                </div>
              )}

              <div className="qt-form-actions" style={{ marginTop: 'auto' }}>
                <Link to="/cabinet/submit" className="qt-regbtn qt-regbtn-sm">
                  {t.portal.cabinet.submissionLinkBtn}
                  <ArrowRight size={16} aria-hidden="true" />
                </Link>
              </div>
            </article>
          )}

          {/* Профиль */}
          <article className="qt-elevated-card">
            <h2 className="qt-portal-h2">
              <User size={19} aria-hidden="true" />
              {t.portal.cabinet.profileTitle}
            </h2>
            <dl className="qt-dl">
              <div>
                <dt>{t.portal.register.fullName}</dt>
                <dd>{displayName}</dd>
              </div>
              <div>
                <dt>{at.cabinet.emailLabel}</dt>
                <dd>{user.email}</dd>
              </div>
              <div>
                <dt>{t.portal.cabinet.schoolLabel}</dt>
                <dd>{profile?.school_or_university || '—'}</dd>
              </div>
              {profile?.grade ? (
                <div>
                  <dt>{at.cabinet.gradeLabel || t.portal.cabinet?.gradeLabel || 'Класс'}</dt>
                  <dd>{profile.grade}</dd>
                </div>
              ) : null}
              <div>
                <dt>{t.portal.cabinet.phoneLabel}</dt>
                <dd>{profile?.phone || '—'}</dd>
              </div>
              <div>
                <dt>{t.portal.cabinet.birthDateLabel}</dt>
                <dd>{profile?.birth_date || '—'}</dd>
              </div>
              <div>
                <dt>{at.cabinet.participationLabel}</dt>
                <dd>{participationLabel}</dd>
              </div>
              <div>
                <dt>{t.portal.cabinet.roleLabel}</dt>
                <dd>
                  <span className="qt-tag">{roleLabel}</span>
                </dd>
              </div>
            </dl>
          </article>
        </div>
      </div>
    </section>
  );
}
