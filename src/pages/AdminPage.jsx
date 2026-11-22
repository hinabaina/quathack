import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, CheckCircle2, ExternalLink, RefreshCw, ShieldAlert } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';

function currentIsoTimestamp() {
  return new Date().toISOString();
}

export default function AdminPage() {
  const { t } = useLanguage();
  const { isConfigured, user, isAdmin, loading: authLoading } = useAuth();

  const [tab, setTab] = useState('payments'); // 'payments' | 'teams' | 'registrations'
  const [payments, setPayments] = useState([]);
  const [teams, setTeams] = useState([]);
  const [submissionsByTeam, setSubmissionsByTeam] = useState({});
  const [registrations, setRegistrations] = useState([]);

  const [txEdits, setTxEdits] = useState({});
  const [busyId, setBusyId] = useState(null);
  const [parentDataByProfile, setParentDataByProfile] = useState({}); // загружается ТОЛЬКО по отдельному запросу
  const [loadingParentId, setLoadingParentId] = useState(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [reloadTick, setReloadTick] = useState(0);
  const loadAll = useCallback(() => {
    setReloadTick((n) => n + 1);
  }, []);

  useEffect(() => {
    if (authLoading || !supabase || !user || !isAdmin) return undefined;
    let active = true;

    (async () => {
      try {
        const [payRes, teamRes, subRes, profRes] = await Promise.all([
          supabase
            .from('payments')
            .select('id, team_id, kaspi_transaction_id, amount, status, confirmed_at, created_at')
            .order('created_at', { ascending: false }),
          supabase
            .from('teams')
            .select('id, name, case_id, captain_id, status, created_at')
            .order('created_at', { ascending: false }),
          supabase
            .from('submissions')
            .select('id, team_id, repo_url, video_url, pdf_url, demo_url, description, data_sources, links_verified, updated_at'),
          supabase
            .from('profiles')
            .select('id, full_name, birth_date, phone, school_or_university, role, created_at')
            .order('created_at', { ascending: false }),
        ]);

        if (!active) return;
        const firstErr = payRes.error || teamRes.error || subRes.error || profRes.error;
        if (firstErr) {
          setError(firstErr.message);
          setLoading(false);
          return;
        }

        setError('');
        setPayments(payRes.data || []);
        setTeams(teamRes.data || []);
        setRegistrations(profRes.data || []);

        const subMap = {};
        for (const s of subRes.data || []) {
          subMap[s.team_id] = s;
        }
        setSubmissionsByTeam(subMap);

        const initialTx = {};
        for (const p of payRes.data || []) {
          initialTx[p.id] = p.kaspi_transaction_id || '';
        }
        setTxEdits(initialTx);
      } catch {
        if (active) setError(t.portal.common.networkError);
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [authLoading, user, isAdmin, reloadTick, t.portal.common.networkError]);

  const effectiveLoading = authLoading || (Boolean(user) && isAdmin && isConfigured && loading);

  const teamNameById = (id) => teams.find((tm) => tm.id === id)?.name || id;
  const teamCaseById = (id) => {
    const code = teams.find((tm) => tm.id === id)?.case_id;
    return code ? (t.portal.common.cases[code] || code) : '—';
  };

  const handleConfirmPayment = async (payment) => {
    if (!supabase || !user || busyId) return;
    const txVal = (txEdits[payment.id] ?? payment.kaspi_transaction_id ?? '').trim();
    if (txVal.length < 3) {
      setError(t.portal.register.errors.requiredFields);
      return;
    }

    setBusyId(payment.id);
    setError('');
    try {
      const { error: updErr } = await supabase
        .from('payments')
        .update({
          kaspi_transaction_id: txVal,
          status: 'confirmed',
          confirmed_by: user.id,
          confirmed_at: currentIsoTimestamp(),
        })
        .eq('id', payment.id);

      if (updErr) {
        setError(updErr.message);
        return;
      }
      await loadAll();
    } catch {
      setError(t.portal.common.networkError);
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleLinksVerified = async (submission) => {
    if (!supabase || !user || busyId) return;
    const nextVal = !submission.links_verified;

    setBusyId(submission.id);
    setError('');
    try {
      const { error: updErr } = await supabase
        .from('submissions')
        .update({
          links_verified: nextVal,
          verified_by: nextVal ? user.id : null,
          verified_at: nextVal ? currentIsoTimestamp() : null,
        })
        .eq('id', submission.id);

      if (updErr) {
        setError(updErr.message);
        return;
      }
      await loadAll();
    } catch {
      setError(t.portal.common.networkError);
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleParentConsent = async (profileId) => {
    if (!supabase || loadingParentId) return;

    if (parentDataByProfile[profileId] !== undefined) {
      setParentDataByProfile((prev) => {
        const next = { ...prev };
        delete next[profileId];
        return next;
      });
      return;
    }

    setLoadingParentId(profileId);
    setError('');
    try {
      const { data, error: fetchErr } = await supabase
        .from('parental_consents')
        .select('parent_name, parent_contact, confirmed_at')
        .eq('profile_id', profileId)
        .maybeSingle();

      if (fetchErr) {
        setError(fetchErr.message);
        return;
      }
      setParentDataByProfile((prev) => ({ ...prev, [profileId]: data || null }));
    } catch {
      setError(t.portal.common.networkError);
    } finally {
      setLoadingParentId(null);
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

  if (!isConfigured || !user || !isAdmin) {
    return (
      <section className="qt-page">
        <div className="qt-page-narrow">
          <div className="qt-portal-card">
            <div className="qt-alert qt-alert-error" role="alert">
              <ShieldAlert size={20} aria-hidden="true" />
              <div>
                <strong>{t.portal.admin.accessDeniedTitle}</strong>
                <div>
                  {isConfigured ? t.portal.admin.accessDeniedDesc : t.portal.common.supabaseMissing}
                </div>
              </div>
            </div>
            <div className="qt-form-actions">
              <Link to="/" className="qt-btn-secondary">
                {t.portal.common.goHome}
              </Link>
              {!user && (
                <Link to="/login" className="qt-regbtn qt-regbtn-sm">
                  {t.portal.common.goLogin}
                </Link>
              )}
            </div>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="qt-page">
      <div className="qt-container">
        <div className="qt-portal-head">
          <div>
            <div className="qt-card-tag">{t.portal.admin.kicker}</div>
            <h1 className="qt-portal-h1">{t.portal.admin.title}</h1>
            <p className="qt-portal-sub">{t.portal.admin.subtitle}</p>
          </div>

          <button type="button" className="qt-btn-secondary" onClick={loadAll}>
            <RefreshCw size={15} aria-hidden="true" />
            {t.portal.common.retry}
          </button>
        </div>

        {error && (
          <div className="qt-alert qt-alert-error" role="alert">
            <AlertCircle size={18} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <div className="qt-filter-pills" role="tablist" style={{ marginBottom: 24 }}>
          {[
            { id: 'payments', label: `${t.portal.admin.tabPayments} (${payments.length})` },
            { id: 'teams', label: `${t.portal.admin.tabTeams} (${teams.length})` },
            { id: 'registrations', label: `${t.portal.admin.tabRegistrations} (${registrations.length})` },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              className={`qt-pill ${tab === item.id ? 'is-active' : ''}`}
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* ТАБ 1: ОПЛАТЫ */}
        {tab === 'payments' && (
          payments.length === 0 ? (
            <div className="qt-empty-state">
              <p>{t.portal.admin.emptyPayments}</p>
            </div>
          ) : (
            <div className="qt-admin-table-wrap">
              <table className="qt-admin-table">
                <thead>
                  <tr>
                    <th>{t.portal.admin.teamCol}</th>
                    <th>{t.portal.admin.caseCol}</th>
                    <th>{t.portal.admin.txCol}</th>
                    <th>{t.portal.admin.statusCol}</th>
                    <th>{t.portal.admin.actionCol}</th>
                  </tr>
                </thead>
                <tbody>
                  {payments.map((p) => (
                    <tr key={p.id}>
                      <td data-label={t.portal.admin.teamCol}>
                        <strong>{teamNameById(p.team_id)}</strong>
                      </td>
                      <td data-label={t.portal.admin.caseCol}>{teamCaseById(p.team_id)}</td>
                      <td data-label={t.portal.admin.txCol}>
                        <input
                          type="text"
                          className="qt-inline-input"
                          value={txEdits[p.id] ?? p.kaspi_transaction_id ?? ''}
                          onChange={(e) =>
                            setTxEdits((prev) => ({ ...prev, [p.id]: e.target.value }))
                          }
                          disabled={p.status === 'confirmed' || busyId === p.id}
                          aria-label={t.portal.admin.txCol}
                        />
                      </td>
                      <td data-label={t.portal.admin.statusCol}>
                        <span className={`qt-status-badge qt-status-${p.status}`}>
                          {t.portal.common.paymentStatuses[p.status] || p.status}
                        </span>
                      </td>
                      <td data-label={t.portal.admin.actionCol}>
                        {p.status === 'confirmed' ? (
                          <span className="qt-confirmed-mark">
                            <CheckCircle2 size={15} aria-hidden="true" />
                            {t.portal.admin.confirmedLabel}
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="qt-regbtn qt-regbtn-sm"
                            onClick={() => handleConfirmPayment(p)}
                            disabled={busyId === p.id}
                          >
                            {busyId === p.id ? t.portal.common.saving : t.portal.admin.confirmBtn}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}

        {/* ТАБ 2: КОМАНДЫ И СДАЧИ */}
        {tab === 'teams' && (
          teams.length === 0 ? (
            <div className="qt-empty-state">
              <p>{t.portal.admin.emptyTeams}</p>
            </div>
          ) : (
            <div className="qt-admin-table-wrap">
              <table className="qt-admin-table">
                <thead>
                  <tr>
                    <th>{t.portal.admin.teamCol}</th>
                    <th>{t.portal.admin.caseCol}</th>
                    <th>{t.portal.admin.statusCol}</th>
                    <th>{t.portal.submit.title}</th>
                    <th>{t.portal.admin.linksVerifiedLabel}</th>
                  </tr>
                </thead>
                <tbody>
                  {teams.map((tm) => {
                    const sub = submissionsByTeam[tm.id];
                    return (
                      <tr key={tm.id}>
                        <td data-label={t.portal.admin.teamCol}>
                          <strong>{tm.name}</strong>
                        </td>
                        <td data-label={t.portal.admin.caseCol}>
                          {t.portal.common.cases[tm.case_id] || tm.case_id}
                        </td>
                        <td data-label={t.portal.admin.statusCol}>
                          <span className="qt-tag">
                            {t.portal.common.teamStatuses[tm.status] || tm.status}
                          </span>
                        </td>
                        <td data-label={t.portal.submit.title}>
                          {sub ? (
                            <div className="qt-sub-links-cell">
                              <div className="qt-sub-links">
                                <a href={sub.repo_url} target="_blank" rel="noopener noreferrer">
                                  {t.portal.admin.repoLink} <ExternalLink size={12} />
                                </a>
                                <a href={sub.video_url} target="_blank" rel="noopener noreferrer">
                                  {t.portal.admin.videoLink} <ExternalLink size={12} />
                                </a>
                                <a href={sub.pdf_url} target="_blank" rel="noopener noreferrer">
                                  {t.portal.admin.pdfLink} <ExternalLink size={12} />
                                </a>
                                {sub.demo_url && (
                                  <a href={sub.demo_url} target="_blank" rel="noopener noreferrer">
                                    {t.portal.admin.demoLink} <ExternalLink size={12} />
                                  </a>
                                )}
                              </div>
                              <p className="qt-small-muted">{sub.description}</p>
                            </div>
                          ) : (
                            <span className="qt-small-muted">{t.portal.admin.noSubmission}</span>
                          )}
                        </td>
                        <td data-label={t.portal.admin.linksVerifiedLabel}>
                          {sub ? (
                            <label className="qt-checkbox qt-checkbox-compact">
                              <input
                                type="checkbox"
                                checked={Boolean(sub.links_verified)}
                                onChange={() => handleToggleLinksVerified(sub)}
                                disabled={busyId === sub.id}
                              />
                              <span>{t.portal.admin.linksVerifiedLabel}</span>
                            </label>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        )}

        {/* ТАБ 3: РЕГИСТРАЦИИ (без ПДн родителя, пока не запрошено отдельно) */}
        {tab === 'registrations' && (
          <>
            <div className="qt-alert qt-alert-info" style={{ marginBottom: 16 }}>
              <span>{t.portal.admin.parentPrivacyNote}</span>
            </div>

            {registrations.length === 0 ? (
              <div className="qt-empty-state">
                <p>{t.portal.admin.emptyRegs}</p>
              </div>
            ) : (
              <div className="qt-admin-table-wrap">
                <table className="qt-admin-table">
                  <thead>
                    <tr>
                      <th>{t.portal.register.fullName}</th>
                      <th>{t.portal.cabinet.schoolLabel}</th>
                      <th>{t.portal.cabinet.phoneLabel}</th>
                      <th>{t.portal.cabinet.birthDateLabel}</th>
                      <th>{t.portal.cabinet.roleLabel}</th>
                      <th>{t.portal.admin.actionCol}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {registrations.map((reg) => {
                      const parentLoaded = parentDataByProfile[reg.id] !== undefined;
                      const parentRecord = parentDataByProfile[reg.id];
                      return (
                        <tr key={reg.id}>
                          <td data-label={t.portal.register.fullName}>
                            <strong>{reg.full_name}</strong>
                          </td>
                          <td data-label={t.portal.cabinet.schoolLabel}>{reg.school_or_university}</td>
                          <td data-label={t.portal.cabinet.phoneLabel}>{reg.phone}</td>
                          <td data-label={t.portal.cabinet.birthDateLabel}>{reg.birth_date}</td>
                          <td data-label={t.portal.cabinet.roleLabel}>
                            <span className="qt-tag">
                              {t.portal.common.roles[reg.role] || reg.role}
                            </span>
                          </td>
                          <td data-label={t.portal.admin.actionCol}>
                            <div className="qt-stack-sm">
                              <button
                                type="button"
                                className="qt-btn-secondary qt-btn-sm"
                                onClick={() => handleToggleParentConsent(reg.id)}
                                disabled={loadingParentId === reg.id}
                              >
                                {loadingParentId === reg.id
                                  ? t.portal.common.loading
                                  : parentLoaded
                                  ? t.portal.admin.hideParentBtn
                                  : t.portal.admin.loadParentBtn}
                              </button>
                              {parentLoaded && (
                                <div className="qt-parent-reveal">
                                  {parentRecord ? (
                                    <>
                                      <div>
                                        {t.portal.admin.parentNameLabel}:{' '}
                                        <strong>{parentRecord.parent_name}</strong>
                                      </div>
                                      <div>
                                        {t.portal.admin.parentContactLabel}:{' '}
                                        <strong>{parentRecord.parent_contact}</strong>
                                      </div>
                                    </>
                                  ) : (
                                    <span className="qt-small-muted">
                                      {t.portal.admin.parentNotFound}
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
