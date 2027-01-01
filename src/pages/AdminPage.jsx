import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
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
import { usePortalLanguage } from '../hooks/usePortalLanguage';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { adminText } from '../i18n/admin';
import { downloadCsv } from '../lib/csv';
import { GRADES, teamNeedsFee } from '../../shared/registration.js';
import { formatDateTime, formatKzt } from '../i18n/community';
import { casesText } from '../i18n/cases';
import { finalText } from '../i18n/final';
import { judgeText } from '../i18n/judge';
import { checkSubmission } from '../lib/cases';
import { broadcast, createAnnouncement, telegramOverview } from '../lib/telegram';
import { deleteTeam, errorCode, messageTeam, removeMember, renameTeam, teamRoster } from '../lib/adminTeams';
import { telegramText } from '../i18n/telegram';
import { AdminCheck } from './SubmissionCheck';
import { SubmissionPreview } from './SubmissionPreview';
import '../styles/portal.css';
import '../styles/admin.css';
import '../styles/cases.css';

const JudgeResultsPanel = lazy(() => import('./JudgeResultsPanel'));
const CasesAdminPanel = lazy(() => import('./CasesAdminPanel'));
const FinalistsPanel = lazy(() => import('./FinalistsPanel'));

const BASE_PROFILE_COLUMNS =
  'id, full_name, birth_date, phone, school_or_university, role, created_at';
const EXTENDED_PROFILE_COLUMNS = `${BASE_PROFILE_COLUMNS}, participation, preferred_role, grade, education_level, course, city, telegram`;
// source ('site' | 'google_form') exists after 20261218_form_import.sql.
const FULL_PROFILE_COLUMNS = `${EXTENDED_PROFILE_COLUMNS}, source`;
const TEAM_COLUMNS = 'id, name, case_id, captain_id, status, created_at';

// Only these roles are participants; organizers, judges and staff are counted separately.
const PARTICIPANT_ROLES = new Set(['participant', 'captain']);
// Phone digits are compared only for queries made of digits, +, spaces, brackets and dashes with ≥ 5 digits.
const PHONE_QUERY_RE = /^[\d+\s()-]+$/;

const isMissingColumn = (error) =>
  Boolean(error) && (error.code === '42703' || /column\s+.*\s+does not exist/i.test(error.message || ''));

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
  const { language, t } = usePortalLanguage();
  useDocumentTitle('admin');
  const at = adminText[language] || adminText.ru;
  const caseT = casesText[language] || casesText.ru;

  // School grade, or college / university with the year of study.
  const studyLabel = (reg) => {
    const level = reg.education_level || (reg.grade ? 'school' : '');
    if (level === 'school') return reg.grade ? at.grades?.[reg.grade] || String(reg.grade) : '';
    if (level === 'college' || level === 'university') {
      const course = reg.course ? `, ${at.education.course.replace('{n}', String(reg.course))}` : '';
      return `${at.education[level]}${course}`;
    }
    return '';
  };
  const { isConfigured, user, isAdmin, loading: authLoading } = useAuth();

  const [tab, setTab] = useState('payments');
  const [payments, setPayments] = useState([]);
  const [teams, setTeams] = useState([]);
  const [submissionsByTeam, setSubmissionsByTeam] = useState({});
  const [checksByTeam, setChecksByTeam] = useState({});
  const [checkingId, setCheckingId] = useState(null);
  const [registrations, setRegistrations] = useState([]);
  const [memberships, setMemberships] = useState([]);
  const [emailsById, setEmailsById] = useState({});
  const [settings, setSettings] = useState(null);
  const [rosters, setRosters] = useState({});
  const [teamQuery, setTeamQuery] = useState('');
  const [teamNotice, setTeamNotice] = useState('');

  // Search & Filters for participants
  const [searchQuery, setSearchQuery] = useState('');
  const [participationFilter, setParticipationFilter] = useState('all');
  const [roleFilter, setRoleFilter] = useState('all');
  const [gradeFilter, setGradeFilter] = useState('all');
  const [sourceFilter, setSourceFilter] = useState('all');

  // Payment filters & review state
  const [paymentStatusFilter, setPaymentStatusFilter] = useState('all');
  const [openingReceiptId, setOpeningReceiptId] = useState(null);
  const [rejectingId, setRejectingId] = useState(null);
  const [rejectNotes, setRejectNotes] = useState({});
  const [busyId, setBusyId] = useState(null);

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
          .select(FULL_PROFILE_COLUMNS)
          .order('created_at', { ascending: false });

        let [payRes, teamRes, subRes, profRes, memberRes, emailRes, settingsRes, rosterRes, checkRes] = await Promise.all([
          supabase
            .from('payments')
            .select(
              'id, team_id, kaspi_transaction_id, receipt_path, receipt_uploaded_at, status, confirmed_at, reviewed_at, reviewed_by, review_note, created_at',
            )
            .order('created_at', { ascending: false }),
          supabase
            .from('teams')
            .select(`${TEAM_COLUMNS}, source, admin_notice`)
            .order('created_at', { ascending: false }),
          supabase
            .from('submissions')
            .select(
              'id, team_id, repo_url, video_url, pdf_url, demo_url, description, data_sources, links_verified, updated_at',
            ),
          profQuery,
          supabase.from('team_members').select('profile_id'),
          supabase.rpc('admin_participant_emails'),
          supabase.from('registration_settings').select('team_fee_kzt, fee_free_until').single(),
          teamRoster(),
          supabase.from('submission_checks').select('team_id, links, report, checked_at'),
        ]);

        if (isMissingColumn(teamRes.error)) {
          teamRes = await supabase.from('teams').select(TEAM_COLUMNS).order('created_at', { ascending: false });
        }

        if (isMissingColumn(profRes.error)) {
          profRes = await supabase
            .from('profiles')
            .select(EXTENDED_PROFILE_COLUMNS)
            .order('created_at', { ascending: false });
        }

        if (isMissingColumn(profRes.error)) {
          profRes = await supabase
            .from('profiles')
            .select(BASE_PROFILE_COLUMNS)
            .order('created_at', { ascending: false });
        }

        if (!active) return;
        const firstErr =
          payRes.error || teamRes.error || subRes.error || profRes.error || memberRes.error || settingsRes.error;
        if (firstErr) {
          setError(firstErr.message);
          setLoading(false);
          return;
        }

        setError(emailRes.error ? at.search.emailUnavailable : '');
        setSettings(settingsRes.data);
        setPayments(payRes.data || []);
        setTeams(teamRes.data || []);
        setRegistrations(profRes.data || []);
        setMemberships(memberRes.data || []);
        // Rosters are an addition: the rest of the panel works without them.
        setRosters(Object.fromEntries((rosterRes.error ? [] : rosterRes.data || []).map((row) => [row.team_id, row])));
        setEmailsById(
          Object.fromEntries((emailRes.error ? [] : emailRes.data || []).map((row) => [row.id, row.email || ''])),
        );

        const subMap = {};
        for (const s of subRes.data || []) {
          subMap[s.team_id] = s;
        }
        setSubmissionsByTeam(subMap);
        setChecksByTeam(Object.fromEntries((checkRes.data || []).map((row) => [row.team_id, row])));
      } catch {
        if (active) setError(t.portal.common.networkError);
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [authLoading, user, isAdmin, reloadTick, t.portal.common.networkError, at.search.emailUnavailable]);

  const effectiveLoading = authLoading || (Boolean(user) && isAdmin && isConfigured && loading);

  const teamById = (id) => teams.find((tm) => tm.id === id) || null;
  const teamNameById = (id) => teamById(id)?.name || id;
  const teamCaseById = (id) => {
    const code = teamById(id)?.case_id;
    return code ? t.portal.common.cases[code] || code : '—';
  };
  const captainForTeam = (team) =>
    team?.captain_id ? registrations.find((r) => r.id === team.captain_id) || null : null;

  const handleOpenReceipt = async (payment) => {
    if (!supabase || !payment?.receipt_path || openingReceiptId) return;
    setOpeningReceiptId(payment.id);
    setError('');
    const popup = window.open('about:blank', '_blank');
    if (popup) popup.opener = null;
    try {
      const { data, error: signErr } = await supabase.storage
        .from('receipts')
        .createSignedUrl(payment.receipt_path, 600);

      if (signErr || !data?.signedUrl) {
        if (popup) popup.close();
        setError(signErr?.message || at.payments.signedUrlError);
        return;
      }

      if (popup) {
        popup.location.href = data.signedUrl;
      } else {
        window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
      }
    } catch {
      if (popup) popup.close();
      setError(t.portal.common.networkError);
    } finally {
      setOpeningReceiptId(null);
    }
  };

  const handleConfirmPayment = async (payment) => {
    if (!supabase || !user || busyId) return;
    setBusyId(payment.id);
    setError('');
    try {
      const nowIso = currentIsoTimestamp();
      const { error: updErr } = await supabase
        .from('payments')
        .update({
          status: 'confirmed',
          confirmed_by: user.id,
          confirmed_at: nowIso,
          reviewed_by: user.id,
          reviewed_at: nowIso,
          review_note: null,
        })
        .eq('id', payment.id);

      if (updErr) {
        setError(updErr.message);
        return;
      }
      if (rejectingId === payment.id) setRejectingId(null);
      await loadAll();
    } catch {
      setError(t.portal.common.networkError);
    } finally {
      setBusyId(null);
    }
  };

  const handleRejectPayment = async (payment) => {
    if (!supabase || !user || busyId) return;
    const note = (rejectNotes[payment.id] || '').trim();
    if (!note) {
      setError(at.payments.rejectNoteRequired);
      return;
    }

    setBusyId(payment.id);
    setError('');
    try {
      const { error: updErr } = await supabase
        .from('payments')
        .update({
          status: 'rejected',
          reviewed_by: user.id,
          reviewed_at: currentIsoTimestamp(),
          review_note: note,
        })
        .eq('id', payment.id);

      if (updErr) {
        setError(updErr.message);
        return;
      }
      setRejectingId(null);
      setRejectNotes((prev) => {
        const next = { ...prev };
        delete next[payment.id];
        return next;
      });
      await loadAll();
    } catch {
      setError(t.portal.common.networkError);
    } finally {
      setBusyId(null);
    }
  };

  // Opens the links of one submission on the server; resolves to true when a new report is stored.
  const runLinkCheck = async (teamId) => {
    setCheckingId(teamId);
    const { data } = await checkSubmission({ team_id: teamId }).catch(() => ({ data: null }));
    setCheckingId((prev) => (prev === teamId ? null : prev));
    if (data) setChecksByTeam((prev) => ({ ...prev, [teamId]: data }));
    return Boolean(data);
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

  // Participants only; actual membership comes from team_members and teams.captain_id,
  // reg.participation is the choice made at registration.
  const participants = registrations.filter((reg) => PARTICIPANT_ROLES.has(reg.role));
  const staffCount = registrations.length - participants.length;
  const captainIds = new Set(teams.map((tm) => tm.captain_id).filter(Boolean));
  const memberIds = new Set(memberships.map((m) => m.profile_id));
  const actualParticipation = (reg) =>
    captainIds.has(reg.id) ? 'captain' : memberIds.has(reg.id) ? 'member' : 'solo';
  const roleLabel = (reg) => at.roles[reg.preferred_role] || reg.preferred_role || at.roles.none;
  const feeAmount = settings?.team_fee_kzt;
  const feeFreeUntil = settings?.fee_free_until;
  const freeLabel = at.payments.statuses.free.replace('{date}', formatDateTime(feeFreeUntil, language, false));

  const feeLabel = (tm) => teamNeedsFee(tm.created_at, feeFreeUntil)
    ? `${at.payments.feeRequired} · ${formatKzt(feeAmount)}`
    : freeLabel;

  const tq = teamQuery.trim().toLowerCase();
  const tqDigits = PHONE_QUERY_RE.test(tq) ? tq.replace(/\D/g, '') : '';
  const filteredTeams = !tq ? teams : teams.filter((tm) => {
    const roster = rosters[tm.id];
    const people = [...(roster?.members || []), ...(roster?.expected || [])];
    const texts = [tm.name, captainForTeam(tm)?.full_name, ...people.flatMap((m) => [m.full_name, m.email, m.telegram])];
    if (texts.some((v) => v && String(v).toLowerCase().includes(tq))) return true;
    return Boolean(tqDigits) && people.some((m) => (m.phone || '').replace(/\D/g, '').includes(tqDigits));
  });

  const q = searchQuery.trim().toLowerCase();
  const qDigits = PHONE_QUERY_RE.test(q) ? q.replace(/\D/g, '') : '';
  // Participant filtering logic
  const filteredRegistrations = participants.filter((reg) => {
    if (participationFilter !== 'all' && actualParticipation(reg) !== participationFilter) return false;

    if (roleFilter !== 'all' && (reg.preferred_role || '') !== roleFilter) return false;

    if (gradeFilter !== 'all') {
      const level = reg.education_level || 'school';
      if (gradeFilter === 'college' || gradeFilter === 'university') {
        if (level !== gradeFilter) return false;
      } else if (level !== 'school' || String(reg.grade ?? '') !== gradeFilter) {
        return false;
      }
    }

    if (sourceFilter !== 'all' && (reg.source || 'site') !== sourceFilter) return false;

    if (q) {
      const nameMatch = (reg.full_name || '').toLowerCase().includes(q);
      const schoolMatch = (reg.school_or_university || '').toLowerCase().includes(q);
      const emailMatch = (emailsById[reg.id] || '').toLowerCase().includes(q);
      // A mixed query such as "School 7" must not match every phone that contains a 7.
      const phoneMatch =
        qDigits.length >= 5 &&
        (reg.phone || '').replace(/\D/g, '').includes(qDigits);

      if (!nameMatch && !schoolMatch && !emailMatch && !phoneMatch) {
        return false;
      }
    }

    return true;
  });

  // Client-side CSV downloads
  const handleDownloadParticipantsCsv = () => {
    const dateStr = getTodayDateString();
    const filename = `quatathon-participants-${dateStr}.csv`;
    const h = at.csv.participantsHeaders;
    const headers = [
      h.id,
      h.fullName,
      h.participation,
      h.registrationChoice,
      h.preferredRole,
      h.school,
      h.grade,
      h.phone,
      h.birthDate,
      h.createdAt,
    ];
    const rows = [
      headers,
      ...filteredRegistrations.map((reg) => [
        reg.id,
        reg.full_name || '',
        at.participation[actualParticipation(reg)],
        at.participation[reg.participation] || reg.participation || at.csv.none,
        roleLabel(reg),
        reg.school_or_university || '',
        studyLabel(reg),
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
      at.payments.colFeeFlag,
      h.fee,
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
        const caseTitle = tm.case_id
          ? t.portal.common.cases[tm.case_id] || tm.case_id
          : sub ? at.teams.noCaseSubmission : at.csv.none;
        const teamStatus = t.portal.common.teamStatuses[tm.status] || tm.status;
        const needsFee = teamNeedsFee(tm.created_at, feeFreeUntil);
        const payStatus = pay?.status
          ? at.payments.statuses[pay.status] || t.portal.common.paymentStatuses[pay.status] || pay.status
          : needsFee ? at.payments.statuses.none : at.csv.none;
        return [
          tm.id,
          tm.name,
          caseTitle,
          teamStatus,
          tm.captain_id || '',
          pay?.kaspi_transaction_id || '',
          payStatus,
          needsFee ? at.payments.feeRequired : freeLabel,
          needsFee ? feeAmount : 0,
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
  const totalParticipants = participants.length;
  const participationCounts = { captain: 0, member: 0, solo: 0 };
  for (const reg of participants) participationCounts[actualParticipation(reg)] += 1;
  const teamCount = teams.length;
  // Paid = a confirmed payment; free teams and submitted projects are counted separately.
  const paidCount = new Set(payments.filter((p) => p.status === 'confirmed').map((p) => p.team_id)).size;
  const freeCount = teams.filter((tm) => !teamNeedsFee(tm.created_at, feeFreeUntil)).length;
  const submittedCount = teams.filter((tm) => submissionsByTeam[tm.id]).length;

  const filteredPayments =
    paymentStatusFilter === 'all'
      ? payments
      : payments.filter((p) => p.status === paymentStatusFilter);

  const paymentCounts = {
    all: payments.length,
    pending: payments.filter((p) => p.status === 'pending').length,
    confirmed: payments.filter((p) => p.status === 'confirmed').length,
    rejected: payments.filter((p) => p.status === 'rejected').length,
  };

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
            <span className="qt-admin-counter-value">{participationCounts.captain}</span>
            <span className="qt-admin-counter-label">{at.counters.captains}</span>
          </div>
          <div className="qt-admin-counter-card">
            <span className="qt-admin-counter-value">{participationCounts.member}</span>
            <span className="qt-admin-counter-label">{at.counters.members}</span>
          </div>
          <div className="qt-admin-counter-card">
            <span className="qt-admin-counter-value">{participationCounts.solo}</span>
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
          <div className="qt-admin-counter-card">
            <span className="qt-admin-counter-value">{freeCount}</span>
            <span className="qt-admin-counter-label">{at.counters.free}</span>
          </div>
          <div className="qt-admin-counter-card">
            <span className="qt-admin-counter-value">{submittedCount}</span>
            <span className="qt-admin-counter-label">{at.counters.submitted}</span>
          </div>
          <div className="qt-admin-counter-card">
            <span className="qt-admin-counter-value">{staffCount}</span>
            <span className="qt-admin-counter-label">{at.counters.staff}</span>
          </div>
        </div>

        {/* Вкладки (Tabs) */}
        <div className="qt-filter-pills" role="tablist" style={{ marginBottom: 24 }}>
          {[
            { id: 'payments', label: `${t.portal.admin.tabPayments} (${payments.length})` },
            { id: 'teams', label: `${t.portal.admin.tabTeams} (${teams.length})` },
            {
              id: 'registrations',
              label: `${t.portal.admin.tabRegistrations} (${participants.length})`,
            },
            { id: 'judging', label: (judgeText[language] || judgeText.ru).panel.title },
            { id: 'finalists', label: (finalText[language] || finalText.ru).admin.tab },
            { id: 'cases', label: caseT.admin.tab },
            { id: 'telegram', label: 'Telegram' },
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

        {tab === 'cases' && (
          <Suspense fallback={<p className="qt-small-muted">{t.portal.common.loading}</p>}>
            <CasesAdminPanel
              language={language}
              teams={teams}
              submissionsByTeam={submissionsByTeam}
              checksByTeam={checksByTeam}
              onCheck={runLinkCheck}
            />
          </Suspense>
        )}

        {/* ТАБ 1: ОПЛАТЫ */}
        {tab === 'payments' && (
          <>
            <div className="qt-filter-pills" style={{ marginBottom: 16 }}>
              {[
                { id: 'all', label: `${at.payments.filterAll} (${paymentCounts.all})` },
                { id: 'pending', label: `${at.payments.filterPending} (${paymentCounts.pending})` },
                {
                  id: 'confirmed',
                  label: `${at.payments.filterConfirmed} (${paymentCounts.confirmed})`,
                },
                { id: 'rejected', label: `${at.payments.filterRejected} (${paymentCounts.rejected})` },
              ].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`qt-pill ${paymentStatusFilter === item.id ? 'is-active' : ''}`}
                  onClick={() => setPaymentStatusFilter(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {payments.length === 0 ? (
              <div className="qt-empty-state">
                <p>{t.portal.admin.emptyPayments}</p>
              </div>
            ) : filteredPayments.length === 0 ? (
              <div className="qt-empty-state">
                <p>{at.payments.emptyFiltered}</p>
              </div>
            ) : (
              <div className="qt-admin-table-wrap">
                <table className="qt-admin-table">
                  <thead>
                    <tr>
                      <th>{t.portal.admin.teamCol}</th>
                      <th>{at.payments.colCaptain}</th>
                      <th>{at.payments.colAmount}</th>
                      <th>{at.payments.colCreated}</th>
                      <th>{at.payments.colFeeFlag}</th>
                      <th>{at.payments.colReceipt}</th>
                      <th>{t.portal.admin.statusCol}</th>
                      <th>{t.portal.admin.actionCol}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredPayments.map((p) => {
                      const tm = teamById(p.team_id);
                      const captain = captainForTeam(tm);
                      const needsFee = tm ? teamNeedsFee(tm.created_at, feeFreeUntil) : true;
                      const amountVal = needsFee ? feeAmount : 0;
                      const createdStr = tm?.created_at || p.created_at;
                      const isRejecting = rejectingId === p.id;
                      const statusLabel =
                        at.payments.statuses[p.status] ||
                        t.portal.common.paymentStatuses[p.status] ||
                        p.status;
                      return (
                        <tr key={p.id}>
                          <td data-label={t.portal.admin.teamCol}>
                            <strong>{teamNameById(p.team_id)}</strong>
                            <div className="qt-small-muted">{teamCaseById(p.team_id)}</div>
                          </td>
                          <td data-label={at.payments.colCaptain}>
                            {captain ? (
                              <div>
                                <div>{captain.full_name}</div>
                                {captain.phone && (
                                  <div className="qt-small-muted">{captain.phone}</div>
                                )}
                              </div>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td data-label={at.payments.colAmount}>
                            {amountVal != null ? formatKzt(amountVal) : '—'}
                          </td>
                          <td data-label={at.payments.colCreated}>
                            {createdStr ? new Date(createdStr).toLocaleString() : '—'}
                          </td>
                          <td data-label={at.payments.colFeeFlag}>
                            <span
                              className={`qt-admin-fee-pill ${
                                needsFee ? 'qt-admin-fee-paid' : 'qt-admin-fee-free'
                              }`}
                            >
                              {needsFee ? at.payments.feeRequired : at.payments.feeFree}
                            </span>
                          </td>
                          <td data-label={at.payments.colReceipt}>
                            {p.receipt_path ? (
                              <button
                                type="button"
                                className="qt-btn-secondary qt-btn-sm"
                                onClick={() => handleOpenReceipt(p)}
                                disabled={openingReceiptId === p.id}
                              >
                                <ExternalLink size={14} aria-hidden="true" />
                                {openingReceiptId === p.id
                                  ? at.payments.openingReceipt
                                  : at.payments.openReceiptBtn}
                              </button>
                            ) : p.kaspi_transaction_id ? (
                              <span className="qt-small-muted">
                                Kaspi ID: <strong>{p.kaspi_transaction_id}</strong>
                              </span>
                            ) : (
                              <span className="qt-small-muted">{at.payments.noReceipt}</span>
                            )}
                          </td>
                          <td data-label={t.portal.admin.statusCol}>
                            <span className={`qt-status-badge qt-status-${p.status}`}>
                              {statusLabel}
                            </span>
                            {p.status === 'rejected' && p.review_note && (
                              <div className="qt-admin-reject-note">{p.review_note}</div>
                            )}
                          </td>
                          <td data-label={t.portal.admin.actionCol}>
                            {p.status === 'confirmed' ? (
                              <span className="qt-confirmed-mark">
                                <CheckCircle2 size={15} aria-hidden="true" />
                                {t.portal.admin.confirmedLabel}
                              </span>
                            ) : isRejecting ? (
                              <div className="qt-admin-reject-box">
                                <input
                                  type="text"
                                  className="qt-inline-input"
                                  value={rejectNotes[p.id] || ''}
                                  onChange={(e) =>
                                    setRejectNotes((prev) => ({
                                      ...prev,
                                      [p.id]: e.target.value,
                                    }))
                                  }
                                  placeholder={at.payments.rejectNotePlaceholder}
                                  aria-label={at.payments.rejectNoteLabel}
                                  disabled={busyId === p.id}
                                />
                                <div className="qt-admin-pay-actions">
                                  <button
                                    type="button"
                                    className="qt-btn-danger-sm"
                                    onClick={() => handleRejectPayment(p)}
                                    disabled={busyId === p.id}
                                  >
                                    {busyId === p.id
                                      ? t.portal.common.saving
                                      : at.payments.rejectConfirmBtn}
                                  </button>
                                  <button
                                    type="button"
                                    className="qt-btn-ghost-sm"
                                    onClick={() => setRejectingId(null)}
                                    disabled={busyId === p.id}
                                  >
                                    {at.payments.cancelBtn}
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div className="qt-admin-pay-actions">
                                <button
                                  type="button"
                                  className="qt-regbtn qt-regbtn-sm"
                                  onClick={() => handleConfirmPayment(p)}
                                  disabled={busyId === p.id}
                                >
                                  {busyId === p.id
                                    ? t.portal.common.saving
                                    : at.payments.confirmBtn}
                                </button>
                                {p.status === 'pending' && (
                                  <button
                                    type="button"
                                    className="qt-btn-danger-sm"
                                    onClick={() => setRejectingId(p.id)}
                                    disabled={busyId === p.id}
                                  >
                                    {at.payments.rejectBtn}
                                  </button>
                                )}
                              </div>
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

        {/* ТАБ 2: КОМАНДЫ И СДАЧИ */}
        {tab === 'teams' && (
          <>
            <div className="qt-admin-toolbar">
              <div className="qt-admin-search-wrap">
                <Search size={15} className="qt-admin-search-icon" aria-hidden="true" />
                <input
                  type="search"
                  className="qt-admin-search-input"
                  placeholder={at.teamTools.search}
                  aria-label={at.teamTools.search}
                  value={teamQuery}
                  onChange={(event) => setTeamQuery(event.target.value)}
                />
              </div>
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

            {tq && (
              <p className="qt-small-muted" role="status">
                {at.teamTools.shown.replace('{n}', String(filteredTeams.length)).replace('{total}', String(teams.length))}
              </p>
            )}
            {teamNotice && <p className="qt-team-tools-done" role="status">{teamNotice}</p>}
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
                    {filteredTeams.map((tm) => {
                      const sub = submissionsByTeam[tm.id];
                      return (
                        <tr key={tm.id}>
                          <td data-label={t.portal.admin.teamCol}>
                            <strong>{tm.name}</strong>
                            <div className="qt-small-muted">
                              {at.participation.captain} · {captainForTeam(tm)?.full_name || tm.captain_id}
                            </div>
                            {tm.source === 'google_form' && (
                              <span className="qt-badge-source" title={at.source.teamHint}>
                                {at.source.badge}
                              </span>
                            )}
                            {tm.admin_notice !== undefined && (
                              <NoticeEditor
                                team={tm}
                                labels={at.notice}
                                onSaved={(row) => setTeams((prev) => prev.map((item) =>
                                  item.id === row.id ? { ...item, ...row } : item))}
                              />
                            )}
                            {rosters[tm.id] && (
                              <TeamTools
                                team={tm}
                                roster={rosters[tm.id]}
                                labels={at.teamTools}
                                roles={at.roles}
                                onChanged={(message) => {
                                  setTeamNotice(message || '');
                                  loadAll();
                                }}
                              />
                            )}
                          </td>
                          <td data-label={t.portal.admin.caseCol}>
                            {tm.case_id ? t.portal.common.cases[tm.case_id] || tm.case_id : '—'}
                            {sub && !tm.case_id && (
                              <div>
                                <span className="qt-status-badge qt-status-rejected">
                                  {at.teams.noCaseSubmission}
                                </span>
                                <p className="qt-small-warn">{at.teams.noCaseSubmissionHint}</p>
                              </div>
                            )}
                          </td>
                          <td data-label={t.portal.admin.statusCol}>
                            <span className="qt-tag">
                              {t.portal.common.teamStatuses[tm.status] || tm.status}
                            </span>
                            <div className="qt-small-muted">{feeLabel(tm)}</div>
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
                                <SubmissionPreview submission={sub} language={language} />
                                <AdminCheck
                                  ct={caseT}
                                  language={language}
                                  submission={sub}
                                  check={checksByTeam[tm.id]}
                                  busy={checkingId === tm.id}
                                  onRun={() => runLinkCheck(tm.id)}
                                />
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
        {tab === 'telegram' && <TelegramPanel language={language} />}

        {tab === 'judging' && (
          <Suspense fallback={<p className="qt-small-muted">{t.portal.common.loading}</p>}>
            <JudgeResultsPanel />
          </Suspense>
        )}

        {tab === 'finalists' && (
          <Suspense fallback={<p className="qt-small-muted">{t.portal.common.loading}</p>}>
            <FinalistsPanel language={language} caseNames={t.portal.common.cases} />
          </Suspense>
        )}

        {tab === 'registrations' && (
          <>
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
                  {['college', 'university'].map((level) => participants.some((reg) => reg.education_level === level) && (
                    <option key={level} value={level}>{at.education[level]}</option>
                  ))}
                </select>

                <select
                  className="qt-admin-select"
                  value={sourceFilter}
                  onChange={(e) => setSourceFilter(e.target.value)}
                  aria-label={at.source.label}
                >
                  <option value="all">{at.source.all}</option>
                  <option value="site">{at.source.site}</option>
                  <option value="google_form">{at.source.google_form}</option>
                </select>
              </div>

              <div className="qt-admin-toolbar-right">
                <button
                  type="button"
                  className="qt-admin-btn-csv"
                  onClick={handleDownloadParticipantsCsv}
                  disabled={filteredRegistrations.length === 0}
                >
                  <Download size={15} aria-hidden="true" />
                  <span>{at.actions.downloadParticipantsCsv}</span>
                </button>
              </div>
            </div>

            {/* Информация о фильтрации */}
            {(searchQuery ||
              participationFilter !== 'all' ||
              roleFilter !== 'all' ||
              gradeFilter !== 'all' ||
              sourceFilter !== 'all') && (
              <div className="qt-admin-results-info">
                <span>
                  {at.filters.showing
                    .replace('{count}', String(filteredRegistrations.length))
                    .replace('{total}', String(participants.length))}
                </span>
                <button
                  type="button"
                  className="qt-admin-reset-link"
                  onClick={() => {
                    setSearchQuery('');
                    setParticipationFilter('all');
                    setRoleFilter('all');
                    setGradeFilter('all');
                    setSourceFilter('all');
                  }}
                >
                  {at.filters.reset}
                </button>
              </div>
            )}

            {participants.length === 0 ? (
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
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRegistrations.map((reg) => {
                      const actual = actualParticipation(reg);
                      return (
                        <tr key={reg.id}>
                          <td data-label={at.table.fullName}>
                            <strong>{reg.full_name}</strong>
                            {reg.source === 'google_form' && (
                              <span className="qt-badge-source" title={at.source.hint}>
                                {at.source.badge}
                              </span>
                            )}
                          </td>
                          <td data-label={at.table.participation}>
                            <span className={`qt-badge-participation qt-badge-${actual}`}>
                              {actual === 'captain' && <Crown size={12} aria-hidden="true" />}
                              {actual === 'member' && <Users size={12} aria-hidden="true" />}
                              {at.participation[actual]}
                            </span>
                            {reg.participation && reg.participation !== actual && (
                              <div className="qt-small-muted">
                                {at.table.registeredAs.replace(
                                  '{value}',
                                  at.participation[reg.participation] || reg.participation,
                                )}
                              </div>
                            )}
                          </td>
                          <td data-label={at.table.preferredRole}>
                            {reg.preferred_role ? (
                              <span className="qt-badge-role">{roleLabel(reg)}</span>
                            ) : (
                              <span className="qt-small-muted">{at.roles.none}</span>
                            )}
                          </td>
                          <td data-label={at.table.school}>
                            {reg.school_or_university || '—'}
                          </td>
                          <td data-label={at.table.grade}>
                            {studyLabel(reg) || '—'}
                          </td>
                          <td data-label={at.table.phone}>{reg.phone || '—'}</td>
                          <td data-label={at.table.birthDate}>{reg.birth_date || '—'}</td>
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

function NoticeEditor({ team, labels, onSaved }) {
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  const original = team.admin_notice || '';
  const message = (draft ?? original).trim();

  const submit = async (event) => {
    event.preventDefault();
    if (saving || message === original) return;
    setSaving(true);
    setStatus('');
    try {
      const { data, error } = await supabase
        .from('teams')
        .update({ admin_notice: message || null })
        .eq('id', team.id)
        .eq('name', team.name)
        .select('id, admin_notice')
        .single();
      if (error) {
        setStatus('error');
        return;
      }
      onSaved(data);
      setDraft(null);
      setStatus(data.admin_notice ? 'saved' : 'cleared');
    } catch {
      setStatus('error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <details className="qt-notice-editor">
      <summary>{labels.label}{team.admin_notice && ' •'}</summary>
      <form onSubmit={submit} className="qt-form">
        <label className="qt-field">
          <span className="qt-field-head">
            {team.name}
            <span className="qt-counter">{(draft ?? original).length}/500</span>
          </span>
          <textarea
            id={`team-notice-${team.id}`}
            aria-label={`${labels.label} · ${team.name}`}
            value={draft ?? original}
            maxLength={500}
            rows={4}
            disabled={saving}
            onChange={(event) => {
              setDraft(event.target.value);
              setStatus('');
            }}
          />
        </label>
        <div className="qt-form-actions">
          <button type="submit" className="qt-btn-primary" disabled={saving || message === original}>
            {message || !original ? labels.save : labels.clear}
          </button>
        </div>
        {status && <span role={status === 'error' ? 'alert' : 'status'}>{labels[status]}</span>}
      </form>
    </details>
  );
}

// Roster and actions for one team. Every action reports through `status` next to it;
// a change that alters the list calls onChanged so the page reloads its data.
function TeamTools({ team, roster, labels, roles, onChanged }) {
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState('');
  const [status, setStatus] = useState(null);
  const fail = (error) => setStatus({ error: true, text: labels.errors[errorCode(error)] });

  async function act(key, run, done) {
    if (busy) return;
    setBusy(key);
    setStatus(null);
    try {
      const { data, error } = await run();
      if (error) return fail(error);
      await done(data);
    } catch (error) {
      fail(error);
    } finally {
      setBusy('');
    }
  }

  const rename = (event) => {
    event.preventDefault();
    act('rename', () => renameTeam(team.id, name), () => {
      setName('');
      onChanged(labels.done.renamed);
    });
  };
  const remove = (member) => {
    if (!window.confirm(labels.removeConfirm.replace('{name}', member.full_name).replace('{team}', team.name))) return;
    act('remove-' + member.profile_id, () => removeMember(team.id, member.profile_id), () => onChanged(labels.done.removed));
  };
  const send = (audience) => act('send-' + audience, () => messageTeam(text.trim(), audience, team.id), async (id) => {
    await broadcast(id);
    setText('');
    setStatus({ error: false, text: labels.done.sent });
  });
  const removeTeam = (event) => {
    event.preventDefault();
    act('delete', () => deleteTeam(team.id, confirm), () => onChanged(labels.done.deleted.replace('{team}', team.name)));
  };

  return (
    <details className="qt-notice-editor qt-team-tools">
      <summary>{labels.summary} · {roster.members.length}</summary>
      <ul className="qt-team-tools-list">
        {roster.members.map((member) => (
          <li key={member.profile_id}>
            <strong>{member.full_name}</strong>
            {member.captain && <span className="qt-tag">{labels.captain}</span>}
            <div className="qt-small-muted">
              {[roles[member.role_in_team] || member.role_in_team, member.phone, member.email, member.telegram && '@' + member.telegram].filter(Boolean).join(' · ')}
            </div>
            <div className="qt-small-muted">{member.telegram_link ? labels.tgLinked : labels.tgMissing}</div>
            {!member.captain && (
              <button type="button" className="qt-btn-danger-sm" disabled={Boolean(busy)} onClick={() => remove(member)}>
                {labels.remove}
              </button>
            )}
          </li>
        ))}
      </ul>
      {roster.expected.length > 0 && (
        <>
          <p className="qt-small-muted">{labels.expected}</p>
          <ul className="qt-team-tools-list">
            {roster.expected.map((person) => (
              <li key={person.full_name + person.telegram}>
                {person.full_name}{person.telegram && <span className="qt-small-muted"> · @{person.telegram}</span>}
              </li>
            ))}
          </ul>
        </>
      )}

      <form className="qt-form" onSubmit={rename}>
        <label className="qt-field">
          <span>{labels.renameLabel}</span>
          <input value={name} maxLength={80} disabled={Boolean(busy)} placeholder={team.name}
            onChange={(event) => setName(event.target.value)} />
        </label>
        <button type="submit" className="qt-btn-secondary" disabled={Boolean(busy) || name.trim().length < 2}>
          {labels.rename}
        </button>
      </form>

      <div className="qt-form">
        <label className="qt-field">
          <span>{labels.message}</span>
          <textarea rows={3} maxLength={4096} value={text} aria-label={labels.messageLabel} disabled={Boolean(busy)}
            onChange={(event) => setText(event.target.value)} />
        </label>
        <div className="qt-form-actions">
          <button type="button" className="qt-btn-primary" disabled={Boolean(busy) || !text.trim()} onClick={() => send('team_captain')}>
            {busy === 'send-team_captain' ? labels.sending : labels.toCaptain}
          </button>
          <button type="button" className="qt-btn-secondary" disabled={Boolean(busy) || !text.trim()} onClick={() => send('team')}>
            {busy === 'send-team' ? labels.sending : labels.toTeam}
          </button>
        </div>
      </div>

      <form className="qt-form qt-team-tools-danger" onSubmit={removeTeam}>
        <strong>{labels.deleteTitle}</strong>
        <p className="qt-small-muted">{labels.deleteHint}</p>
        <label className="qt-field">
          <span>{labels.deleteLabel}</span>
          <input value={confirm} disabled={Boolean(busy)} autoComplete="off" onChange={(event) => setConfirm(event.target.value)} />
        </label>
        <button type="submit" className="qt-btn-danger-sm" disabled={Boolean(busy) || confirm !== team.name}>
          {labels.deleteTitle}
        </button>
      </form>

      {status && <p role={status.error ? 'alert' : 'status'} className={status.error ? 'qt-small-warn' : 'qt-team-tools-done'}>{status.text}</p>}
    </details>
  );
}

function TelegramPanel({ language }) {
  const t = telegramText[language] || telegramText.ru;
  const [overview, setOverview] = useState(null);
  const [audience, setAudience] = useState('captains');
  const [text, setText] = useState('');
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const date = value => new Date(value).toLocaleString(language === 'kz' ? 'kk-KZ' : language);
  const bodyStyle = { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' };

  const refresh = useCallback(() => telegramOverview().then(result => {
    if (result.error) setNotice('error');
    else setOverview(result.data);
  }), []);

  useEffect(() => { refresh(); }, [refresh]);

  async function send(existingId) {
    setBusy(true);
    setNotice('sending');
    try {
      let id = existingId;
      if (!id) {
        const result = await createAnnouncement(text.trim(), audience);
        if (result.error) throw result.error;
        id = result.data;
        setPreview(false);
        setText('');
      }
      await broadcast(id);
      setNotice('done');
    } catch {
      setNotice('error');
    } finally {
      await refresh();
      setBusy(false);
    }
  }

  return (
    <section id="telegram-panel" className="qt-form" aria-label="Telegram">
      <div className="qt-form-actions">
        {overview && <strong>
          {t.linkedCount} · {overview.linked} / {t.chats} · {overview.chats} ({t.members} · {overview.members}) / {t.blocked} · {overview.blocked}
        </strong>}
        <button type="button" className="qt-btn-secondary" disabled={busy}
          onClick={() => { setNotice(''); refresh(); }}>{t.refresh}</button>
      </div>
      {notice && <p role={notice === 'error' ? 'alert' : 'status'}>{t[notice]}</p>}
      {overview && (
        <>
          <form className="qt-elevated-card qt-form" onSubmit={event => {
            event.preventDefault();
            if (text.trim() && !busy) setPreview(true);
          }}>
            <h2 className="qt-portal-h2">{preview ? t.preview : t.announce}</h2>
            {preview ? (
              <>
                <strong>{t.groups[audience]}</strong>
                <p style={bodyStyle}>{text.trim()}</p>
                <div className="qt-form-actions">
                  <button type="button" className="qt-btn-primary" disabled={busy} onClick={() => send()}>{t.confirm}</button>
                  <button type="button" className="qt-btn-secondary" disabled={busy} onClick={() => setPreview(false)}>{t.edit}</button>
                </div>
              </>
            ) : (
              <>
                <label className="qt-field">
                  <span>{t.audience}</span>
                  <select value={audience} disabled={busy} onChange={event => setAudience(event.target.value)}>
                    {Object.entries(t.groups).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                  </select>
                </label>
                <label className="qt-field">
                  <span>{t.text} · {text.length}/4096</span>
                  <textarea rows={5} maxLength={4096} required disabled={busy} value={text} onChange={event => setText(event.target.value)} />
                </label>
                <div className="qt-form-actions">
                  <button type="submit" className="qt-btn-primary" disabled={busy || !text.trim()}>{t.preview}</button>
                </div>
              </>
            )}
          </form>
          <section className="qt-elevated-card qt-form">
            <h2 className="qt-portal-h2">{t.history}</h2>
            {!overview.history.length && <p>{t.empty}</p>}
            {overview.history.map(row => (
              <article className="qt-subpanel" key={row.id}>
                <strong>{date(row.created_at)} · {t.groups[row.audience]}</strong>
                <p style={bodyStyle}>{row.body}</p>
                <p>{t.sent} · {row.sent} / {t.errors} · {row.errors} / {t.remaining} · {row.remaining}</p>
                {row.remaining > 0 && (
                  <button type="button" className="qt-btn-secondary" disabled={busy} onClick={() => send(row.id)}>{t.resume}</button>
                )}
              </article>
            ))}
          </section>
          <section className="qt-elevated-card qt-form">
            <h2 className="qt-portal-h2">{t.questions}</h2>
            {!overview.questions.length && <p>{t.empty}</p>}
            {overview.questions.map(row => (
              <article key={row.id} className="qt-subpanel" style={bodyStyle}>
                <strong>{date(row.created_at)} · {row.sender}</strong>
                <p>{row.body}</p>
                {!row.forwarded && <p>{t.failed}</p>}
                {row.replies?.map((reply, i) => (
                  <p key={i}>{t.reply} · {reply.body} {!reply.delivered && ' · ' + t.failed}</p>
                ))}
              </article>
            ))}
          </section>
        </>
      )}
    </section>
  );
}
