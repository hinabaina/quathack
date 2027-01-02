import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  CalendarClock,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  Compass,
  Copy,
  CreditCard,
  Crown,
  FileUp,
  DoorOpen,
  Inbox,
  LogOut,
  RefreshCw,
  Search,
  Shield,
  Upload,
  User,
  UserPlus,
  UserRoundPen,
  Users,
} from 'lucide-react';
import {
  FEE_FREE_UNTIL,
  KASPI_RECIPIENT,
  teamCreationClosed,
  ROLES,
  TEAM_FEE_KZT,
  teamNeedsFee,
} from '../../shared/registration.js';
import {
  cancelJoinRequest,
  joinTeamByCode,
  leaveTeam,
  listMyRequests,
  respondJoinRequest,
} from '../lib/community.js';
import { isBeforeSubmissionDeadline } from '../config';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { usePortalLanguage } from '../hooks/usePortalLanguage';
import { DeadlineCountdown } from '../components/DeadlineCountdown';
import { InAppBrowserNote } from '../components/InAppBrowserNote';
import { useCases } from '../hooks/useCases';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { authText } from '../i18n/auth';
import { casesText } from '../i18n/cases';
import { communityText, educationText, errorText, fill, formatDateTime } from '../i18n/community';
import { getTeamForViewer, normalizeRequests, useRegistrationSettings } from './communityHooks';
import { ConfirmButton, JoinCodeBox, LiveStatus, RequestItem } from './communityShared';
import { CaptainNotice, TeamNameForm } from './TeamNameForm';
import CertificateCard from './CertificateCard';
import CompleteProfileCard from './CompleteProfileCard';
import { FinalInvite, FinalRoster } from './FinalRoster';
import FinalistCard from './FinalistCard';
import TeamResultCard from './TeamResultCard';
import { JOIN_CODE_RE, clearInviteCode, normalizeJoinCode, readInviteCode } from '../lib/invite';
import { botUrl, telegramCode, telegramStatus } from '../lib/telegram';
import { telegramText } from '../i18n/telegram';
import '../styles/portal.css';


const MAX_RECEIPT_BYTES = 5 * 1024 * 1024;
const ALLOWED_RECEIPT_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
  'application/pdf',
]);
const ALLOWED_RECEIPT_EXT = new Set(['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif', 'pdf']);
const RECEIPT_ACCEPT_ATTR =
  '.jpg,.jpeg,.png,.webp,.heic,.heif,.pdf,image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf';

function sanitizeReceiptFilename(filename) {
  const base = String(filename || 'receipt').split(/[/\\]/).pop() || 'receipt';
  const dotIdx = base.lastIndexOf('.');
  const rawStem = dotIdx > 0 ? base.slice(0, dotIdx) : base;
  const rawExt = dotIdx > 0 ? base.slice(dotIdx + 1).toLowerCase().replace(/[^a-z0-9]/g, '') : '';
  const safeStem =
    rawStem
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 60) || 'receipt';
  return rawExt ? `${safeStem}.${rawExt}` : safeStem;
}

function validateReceiptFile(file, cabinetText) {
  if (!file) return cabinetText.receiptFileRequired;
  const ext = String(file.name || '').split('.').pop()?.toLowerCase() || '';
  const mime = String(file.type || '').toLowerCase();
  const mimeOk = mime && mime !== 'application/octet-stream' ? ALLOWED_RECEIPT_MIME.has(mime) : false;
  const extOk = ALLOWED_RECEIPT_EXT.has(ext);
  if ((!mime || mime === 'application/octet-stream' ? !extOk : !mimeOk) || (ext && !extOk)) {
    return cabinetText.receiptFileErrorType;
  }
  if (file.size > MAX_RECEIPT_BYTES) {
    return cabinetText.receiptFileErrorSize;
  }
  return '';
}

function formatKzt(amount) {
  return `${Number(amount || 0).toLocaleString('ru-RU')} ₸`;
}

export default function CabinetPage() {
  const { language, t } = usePortalLanguage();
  useDocumentTitle('cabinet');
  const at = authText[language] || authText.ru;
  const ct = communityText[language] || communityText.ru;
  const caseT = casesText[language] || casesText.ru;
  const { isConfigured, user, profile, isAdmin, loading: authLoading, refreshProfile, signOut } = useAuth();

  const [team, setTeam] = useState(null);
  const [roster, setRoster] = useState([]);
  const [payment, setPayment] = useState(null);
  const [submission, setSubmission] = useState(null);
  // People named in the Google Forms application who have not joined yet (empty for site teams).
  const [expectedMembers, setExpectedMembers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Create team form
  const [teamName, setTeamName] = useState('');
  const [creatingTeam, setCreatingTeam] = useState(false);
  // Paid period: the receipt is attached in the create-team form, before the team exists.
  const [createReceiptFile, setCreateReceiptFile] = useState(null);
  const [createReceiptError, setCreateReceiptError] = useState('');

  // Join team form
  // A person who came by a captain's link finds the code already filled in.
  const [joinCode, setJoinCode] = useState(readInviteCode);
  const [joinRoleOverride, setJoinRoleOverride] = useState(null);
  const [joiningTeam, setJoiningTeam] = useState(false);

  // Payment / receipt upload form
  const [receiptFile, setReceiptFile] = useState(null);
  const [receiptError, setReceiptError] = useState('');
  const [uploadStage, setUploadStage] = useState(''); // '' | 'uploading' | 'saving'
  const [paymentSuccess, setPaymentSuccess] = useState(false);

  const [copied, setCopied] = useState(false);
  const [copiedPhone, setCopiedPhone] = useState(false);
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');

  // Applications and invitations
  const [requests, setRequests] = useState([]);
  const [requestsError, setRequestsError] = useState(null);
  const [busyRequestId, setBusyRequestId] = useState(null);

  const [leaving, setLeaving] = useState(false);

  const createTeamInputRef = useRef(null);
  const joinTeamInputRef = useRef(null);
  const paymentInputRef = useRef(null);

  const [reloadTick, setReloadTick] = useState(0);
  const loadCabinetData = useCallback(() => {
    setReloadTick((n) => n + 1);
  }, []);
  const settings = useRegistrationSettings(reloadTick);
  const cases = useCases(Boolean(user));
  // Fee and free period from registration_settings; the built-in values apply until it has loaded.
  const feeAmount = settings?.team_fee_kzt ?? TEAM_FEE_KZT;
  const feeFreeUntil = settings?.fee_free_until || FEE_FREE_UNTIL;
  const teamsClosed = teamCreationClosed(settings?.teams_close_at);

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
          setExpectedMembers([]);
          setError('');
          setLoading(false);
          return;
        }

        const [teamRes, rosterRes, payRes, subRes, expectedRes, publicRes] = await Promise.all([
          supabase
            .from('teams')
            .select('id, name, case_id, captain_id, status, created_at')
            .eq('id', membership.team_id)
            .maybeSingle(),
          supabase.rpc('get_team_roster', { p_team_id: membership.team_id }),
          supabase
            .from('payments')
            .select(
              'id, team_id, kaspi_transaction_id, amount, amount_kzt, receipt_path, receipt_uploaded_at, status, confirmed_at, reviewed_at, review_note, created_at',
            )
            .eq('team_id', membership.team_id)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle(),
          supabase
            .from('submissions')
            .select('id, updated_at, links_verified')
            .eq('team_id', membership.team_id)
            .maybeSingle(),
          supabase.rpc('pending_team_members', { p_team_id: membership.team_id }),
          // The join code is not readable from the teams table; the RPC returns it to team members only.
          getTeamForViewer(membership.team_id, user.id),
        ]);

        if (!active) return;
        if (teamRes.error) {
          setError(teamRes.error.message);
          setLoading(false);
          return;
        }

        setError(publicRes.error ? errorText(ct, publicRes.error) : '');
        setTeam(teamRes.data ? {
          ...teamRes.data,
          join_code: publicRes.data?.join_code || null,
          admin_notice: publicRes.data?.admin_notice || null,
        } : null);
        setRoster(Array.isArray(rosterRes.data) ? rosterRes.data : []);
        setPayment(payRes.data || null);
        setSubmission(subRes.data || null);
        setExpectedMembers(!expectedRes.error && Array.isArray(expectedRes.data) ? expectedRes.data : []);
      } catch {
        if (active) setError(t.portal.common.networkError);
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [authLoading, user, reloadTick, ct, t.portal.common.networkError]);

  useEffect(() => {
    if (authLoading || !user) return undefined;
    let active = true;
    listMyRequests()
      .catch(() => ({ data: null, error: { code: 'network' } }))
      .then(({ data, error: reqErr }) => {
        if (!active) return;
        setRequestsError(reqErr || null);
        setRequests(reqErr ? [] : normalizeRequests(data, user.id));
      });
    return () => {
      active = false;
    };
  }, [authLoading, user, reloadTick]);

  const effectiveLoading = authLoading || (Boolean(user) && isConfigured && loading);

  const isCaptain = Boolean(team && user && team.captain_id === user.id);
  // Finalists see only what the final needs: the fee and the online submission are over for them.
  const isFinalist = team?.status === 'finalist';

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

    if (receiptFirst) {
      const receiptErr = validateReceiptFile(createReceiptFile, at.cabinet);
      if (receiptErr) {
        setCreateReceiptError(receiptErr);
        return;
      }
    }

    setCreatingTeam(true);
    try {
      let createErr = null;
      if (receiptFirst) {
        // The receipt goes to receipts/<new team id>/ first; the RPC then creates the team and its pending payment.
        const teamId = crypto.randomUUID();
        const objectPath = `${teamId}/${sanitizeReceiptFilename(createReceiptFile.name)}`; // a fresh folder per team
        const { error: uploadErr } = await supabase.storage
          .from('receipts')
          .upload(objectPath, createReceiptFile, { contentType: createReceiptFile.type || undefined, upsert: false });
        if (uploadErr) {
          setCreateReceiptError(uploadErr.message);
          return;
        }
        ({ error: createErr } = await supabase.rpc('create_team_with_receipt', {
          p_team_id: teamId,
          p_name: teamName.trim(),
          p_receipt_path: objectPath,
        }));
      } else {
        // The case is chosen later, after the cases are published (case_id stays null).
        ({ error: createErr } = await supabase.from('teams').insert({
          name: teamName.trim(),
          captain_id: user.id,
          status: 'draft',
        }));
      }

      if (createErr) {
        // A page opened before the free period ended: show the receipt field now.
        if (createErr.message === 'receipt_required') setReceiptForced(true);
        setActionError(errorText(ct, createErr));
        return;
      }

      setTeamName('');
      setCreateReceiptFile(null);
      setCreateReceiptError('');
      setNotice('');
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

    const code = normalizeJoinCode(joinCode);
    if (!JOIN_CODE_RE.test(code)) {
      setActionError(ct.cabinet.codeInvalid);
      return;
    }

    setJoiningTeam(true);
    try {
      const { error: joinErr } = await joinTeamByCode(code, joinRole);

      if (joinErr) {
        setActionError(errorText(ct, joinErr));
        return;
      }

      clearInviteCode();
      setJoinCode('');
      setNotice(ct.cabinet.joined);
      await refreshProfile();
      await loadCabinetData();
    } catch {
      setActionError(t.portal.common.networkError);
    } finally {
      setJoiningTeam(false);
    }
  };

  const sendingPayment = Boolean(uploadStage);
  // After the free period a team is created only together with its receipt (create_team_with_receipt).
  // The page time is taken on open; the server enforces the same rule at the exact moment.
  const [openedAtMs] = useState(() => Date.now());
  const [receiptForced, setReceiptForced] = useState(false);
  const receiptFirst = receiptForced || openedAtMs > Date.parse(feeFreeUntil);

  const handleReceiptFileChange = (event) => {
    const file = event.target.files?.[0] || null;
    setPaymentSuccess(false);
    setActionError('');
    if (!file) {
      setReceiptFile(null);
      setReceiptError('');
      return;
    }
    const validationErr = validateReceiptFile(file, at.cabinet);
    if (validationErr) {
      setReceiptFile(null);
      setReceiptError(validationErr);
      return;
    }
    setReceiptError('');
    setReceiptFile(file);
  };

  const handleSubmitPayment = async (event) => {
    event.preventDefault();
    if (!supabase || !team || !isCaptain || sendingPayment) return;
    setActionError('');
    setReceiptError('');
    setPaymentSuccess(false);

    const validationErr = validateReceiptFile(receiptFile, at.cabinet);
    if (validationErr) {
      setReceiptError(validationErr);
      return;
    }

    const objectPath = `${team.id}/${Date.now()}-${sanitizeReceiptFilename(receiptFile.name)}`;
    setUploadStage('uploading');
    try {
      const { error: uploadErr } = await supabase.storage
        .from('receipts')
        .upload(objectPath, receiptFile, {
          contentType: receiptFile.type || undefined,
          upsert: false,
        });

      if (uploadErr) {
        setActionError(uploadErr.message);
        return;
      }

      setUploadStage('saving');
      const uploadedAt = new Date().toISOString();
      let payErr = null;
      const previousPath = payment?.status === 'pending' ? payment.receipt_path : null;

      if (payment?.status === 'pending') {
        const res = await supabase
          .from('payments')
          .update({
            receipt_path: objectPath,
            amount_kzt: feeAmount,
            receipt_uploaded_at: uploadedAt,
            kaspi_transaction_id: null,
          })
          .eq('id', payment.id);
        payErr = res.error;
      } else {
        const res = await supabase.from('payments').insert({
          team_id: team.id,
          receipt_path: objectPath,
          amount_kzt: feeAmount,
          receipt_uploaded_at: uploadedAt,
          status: 'pending',
        });
        payErr = res.error;
      }

      if (payErr) {
        await supabase.storage.from('receipts').remove([objectPath]).catch(() => {});
        setActionError(payErr.message);
        return;
      }

      if (previousPath && previousPath !== objectPath) {
        await supabase.storage.from('receipts').remove([previousPath]).catch(() => {});
      }

      setReceiptFile(null);
      if (paymentInputRef.current) {
        paymentInputRef.current.value = '';
      }
      setPaymentSuccess(true);
      await loadCabinetData();
    } catch {
      setActionError(t.portal.common.networkError);
    } finally {
      setUploadStage('');
    }
  };

  const handleRespond = async (request, accept) => {
    if (busyRequestId) return;
    setBusyRequestId(request.id);
    setActionError('');
    const { error: respondErr } = await respondJoinRequest(request.id, accept);
    setBusyRequestId(null);
    if (respondErr) {
      setActionError(errorText(ct, respondErr));
      return;
    }
    setNotice(
      accept
        ? request.kind === 'invite'
          ? ct.cabinet.accepted
          : ct.cabinet.acceptedCaptain
        : ct.cabinet.declined,
    );
    if (accept) await refreshProfile();
    loadCabinetData();
  };

  const handleCancelRequest = async (request) => {
    if (busyRequestId) return;
    setBusyRequestId(request.id);
    setActionError('');
    const { error: cancelErr } = await cancelJoinRequest(request.id);
    setBusyRequestId(null);
    if (cancelErr) {
      setActionError(errorText(ct, cancelErr));
      return;
    }
    setNotice(ct.cabinet.cancelled);
    loadCabinetData();
  };

  const handleLeaveTeam = async () => {
    if (leaving) return;
    setLeaving(true);
    setActionError('');
    const { error: leaveErr } = await leaveTeam();
    setLeaving(false);
    if (leaveErr) {
      setActionError(
        leaveErr.code === 'not_eligible' ? ct.cabinet.leaveCaptainBlocked : errorText(ct, leaveErr),
      );
      return;
    }
    setNotice(ct.cabinet.left);
    await refreshProfile();
    loadCabinetData();
  };

  const handleTeamChanged = async (text) => {
    setNotice(text);
    await refreshProfile();
    loadCabinetData();
  };

  const handleCopyTeamId = async () => {
    if (!team?.join_code) return;
    try {
      await navigator.clipboard.writeText(team.join_code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleCopyKaspiPhone = async () => {
    try {
      await navigator.clipboard.writeText(KASPI_RECIPIENT.phone);
      setCopiedPhone(true);
      setTimeout(() => setCopiedPhone(false), 1800);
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

  // Organizer and jury accounts do not join teams: show their tools instead of the participant flow.
  if (['admin', 'judge', 'staff'].includes(profile?.role)) {
    return (
      <section className="qt-page qt-portal-shell">
        <div className="qt-container">
          <div className="qt-portal-head">
            <div>
              <div className="qt-card-tag">{t.portal.common.roles[profile.role] || profile.role}</div>
              <h1 className="qt-portal-h1">{ct.cabinet.staffTitle}</h1>
              <p className="qt-portal-sub">{ct.cabinet.staffDesc}</p>
            </div>
            <div className="qt-portal-head-actions">
              <button type="button" className="qt-btn-secondary" onClick={signOut}>
                <LogOut size={15} aria-hidden="true" />
                {t.portal.nav.logout}
              </button>
            </div>
          </div>
          <div className="qt-portal-head-actions">
            {(profile.role === 'admin' || profile.role === 'judge') && (
              <Link to="/judge" className="qt-regbtn qt-regbtn-sm">
                <CheckCircle2 size={16} aria-hidden="true" />
                {t.portal.common.roles.judge}
              </Link>
            )}
            {isAdmin && (
              <Link to="/admin" className="qt-btn-primary">
                <Shield size={15} aria-hidden="true" />
                {t.portal.nav.admin}
              </Link>
            )}
            <Link to="/cabinet/cases" className="qt-btn-secondary">
              <BookOpen size={15} aria-hidden="true" />
              {caseT.open}
            </Link>
            <Link to="/teams" className="qt-btn-secondary">
              <Users size={15} aria-hidden="true" />
              {ct.cabinet.findTeams}
            </Link>
            <Link to="/people" className="qt-btn-secondary">
              <Search size={15} aria-hidden="true" />
              {ct.cabinet.findPeople}
            </Link>
          </div>
        </div>
      </section>
    );
  }

  const needsFee = team ? teamNeedsFee(team.created_at, feeFreeUntil) : false;

  const paymentStatusKey =
    payment?.status === 'confirmed'
      ? 'confirmed'
      : payment?.status === 'pending'
        ? 'pending'
        : payment?.status === 'rejected'
          ? 'rejected'
          : 'none';

  const paymentBadgeText = !needsFee
    ? at.cabinet.feeFreeBadge
    : paymentStatusKey === 'pending'
      ? at.cabinet.paymentStatusPending
      : paymentStatusKey === 'confirmed'
        ? at.cabinet.paymentStatusConfirmed
        : paymentStatusKey === 'rejected'
          ? at.cabinet.paymentStatusRejectedNoNote
          : t.portal.common.paymentStatuses.none;

  const paymentBadgeClass = !needsFee ? 'qt-status-confirmed' : `qt-status-${paymentStatusKey}`;

  const nextStepVariant =
    participation === 'captain' && !teamsClosed
      ? 'captain'
      : participation === 'member' || participation === 'captain'
        ? 'member'
        : 'solo';

  // Accounts imported from the application form complete birth date and studies first.
  const needsCompletion =
    profile?.source === 'google_form' && (!profile.birth_date || (!profile.grade && !profile.course));

  const displayName = profile?.full_name || user.email;
  const roleLabel = t.portal.common.roles[profile?.role || 'participant'];
  const participationLabel = team
    ? at.cabinet.participationLabels[isCaptain ? 'captain' : 'member']
    : at.cabinet.summaryNoTeam;
  const submissionOpen = isBeforeSubmissionDeadline(settings?.submission_deadline);
  const caseTitle = team?.case_id ? cases.titleOf(team.case_id, language, ct.common.cases[team.case_id]) : '';
  const casesOpenDate = cases.publishAtMs ? formatDateTime(new Date(cases.publishAtMs).toISOString(), language) : '';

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
          <Link to="/profile" className="qt-regbtn qt-regbtn-sm">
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
          <Link to="/people" className="qt-btn-secondary">
            {ct.cabinet.findPeople}
          </Link>
        </>
      ),
    };
  } else if (!submissionOpen && (!team.case_id || !submission)) {
    nextStep = {
      icon: CalendarClock,
      title: t.portal.submit.closedBanner,
      desc: t.portal.submit.closedDesc,
      action: null,
    };
  } else if (!team.case_id) {
    nextStep = {
      icon: CalendarClock,
      title: cases.published
        ? caseT.cabinet.chooseTitle
        : casesOpenDate ? fill(caseT.cabinet.waitTitle, { date: casesOpenDate }) : caseT.lockedNoDate,
      desc: cases.published ? ct.cabinet.caseChoiceHint : caseT.cabinet.waitDesc,
      action: (
        <Link to="/cabinet/cases" className="qt-regbtn qt-regbtn-sm">
          {cases.published ? caseT.cabinet.openAll : caseT.open}
          <ArrowRight size={16} aria-hidden="true" />
        </Link>
      ),
    };
  } else if (needsFee && (paymentStatusKey === 'none' || paymentStatusKey === 'rejected')) {
    nextStep = {
      icon: CreditCard,
      title:
        paymentStatusKey === 'rejected'
          ? at.cabinet.nextStepPayRejectedTitle
          : isCaptain
            ? at.cabinet.nextStepPayCaptainTitle
            : at.cabinet.nextStepPayMemberTitle,
      desc:
        paymentStatusKey === 'rejected'
          ? at.cabinet.nextStepPayRejectedDesc
          : isCaptain
            ? at.cabinet.nextStepPayCaptainDesc.replace('{amount}', formatKzt(feeAmount))
            : at.cabinet.nextStepPayMemberDesc.replace('{amount}', formatKzt(feeAmount)),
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
  } else if (needsFee && paymentStatusKey === 'pending' && !submission) {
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

  if (needsCompletion) {
    nextStep = { icon: UserRoundPen, title: ct.cabinet.complete.title, desc: ct.cabinet.complete.desc, action: null };
  }

  const NextStepIcon = nextStep.icon;
  const incomingRequests = requests.filter((r) => r.direction === 'incoming' && r.status === 'pending');
  const outgoingRequests = requests.filter((r) => r.direction === 'outgoing' && r.status === 'pending');

  return (
    <section className="qt-page qt-portal-shell">
      <div className="qt-container">
        <InAppBrowserNote text={caseT.inApp} />
        {isCaptain && <CaptainNotice ct={ct} message={team.admin_notice} />}
        <div className="qt-portal-head">
          <div>
            <div className="qt-card-tag">{t.portal.cabinet.kicker}</div>
            <h1 className="qt-portal-h1">{t.portal.cabinet.title}</h1>
          </div>

          <div className="qt-portal-head-actions">
            {!isFinalist && (
              <>
                <Link to="/cabinet/cases" className="qt-regbtn qt-regbtn-sm">
                  <BookOpen size={16} aria-hidden="true" />
                  {caseT.open}
                </Link>
                <Link to="/people" className="qt-btn-secondary">
                  <Users size={15} aria-hidden="true" />
                  {ct.cabinet.findPeople}
                </Link>
              </>
            )}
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

        {cases.published && !isFinalist && (
          <DeadlineCountdown ct={caseT} language={language} deadlineIso={settings?.submission_deadline} offsetMs={cases.offsetMs} submitted={Boolean(submission)} />
        )}

        {isFinalist && <FinalistCard team={team} language={language} retryLabel={t.portal.common.retry} />}
        <CertificateCard teamId={team?.id || ''} language={language} retryLabel={t.portal.common.retry} />
        {team && <TeamResultCard teamId={team.id} cases={cases.cases} language={language} retryLabel={t.portal.common.retry} />}

        {/* Top Summary: who I am, my team status, next step */}
        {!isFinalist && (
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
                  <span className={`qt-status-badge ${paymentBadgeClass}`}>
                    {paymentBadgeText}
                  </span>
                ) : (
                  <span>{t.portal.cabinet.noTeamTitle}</span>
                )}
              </div>
            </div>
          </div>
        )}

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

        <LiveStatus message={notice} />

        {/* Next-Step Card First */}
        {isFinalist ? null : needsCompletion ? (
          <CompleteProfileCard
            key={user.id}
            ct={ct}
            language={language}
            profile={profile}
            userId={user.id}
            onSaved={async () => {
              await refreshProfile();
              setNotice(ct.cabinet.complete.saved);
            }}
          />
        ) : (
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
        )}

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
                  {team.case_id && (
                    <span className="qt-tag">{caseTitle}</span>
                  )}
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
                      <strong>{t.portal.cabinet.noTeamTitle}.</strong> {teamsClosed ? t.portal.cabinet.noTeamClosedDesc : t.portal.cabinet.noTeamDesc}
                    </span>
                  </div>
                </div>

                <div className="qt-portal-team-forms">
                  {teamsClosed ? (
                    <div className="qt-subpanel">
                      <h3>{t.portal.cabinet.teamsClosedTitle}</h3>
                      <p className="qt-small-muted">{t.portal.cabinet.teamsClosedDesc}</p>
                    </div>
                  ) : (
                  <form onSubmit={handleCreateTeam} className="qt-subpanel qt-form" noValidate>
                    <h3>{t.portal.cabinet.createTeamTitle}</h3>
                    <p className="qt-small-muted">{ct.cabinet.createDesc}</p>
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
                    {receiptFirst && (
                      <>
                        <div className="qt-subpanel qt-fee-details">
                          <p className="qt-small-muted">{at.cabinet.createPaidDesc}</p>
                          <div className="qt-fee-row">
                            <span className="qt-small-muted">{at.cabinet.feeAmountLabel}</span>
                            <span className="qt-fee-amount">{formatKzt(feeAmount)}</span>
                          </div>
                          <div className="qt-fee-row">
                            <span className="qt-small-muted">{at.cabinet.kaspiRecipientLabel}</span>
                            <strong>{KASPI_RECIPIENT.phoneDisplay} · {KASPI_RECIPIENT.name}</strong>
                          </div>
                          <div className="qt-copy-row" style={{ marginTop: 2 }}>
                            <code className="qt-code-id">{KASPI_RECIPIENT.phoneDisplay}</code>
                            <button
                              type="button"
                              className="qt-btn-secondary qt-btn-sm"
                              onClick={handleCopyKaspiPhone}
                              aria-live="polite"
                            >
                              {copiedPhone ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                              {copiedPhone ? t.portal.common.copied : at.cabinet.copyPhoneBtn}
                            </button>
                          </div>
                        </div>
                        <label className="qt-field">
                          <span>{at.cabinet.receiptFileLabel} *</span>
                          <input
                            type="file"
                            className="qt-file-input"
                            accept={RECEIPT_ACCEPT_ATTR}
                            onChange={(e) => {
                              const file = e.target.files?.[0] || null;
                              const err = file ? validateReceiptFile(file, at.cabinet) : '';
                              setCreateReceiptFile(err ? null : file);
                              setCreateReceiptError(err);
                            }}
                            disabled={creatingTeam}
                            aria-invalid={Boolean(createReceiptError)}
                          />
                        </label>
                        {createReceiptError && (
                          <div className="qt-portal-field-error" role="alert">
                            <AlertCircle size={16} aria-hidden="true" />
                            <span>{createReceiptError}</span>
                          </div>
                        )}
                      </>
                    )}
                    <button
                      type="submit"
                      className="qt-regbtn qt-regbtn-sm"
                      disabled={creatingTeam}
                    >
                      {creatingTeam
                        ? t.portal.common.saving
                        : receiptFirst
                          ? at.cabinet.createPaidBtn
                          : t.portal.cabinet.createTeamBtn}
                    </button>
                  </form>
                  )}

                  <form onSubmit={handleJoinTeam} className="qt-subpanel qt-form" noValidate>
                    <h3>{ct.cabinet.joinByCodeTitle}</h3>
                    <p className="qt-small-muted">{ct.cabinet.joinByCodeDesc}</p>
                    <label className="qt-field">
                      <span>{ct.cabinet.codeLabel}</span>
                      <input
                        ref={joinTeamInputRef}
                        type="text"
                        required
                        inputMode="text"
                        autoCapitalize="characters"
                        autoComplete="off"
                        spellCheck={false}
                        maxLength={12}
                        value={joinCode}
                        onChange={(e) => setJoinCode(e.target.value)}
                        placeholder={ct.cabinet.codePlaceholder}
                        disabled={joiningTeam}
                      />
                    </label>
                    <label className="qt-field">
                      <span>{ct.cabinet.roleLabel}</span>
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
                      {joiningTeam ? t.portal.common.loading : ct.cabinet.join}
                    </button>
                  </form>
                </div>
              </div>
            ) : (
              <div className="qt-stack">
                <div className="qt-team-summary">
                  <strong className="qt-team-name">{team.name}</strong>
                  <Link to={`/teams/${team.id}`} className="qt-btn-ghost-sm">
                    {ct.cabinet.openTeamPage}
                    <ArrowRight size={14} aria-hidden="true" />
                  </Link>
                </div>

                {isCaptain && !isFinalist && (
                  <TeamNameForm
                    key={team.id}
                    ct={ct}
                    team={team}
                    onSaved={(row) => setTeam((prev) => prev?.id === row.id ? { ...prev, ...row } : prev)}
                  />
                )}

                {team.join_code && !isFinalist && (
                  <JoinCodeBox
                    ct={ct}
                    code={team.join_code}
                    canRegenerate={isCaptain}
                    hint={isCaptain ? ct.cabinet.teamCodeHint : ct.cabinet.teamCodeMemberHint}
                    onRegenerated={() => {
                      setNotice(ct.cabinet.regenerated);
                      loadCabinetData();
                    }}
                  />
                )}

                <div className="qt-subpanel">
                  <h3>{ct.cabinet.caseLabel}</h3>
                  <p className="qt-small-muted">
                    {caseTitle || (cases.published ? ct.team.caseNotChosen : casesOpenDate ? fill(caseT.cabinet.waitTitle, { date: casesOpenDate }) : caseT.lockedNoDate)}
                  </p>
                  <Link to={team.case_id ? `/cabinet/cases/${team.case_id}` : '/cabinet/cases'} className="qt-btn-secondary qt-btn-sm" style={{ marginTop: 10 }}>
                    {team.case_id ? caseT.cabinet.readCase : cases.published ? caseT.cabinet.openAll : caseT.open}
                    <ArrowRight size={15} aria-hidden="true" />
                  </Link>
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
                                <Link to={`/people/${m.profile_id}`} className="qt-inline-link">
                                  <strong>{m.full_name}</strong>
                                </Link>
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

                {isFinalist ? (
                  <FinalRoster
                    ct={ct}
                    language={language}
                    team={team}
                    roster={roster}
                    userId={user.id}
                    onChanged={handleTeamChanged}
                  />
                ) : (
                  <FinalInvite
                    ct={ct}
                    language={language}
                    teamName={team.name}
                    role={joinRole}
                    onJoined={handleTeamChanged}
                  />
                )}

                {expectedMembers.length > 0 && !isFinalist && (
                  <div className="qt-subpanel">
                    <h3>{ct.cabinet.expected.title}</h3>
                    <p className="qt-small-muted">{ct.cabinet.expected.hint}</p>
                    <ul className="qt-expected-list">
                      {expectedMembers.map((m) => (
                        <li key={m.id}>
                          <strong>{m.full_name}</strong>
                          {m.telegram && (
                            <a
                              href={`https://t.me/${encodeURIComponent(m.telegram)}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="qt-inline-link"
                              aria-label={fill(ct.cabinet.expected.telegramLabel, { name: m.full_name, nick: m.telegram })}
                            >
                              @{m.telegram}
                            </a>
                          )}
                          {m.school && <span className="qt-small-muted">{m.school}</span>}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {(!isCaptain || roster.length <= 1) && !isFinalist && (
                  <div className="qt-subpanel">
                    <h3>{ct.cabinet.leaveTitle}</h3>
                    <p className="qt-small-muted">{ct.cabinet.leaveDesc}</p>
                    <ConfirmButton
                      icon={<DoorOpen size={15} aria-hidden="true" />}
                      label={ct.cabinet.leave}
                      question={fill(ct.cabinet.leaveConfirm, { team: team.name })}
                      confirmLabel={ct.cabinet.leave}
                      cancelLabel={ct.common.cancel}
                      busy={leaving}
                      onConfirm={handleLeaveTeam}
                    />
                  </div>
                )}
              </div>
            )}
          </article>

          {/* Заявки и приглашения */}
          {!isFinalist && (
            <article className="qt-elevated-card">
              <div className="qt-card-head-row">
                <h2 className="qt-portal-h2">
                  <Inbox size={19} aria-hidden="true" />
                  {ct.cabinet.requestsTitle}
                </h2>
              </div>
              {requestsError ? (
                <p className="qt-small-warn">{errorText(ct, requestsError)}</p>
              ) : (
                <div className="qt-stack">
                  <div>
                    <h3>{ct.cabinet.incoming}</h3>
                    {incomingRequests.length === 0 ? (
                      <p className="qt-small-muted">{ct.cabinet.incomingEmpty}</p>
                    ) : (
                      <ul className="qt-request-list">
                        {incomingRequests.map((request) => (
                          <RequestItem
                            key={request.id}
                            ct={ct}
                            language={language}
                            request={request}
                            busy={busyRequestId === request.id}
                            onRespond={handleRespond}
                          />
                        ))}
                      </ul>
                    )}
                  </div>
                  <div>
                    <h3>{ct.cabinet.outgoing}</h3>
                    {outgoingRequests.length === 0 ? (
                      <p className="qt-small-muted">{ct.cabinet.outgoingEmpty}</p>
                    ) : (
                      <ul className="qt-request-list">
                        {outgoingRequests.map((request) => (
                          <RequestItem
                            key={request.id}
                            ct={ct}
                            language={language}
                            request={request}
                            busy={busyRequestId === request.id}
                            onCancel={handleCancelRequest}
                          />
                        ))}
                      </ul>
                    )}
                  </div>
                  <div className="qt-portal-head-actions">
                    <Link to="/people" className="qt-btn-secondary">
                      <Users size={15} aria-hidden="true" />
                      {ct.cabinet.findPeople}
                    </Link>
                    <Link to="/profile" className="qt-btn-secondary">
                      <UserRoundPen size={15} aria-hidden="true" />
                      {ct.cabinet.editProfile}
                    </Link>
                  </div>
                </div>
              )}
            </article>
          )}

          {/* Оплата */}
          {team && !isFinalist && (
            <article className="qt-elevated-card">
              <div className="qt-card-head-row">
                <h2 className="qt-portal-h2">
                  <CreditCard size={19} aria-hidden="true" />
                  {t.portal.cabinet.paymentTitle}
                </h2>
                <span className={`qt-status-badge ${paymentBadgeClass}`}>
                  {paymentBadgeText}
                </span>
              </div>

              {!needsFee ? (
                <div className="qt-alert qt-alert-ok" role="status" style={{ marginBottom: 0 }}>
                  <CheckCircle2 size={18} aria-hidden="true" />
                  <span>{at.cabinet.feeFreeNote.replace('{date}', formatDateTime(feeFreeUntil, language))}</span>
                </div>
              ) : (
                <>
                  <div className="qt-subpanel qt-fee-details">
                    <div className="qt-fee-row">
                      <span className="qt-small-muted">{at.cabinet.feeAmountLabel}</span>
                      <span className="qt-fee-amount">{formatKzt(feeAmount)}</span>
                    </div>

                    <div className="qt-fee-row">
                      <span className="qt-small-muted">{at.cabinet.kaspiRecipientLabel}</span>
                      <strong>{KASPI_RECIPIENT.phoneDisplay} · {KASPI_RECIPIENT.name}</strong>
                    </div>

                    <div className="qt-copy-row" style={{ marginTop: 2 }}>
                      <code className="qt-code-id">{KASPI_RECIPIENT.phoneDisplay}</code>
                      <button
                        type="button"
                        className="qt-btn-secondary qt-btn-sm"
                        onClick={handleCopyKaspiPhone}
                        aria-live="polite"
                      >
                        {copiedPhone ? (
                          <Check size={14} aria-hidden="true" />
                        ) : (
                          <Copy size={14} aria-hidden="true" />
                        )}
                        {copiedPhone ? t.portal.common.copied : at.cabinet.copyPhoneBtn}
                      </button>
                    </div>

                    <p className="qt-small-muted">
                      {at.cabinet.feeInstruction.replace('{teamName}', team.name)}
                    </p>
                  </div>

                  {paymentStatusKey === 'confirmed' && (
                    <div className="qt-alert qt-alert-ok" role="status" style={{ marginBottom: 0 }}>
                      <CheckCircle2 size={18} aria-hidden="true" />
                      <span>{at.cabinet.paymentStatusConfirmed}</span>
                    </div>
                  )}

                  {paymentStatusKey === 'pending' && (
                    <div className="qt-alert qt-alert-info" role="status" style={{ marginBottom: 0 }}>
                      <CreditCard size={18} aria-hidden="true" />
                      <div>
                        <strong>{at.cabinet.paymentStatusPending}</strong>
                        {payment?.receipt_path && (
                          <div className="qt-small-muted">
                            {payment.receipt_path.split('/').pop()}
                            {payment.receipt_uploaded_at
                              ? ` · ${at.cabinet.receiptUploadedAt}: ${new Date(payment.receipt_uploaded_at).toLocaleString()}`
                              : ''}
                          </div>
                        )}
                        {!payment?.receipt_path && payment?.kaspi_transaction_id && (
                          <div className="qt-small-muted">
                            {t.portal.cabinet.kaspiTxLabel}:{' '}
                            <strong>{payment.kaspi_transaction_id}</strong>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {paymentStatusKey === 'rejected' && (
                    <div className="qt-alert qt-alert-error" role="alert" style={{ marginBottom: 0 }}>
                      <AlertCircle size={18} aria-hidden="true" />
                      <span>
                        {payment?.review_note
                          ? at.cabinet.paymentStatusRejected.replace('{note}', payment.review_note)
                          : at.cabinet.paymentStatusRejectedNoNote}
                      </span>
                    </div>
                  )}

                  {!payment && (
                    <div className="qt-subpanel">
                      <p className="qt-small-muted">{at.cabinet.paymentEmptyHint}</p>
                    </div>
                  )}

                  {paymentSuccess && (
                    <div className="qt-alert qt-alert-ok" role="status" style={{ marginBottom: 0 }}>
                      <CheckCircle2 size={18} aria-hidden="true" />
                      <span>{at.cabinet.receiptSent}</span>
                    </div>
                  )}

                  {paymentStatusKey !== 'confirmed' &&
                    (isCaptain ? (
                      <form onSubmit={handleSubmitPayment} className="qt-form" noValidate>
                        <label className="qt-field">
                          <span>{at.cabinet.receiptFileLabel} *</span>
                          <input
                            ref={paymentInputRef}
                            type="file"
                            className="qt-file-input"
                            accept={RECEIPT_ACCEPT_ATTR}
                            onChange={handleReceiptFileChange}
                            disabled={sendingPayment}
                            aria-invalid={Boolean(receiptError)}
                          />
                        </label>

                        {receiptError && (
                          <div className="qt-portal-field-error" role="alert">
                            <AlertCircle size={16} aria-hidden="true" />
                            <span>{receiptError}</span>
                          </div>
                        )}

                        {uploadStage && (
                          <div className="qt-upload-progress" role="status" aria-live="polite">
                            {uploadStage === 'uploading'
                              ? at.cabinet.receiptUploading
                              : at.cabinet.receiptSaving}
                          </div>
                        )}

                        <button
                          type="submit"
                          className="qt-btn-primary"
                          disabled={sendingPayment}
                        >
                          <Upload size={16} aria-hidden="true" />
                          {sendingPayment
                            ? t.portal.common.saving
                            : paymentStatusKey === 'pending'
                              ? at.cabinet.receiptReplaceBtn
                              : at.cabinet.receiptUploadBtn}
                        </button>
                      </form>
                    ) : (
                      <p className="qt-small-muted">{at.cabinet.paymentMemberOnlyCaptain}</p>
                    ))}
                </>
              )}
            </article>
          )}

          {/* Сдача проекта */}
          {team && !isFinalist && (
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

              {team.case_id ? (
                <div className="qt-form-actions" style={{ marginTop: 'auto' }}>
                  <Link to="/cabinet/submit" className="qt-regbtn qt-regbtn-sm">
                    {t.portal.cabinet.submissionLinkBtn}
                    <ArrowRight size={16} aria-hidden="true" />
                  </Link>
                </div>
              ) : (
                <p className="qt-small-muted">
                  {submissionOpen ? t.portal.submit.caseRequiredNotice : t.portal.submit.closedBanner}
                </p>
              )}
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
              {educationText(ct, profile) && (
                <div>
                  <dt>{profile.grade ? at.cabinet.gradeLabel : ct.person.education}</dt>
                  <dd>{profile.grade || educationText(ct, profile)}</dd>
                </div>
              )}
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
            {botUrl && <TelegramLink key={user.id} language={language} />}
          </article>
        </div>
      </div>
    </section>
  );
}

function TelegramLink({ language }) {
  const t = telegramText[language] || telegramText.ru;
  const passwordHint = {
    ru: 'Перед выдачей нового пароля бот попросит ввести email из анкеты или регистрации.',
    kz: 'Жаңа құпиясөз бермес бұрын бот сауалнамада немесе тіркелгенде көрсеткен электрондық пошта мекенжайыңызды сұрайды.',
    en: 'Before issuing a new password, the bot will ask for the email you used to register or entered on the form.',
  };
  const [status, setStatus] = useState();
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  const refresh = useCallback(() => telegramStatus().then(result => {
    setError(!!result.error);
    if (!result.error) {
      setStatus(result.data);
      setLink(current => current && current.previous === result.data?.linked_at ? current : '');
    }
  }), []);

  useEffect(() => {
    refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refresh]);

  useEffect(() => {
    if (!link) return undefined;
    const timer = setTimeout(() => setLink(''), 600000);
    return () => clearTimeout(timer);
  }, [link]);

  async function connect() {
    setBusy(true);
    setLink('');
    const result = await telegramCode();
    setError(!!result.error);
    if (!result.error) setLink({ url: botUrl + '?start=' + encodeURIComponent(result.data), previous: status?.linked_at });
    setBusy(false);
  }

  return (
    <div className="qt-form" id="telegram-link">
      {status && <p role="status">{status.method === 'username' ? t.restricted : t.linked}{status.blocked && ' · ' + t.unblock}</p>}
      {link && <p className="qt-small-muted">{t.hint} {passwordHint[language] || passwordHint.ru}</p>}
      {error && <p role="alert">{t.error}</p>}
      <div className="qt-form-actions">
        {(link || status) && (
          <a className="qt-btn-secondary" href={link?.url || botUrl} target="_blank" rel="noopener noreferrer">{t.open}</a>
        )}
        {status !== undefined && (
          <button type="button" className="qt-btn-secondary" disabled={busy} onClick={connect}>
            {link ? t.renew : status ? t.reconnect : t.connect}
          </button>
        )}
        {(error || link || status?.blocked) && (
          <button type="button" className="qt-btn-ghost-sm" onClick={refresh}>{t.refresh}</button>
        )}
      </div>
    </div>
  );
}
