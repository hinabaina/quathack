import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  Crown,
  Download,
  ExternalLink,
  RefreshCw,
  Search,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { adminText } from '../i18n/admin';
import { downloadCsv } from '../lib/csv';
import { GRADES } from '../../shared/registration.js';
import '../styles/admin.css';

const BASE_PROFILE_COLUMNS =
  'id, full_name, birth_date, phone, school_or_university, role, created_at';
const EXTENDED_PROFILE_COLUMNS = `${BASE_PROFILE_COLUMNS}, participation, preferred_role, grade`;

function currentIsoTimestamp() {
  return new Date().toISOString();
}

function getTodayDateString() {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export default function AdminPage() {
  const { language, t } = useLanguage();
  const at = adminText[language] || adminText.ru;
  const { isConfigured, user, isAdmin, loading: authLoading } = useAuth();

  const [tab, setTab] = useState('payments'); // 'payments' | 'teams' | 'registrations'
  const [payments, setPayments] = useState([]);
  const [teams, setTeams] = useState([]);
  const [submissionsByTeam, setSubmissionsByTeam] = useState({});
  const [registrations, setRegistrations] = useState([]);

  // Search & Filters for participants
  const [searchQuery, setSearchQuery] = useState('');
  const [participationFilter, setParticipationFilter] = useState('all');
  const [roleFilter, setRoleFilter] = useState('all');
  const [gradeFilter, setGradeFilter] = useState('all');

  const [txEdits, setTxEdits] = useState({});
  const [busyId, setBusyId] = useState(null);
  const [parentDataByProfile, setParentDataByProfile] = useState({}); // loaded only on demand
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
        const profQuery = supabase
          .from('profiles')
          .select(EXTENDED_PROFILE_COLUMNS)
          .order('created_at', { ascending: false });

        let [payRes, teamRes, subRes, profRes] = await Promise.all([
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
            .select(
              'id, team_id, repo_url, video_url, pdf_url, demo_url, description, data_sources, links_verified, updated_at',
            ),
          profQuery,
        ]);

        if (
          profRes.error &&
          (profRes.error.code === '42703' ||
            /column\s+.*\s+does not exist/i.test(profRes.error.message || ''))
        ) {
          profRes = await supabase
            .from('profiles')
            .select(BASE_PROFILE_COLUMNS)
            .order('created_at', { ascending: false });
        }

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
    return code ? t.portal.common.cases[code] || code : '—';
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

  // Participant filtering logic
  const filteredRegistrations = registrations.filter((reg) => {
    if (participationFilter !== 'all') {
      if ((reg.participation || '') !== participationFilter) return false;
    }

    if (roleFilter !== 'all') {
      const userRole = reg.preferred_role || reg.role || '';
      if (userRole !== roleFilter) return false;
    }

    if (gradeFilter !== 'all') {
      if (String(reg.grade ?? '') !== gradeFilter) return false;
    }

    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      const nameMatch = (reg.full_name || '').toLowerCase().includes(q);
      const schoolMatch = (reg.school_or_university || '').toLowerCase().includes(q);
      const phoneRaw = reg.phone || '';
      const phoneMatch =
        phoneRaw.toLowerCase().includes(q) ||
        phoneRaw.replace(/\D/g, '').includes(q.replace(/\D/g, ''));

      if (!nameMatch && !schoolMatch && !phoneMatch) {
        return false;
      }
    }

    return true;
  });

  // Client-side CSV downloads
  const handleDownloadParticipantsCsv = () => {
    const dateStr = getTodayDateString();
    const filename = `quatathon-participants-${dateStr}.csv`;
    const listToExport = filteredRegistrations.length > 0 ? filteredRegistrations : registrations;
    const h = at.csv.participantsHeaders;
    const headers = [
      h.id,
      h.fullName,
      h.participation,
      h.preferredRole,
      h.school,
      h.grade,
      h.phone,
      h.birthDate,
      h.createdAt,
    ];
    const rows = [
      headers,
      ...listToExport.map((reg) => [
        reg.id,
        reg.full_name || '',
        at.participation[reg.participation] || reg.participation || at.csv.none,
        at.roles[reg.preferred_role] ||
          reg.preferred_role ||
          at.roles[reg.role] ||
          reg.role ||
          at.csv.none,
        reg.school_or_university || '',
        reg.grade != null ? String(reg.grade) : '',
        reg.phone || '',
        reg.birth_date || '',
        reg.created_at || '',
      ]),
    ];
    downloadCsv(filename, rows);
  };

  const handleDownloadTeamsCsv = () => {
    const dateStr = getTodayDateString();
    const filename = `quatathon-teams-${dateStr}.csv`;
    const h = at.csv.teamsHeaders;
    const headers = [
      h.id,
      h.name,
      h.case,
      h.status,
      h.captainId,
      h.kaspiTx,
      h.paymentStatus,
      h.repoUrl,
      h.videoUrl,
      h.pdfUrl,
      h.demoUrl,
      h.linksVerified,
      h.createdAt,
    ];
    const rows = [
      headers,
      ...teams.map((tm) => {
        const sub = submissionsByTeam[tm.id];
        const pay = payments.find((p) => p.team_id === tm.id);
        const caseTitle = t.portal.common.cases[tm.case_id] || tm.case_id;
        const teamStatus = t.portal.common.teamStatuses[tm.status] || tm.status;
        const payStatus = pay?.status
          ? t.portal.common.paymentStatuses[pay.status] || pay.status
          : '';
        return [
          tm.id,
          tm.name,
          caseTitle,
          teamStatus,
          tm.captain_id || '',
          pay?.kaspi_transaction_id || '',
          payStatus,
          sub?.repo_url || '',
          sub?.video_url || '',
          sub?.pdf_url || '',
          sub?.demo_url || '',
          sub ? (sub.links_verified ? at.csv.yes : at.csv.no) : at.csv.none,
          tm.created_at || '',
        ];
      }),
    ];
    downloadCsv(filename, rows);
  };

  // Metrics computation
  const totalParticipants = registrations.length;
  const captainCount = registrations.filter((r) => r.participation === 'captain').length;
  const memberCount = registrations.filter((r) => r.participation === 'member').length;
  const soloCount = registrations.filter((r) => r.participation === 'solo').length;
  const teamCount = teams.length;
  const paidCount = teams.filter(
    (tm) =>
      tm.status === 'paid' ||
      tm.status === 'submitted' ||
      payments.some((p) => p.team_id === tm.id && p.status === 'confirmed'),
  ).length;

  if (effectiveLoading) {
    return (
      <section className="qt-page qt-portal-shell">
        <div className="qt-container">
          <div className="qt-portal-head">
            <div>
              <div className="qt-card-tag">{at.kicker}</div>
              <h1 className="qt-portal-h1">{at.title}</h1>
            </div>
          </div>
          <div className="qt-empty-state">
            <p>{t.portal.common.loading}</p>
          </div>
        </div>
      </section>
    );
  }

  if (!isConfigured || !user || !isAdmin) {
    return (
      <section className="qt-page qt-portal-shell">
        <div className="qt-page-narrow">
          <div className="qt-portal-head qt-admin-denied-head">
            <div>
              <div className="qt-card-tag">{at.kicker}</div>
              <h1 className="qt-portal-h1">{at.title}</h1>
            </div>
          </div>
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
    <section className="qt-page qt-portal-shell">
      <div className="qt-container">
        <div className="qt-portal-head">
          <div>
            <div className="qt-card-tag">{at.kicker}</div>
            <h1 className="qt-portal-h1">{at.title}</h1>
            <p className="qt-portal-sub">{at.subtitle}</p>
          </div>

          <div className="qt-admin-head-actions">
            <button type="button" className="qt-btn-secondary" onClick={loadAll}>
              <RefreshCw size={15} aria-hidden="true" />
              {at.actions.retry}
            </button>
          </div>
        </div>

        {error && (
          <div className="qt-alert qt-alert-error" role="alert">
            <AlertCircle size={18} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {/* Счётчики (Counters) */}
        <div className="qt-admin-counters">
          <div className="qt-admin-counter-card">
            <span className="qt-admin-counter-value">{totalParticipants}</span>
            <span className="qt-admin-counter-label">{at.counters.totalParticipants}</span>
          </div>
          <div className="qt-admin-counter-card">
            <span className="qt-admin-counter-value">{captainCount}</span>
            <span className="qt-admin-counter-label">{at.counters.captains}</span>
          </div>
          <div className="qt-admin-counter-card">
            <span className="qt-admin-counter-value">{memberCount}</span>
            <span className="qt-admin-counter-label">{at.counters.members}</span>
          </div>
          <div className="qt-admin-counter-card">
            <span className="qt-admin-counter-value">{soloCount}</span>
            <span className="qt-admin-counter-label">{at.counters.solo}</span>
          </div>
          <div className="qt-admin-counter-card">
            <span className="qt-admin-counter-value">{teamCount}</span>
            <span className="qt-admin-counter-label">{at.counters.teams}</span>
          </div>
          <div className="qt-admin-counter-card">
            <span className="qt-admin-counter-value">{paidCount}</span>
            <span className="qt-admin-counter-label">{at.counters.paid}</span>
          </div>
        </div>

        {/* Вкладки (Tabs) */}
        <div className="qt-filter-pills" role="tablist" style={{ marginBottom: 24 }}>
          {[
            { id: 'payments', label: `${t.portal.admin.tabPayments} (${payments.length})` },
            { id: 'teams', label: `${t.portal.admin.tabTeams} (${teams.length})` },
            {
              id: 'registrations',
              label: `${t.portal.admin.tabRegistrations} (${registrations.length})`,
            },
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
        {tab === 'payments' &&
          (payments.length === 0 ? (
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
          ))}

        {/* ТАБ 2: КОМАНДЫ И СДАЧИ */}
        {tab === 'teams' && (
          <>
            <div className="qt-admin-toolbar">
              <div />
              <button
                type="button"
                className="qt-admin-btn-csv"
                onClick={handleDownloadTeamsCsv}
                disabled={teams.length === 0}
              >
                <Download size={15} aria-hidden="true" />
                <span>{at.actions.downloadTeamsCsv}</span>
              </button>
            </div>

            {teams.length === 0 ? (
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
                                  <a
                                    href={sub.video_url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                  >
                                    {t.portal.admin.videoLink} <ExternalLink size={12} />
                                  </a>
                                  <a href={sub.pdf_url} target="_blank" rel="noopener noreferrer">
                                    {t.portal.admin.pdfLink} <ExternalLink size={12} />
                                  </a>
                                  {sub.demo_url && (
                                    <a
                                      href={sub.demo_url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                    >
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
            )}
          </>
        )}

        {/* ТАБ 3: РЕГИСТРАЦИИ (УЧАСТНИКИ) */}
        {tab === 'registrations' && (
          <>
            <div className="qt-alert qt-alert-info" style={{ marginBottom: 16 }}>
              <span>{t.portal.admin.parentPrivacyNote}</span>
            </div>

            {/* Панель поиска, фильтрации и скачивания CSV */}
            <div className="qt-admin-toolbar">
              <div className="qt-admin-filters-group">
                <div className="qt-admin-search-wrap">
                  <Search size={15} className="qt-admin-search-icon" aria-hidden="true" />
                  <input
                    type="search"
                    className="qt-admin-search-input"
                    placeholder={at.search.placeholder}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    aria-label={at.search.ariaLabel}
                  />
                </div>

                <select
                  className="qt-admin-select"
                  value={participationFilter}
                  onChange={(e) => setParticipationFilter(e.target.value)}
                  aria-label={at.filters.participationLabel}
                >
                  <option value="all">{at.filters.allParticipations}</option>
                  <option value="captain">{at.participation.captain}</option>
                  <option value="member">{at.participation.member}</option>
                  <option value="solo">{at.participation.solo}</option>
                </select>

                <select
                  className="qt-admin-select"
                  value={roleFilter}
                  onChange={(e) => setRoleFilter(e.target.value)}
                  aria-label={at.filters.roleLabel}
                >
                  <option value="all">{at.filters.allRoles}</option>
                  <option value="backend">{at.roles.backend}</option>
                  <option value="frontend">{at.roles.frontend}</option>
                  <option value="ml">{at.roles.ml}</option>
                  <option value="design">{at.roles.design}</option>
                  <option value="pm">{at.roles.pm}</option>
                </select>

                <select
                  className="qt-admin-select"
                  value={gradeFilter}
                  onChange={(e) => setGradeFilter(e.target.value)}
                  aria-label={at.filters.gradeLabel}
                >
                  <option value="all">{at.filters.allGrades}</option>
                  {GRADES.map((g) => (
                    <option key={g} value={String(g)}>
                      {at.grades?.[g] || `${g} класс`}
                    </option>
                  ))}
                </select>
              </div>

              <div className="qt-admin-toolbar-right">
                <button
                  type="button"
                  className="qt-admin-btn-csv"
                  onClick={handleDownloadParticipantsCsv}
                  disabled={registrations.length === 0}
                >
                  <Download size={15} aria-hidden="true" />
                  <span>{at.actions.downloadParticipantsCsv}</span>
                </button>
              </div>
            </div>

            {/* Информация о фильтрации */}
            {(searchQuery || participationFilter !== 'all' || roleFilter !== 'all' || gradeFilter !== 'all') && (
              <div className="qt-admin-results-info">
                <span>
                  {at.filters.showing
                    .replace('{count}', String(filteredRegistrations.length))
                    .replace('{total}', String(registrations.length))}
                </span>
                <button
                  type="button"
                  className="qt-admin-reset-link"
                  onClick={() => {
                    setSearchQuery('');
                    setParticipationFilter('all');
                    setRoleFilter('all');
                    setGradeFilter('all');
                  }}
                >
                  {at.filters.reset}
                </button>
              </div>
            )}

            {registrations.length === 0 ? (
              <div className="qt-empty-state">
                <p>{t.portal.admin.emptyRegs}</p>
              </div>
            ) : filteredRegistrations.length === 0 ? (
              <div className="qt-empty-state">
                <p>{at.filters.emptyFiltered}</p>
              </div>
            ) : (
              <div className="qt-admin-table-wrap">
                <table className="qt-admin-table">
                  <thead>
                    <tr>
                      <th>{at.table.fullName}</th>
                      <th>{at.table.participation}</th>
                      <th>{at.table.preferredRole}</th>
                      <th>{at.table.school}</th>
                      <th>{at.table.grade}</th>
                      <th>{at.table.phone}</th>
                      <th>{at.table.birthDate}</th>
                      <th>{at.table.actions}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRegistrations.map((reg) => {
                      const parentLoaded = parentDataByProfile[reg.id] !== undefined;
                      const parentRecord = parentDataByProfile[reg.id];
                      return (
                        <tr key={reg.id}>
                          <td data-label={at.table.fullName}>
                            <strong>{reg.full_name}</strong>
                          </td>
                          <td data-label={at.table.participation}>
                            {reg.participation ? (
                              <span
                                className={`qt-badge-participation qt-badge-${reg.participation}`}
                              >
                                {reg.participation === 'captain' && (
                                  <Crown size={12} aria-hidden="true" />
                                )}
                                {reg.participation === 'member' && (
                                  <Users size={12} aria-hidden="true" />
                                )}
                                {at.participation[reg.participation] || reg.participation}
                              </span>
                            ) : (
                              <span className="qt-small-muted">—</span>
                            )}
                          </td>
                          <td data-label={at.table.preferredRole}>
                            {reg.preferred_role || reg.role ? (
                              <span className="qt-badge-role">
                                {at.roles[reg.preferred_role] ||
                                  reg.preferred_role ||
                                  at.roles[reg.role] ||
                                  reg.role}
                              </span>
                            ) : (
                              <span className="qt-small-muted">—</span>
                            )}
                          </td>
                          <td data-label={at.table.school}>
                            {reg.school_or_university || '—'}
                          </td>
                          <td data-label={at.table.grade}>
                            {reg.grade ? (at.grades?.[reg.grade] || `${reg.grade} класс`) : '—'}
                          </td>
                          <td data-label={at.table.phone}>{reg.phone || '—'}</td>
                          <td data-label={at.table.birthDate}>{reg.birth_date || '—'}</td>
                          <td data-label={at.table.actions}>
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
