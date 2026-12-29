import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, ArrowRight, CalendarClock, Check, CheckCircle2, Download, Eye, FileText, FileUp, Lock, RefreshCw } from 'lucide-react';
import { Countdown, DeadlineCountdown } from '../components/DeadlineCountdown';
import { InAppBrowserNote } from '../components/InAppBrowserNote';
import { CONFIG, isBeforeSubmissionDeadline } from '../config';
import { useAuth } from '../context/AuthContext';
import { useCases } from '../hooks/useCases';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { usePortalLanguage } from '../hooks/usePortalLanguage';
import { casesText } from '../i18n/cases';
import { fill, formatDateTime } from '../i18n/community';
import { caseFileUrl, caseText, listCaseFiles } from '../lib/cases';
import { supabase } from '../lib/supabase';
import { CaseCriteria, CaseDeliverables, CaseSection } from './CaseContent';
import { useRegistrationSettings } from './communityHooks';
import '../styles/portal.css';
import '../styles/cases.css';

/** The signed-in user's team, as far as the choice of a case needs it. */
function useCaseTeam(userId) {
  const [state, setState] = useState({ team: null, submitted: false });
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  useEffect(() => {
    if (!supabase || !userId) return undefined;
    let active = true;
    (async () => {
      const { data: member } = await supabase.from('team_members').select('team_id').eq('profile_id', userId).maybeSingle();
      if (!member?.team_id) {
        if (active) setState({ team: null, submitted: false });
        return;
      }
      const [team, submission] = await Promise.all([
        supabase.from('teams').select('id, name, case_id, captain_id').eq('id', member.team_id).maybeSingle(),
        supabase.from('submissions').select('id').eq('team_id', member.team_id).maybeSingle(),
      ]);
      if (active) setState({ team: team.data || null, submitted: Boolean(submission.data) });
    })().catch(() => {});
    return () => {
      active = false;
    };
  }, [userId, tick]);
  return { ...state, reload };
}

function CaseFiles({ caseId, expected, ct }) {
  const [files, setFiles] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    listCaseFiles(caseId)
      .catch(() => ({ data: [], error: true }))
      .then(({ data, error: listError }) => {
        if (!active) return;
        setFiles(data);
        setError(listError ? ct.filesError : '');
      });
    return () => {
      active = false;
    };
  }, [caseId, ct]);

  const open = async (name) => {
    setError('');
    const { url } = await caseFileUrl(caseId, name).catch(() => ({ url: null }));
    if (url) window.location.assign(url);
    else setError(ct.downloadError);
  };

  if (!files) return null;
  const missing = expected.filter((name) => !files.some((file) => file.name === name));
  if (files.length === 0 && missing.length === 0 && !error) return null;
  return (
    <div className="qt-elevated-card qt-case-files">
      <h2 className="qt-portal-h2"><FileText size={19} aria-hidden="true" />{ct.files}</h2>
      {files.map((file) => (
        <button key={file.name} type="button" className="qt-btn-secondary" onClick={() => open(file.name)} aria-label={`${ct.download}: ${file.name}`}>
          <Download size={16} aria-hidden="true" />
          <span>{file.name}</span>
        </button>
      ))}
      {!error && missing.length > 0 && <p className="qt-small-muted">{fill(ct.filesPending, { names: missing.join(', ') })}</p>}
      {error && <p className="qt-small-warn" role="alert">{error}</p>}
    </div>
  );
}

function ChoiceCard({ item, ct, mine, isStaff, userId, deadlineIso, language }) {
  const { team, submitted, reload } = mine;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const isCaptain = team?.captain_id === userId;
  const chosen = team?.case_id === item.id;
  const open = isBeforeSubmissionDeadline(deadlineIso);

  const choose = async () => {
    setBusy(true);
    setError('');
    // A member chooses only the first case of the team (20270109_members_choose_case.sql), the captain also changes it.
    const { data, error: saveError } = isCaptain
      ? await supabase.from('teams').update({ case_id: item.id }).eq('id', team.id).select('case_id')
      : await supabase.rpc('choose_team_case', { p_case_id: item.id });
    if (saveError || !data?.length) setError(ct.chooseError);
    // Also after an error: a teammate may have chosen a case meanwhile.
    reload();
    setBusy(false);
  };

  let body;
  if (isStaff) body = null;
  else if (!team) {
    body = (
      <>
        <p className="qt-small-muted">{ct.noTeam}</p>
        <Link to="/cabinet" className="qt-btn-secondary">{ct.toCabinet}</Link>
      </>
    );
  } else if (chosen) {
    body = (
      <>
        <p className="qt-case-chosen" role="status"><CheckCircle2 size={18} aria-hidden="true" />{ct.chosen}</p>
        <Link to="/cabinet/submit" className="qt-regbtn qt-regbtn-sm">
          <FileUp size={16} aria-hidden="true" />
          {ct.submit}
        </Link>
      </>
    );
  } else if (!open) body = <p className="qt-small-muted">{ct.closedChoice}</p>;
  else if (submitted) body = <p className="qt-small-muted">{ct.lockedChoice}</p>;
  else if (!isCaptain && team.case_id) body = <p className="qt-small-muted">{ct.captainOnly}</p>;
  else {
    body = (
      <>
        <button type="button" className="qt-regbtn qt-regbtn-sm" onClick={choose} disabled={busy}>
          <Check size={16} aria-hidden="true" />
          {team.case_id ? ct.change : ct.choose}
        </button>
        <p className="qt-small-muted">{isCaptain ? ct.chooseHint : ct.chooseMemberHint}</p>
      </>
    );
  }
  return (
    <div className="qt-elevated-card qt-case-choice">
      <p className="qt-case-deadline"><CalendarClock size={18} aria-hidden="true" />{fill(ct.deadline, { date: formatDateTime(deadlineIso, language) })}</p>
      {body}
      {error && <p className="qt-small-warn" role="alert">{error}</p>}
    </div>
  );
}

export default function CasesPage() {
  const { id } = useParams();
  const { language, t } = usePortalLanguage();
  const ct = casesText[language] || casesText.ru;
  const { isConfigured, user, profile, isAdmin, loading: authLoading } = useAuth();
  const cases = useCases(Boolean(user));
  const mine = useCaseTeam(user?.id);
  const settings = useRegistrationSettings();
  const deadlineIso = settings?.submission_deadline || CONFIG.SUBMISSION_DEADLINE_ISO;
  const item = id ? cases.byId(id) : null;
  const { text, translated } = caseText(item, language);
  useDocumentTitle('cases', text?.title);

  const shell = (children) => (
    <section className="qt-page qt-portal-shell">
      <div className="qt-container">{children}</div>
    </section>
  );
  const back = (
    <div className="qt-portal-back-wrap">
      <Link to={id ? '/cabinet/cases' : '/cabinet'} className="qt-portal-back-link">
        <ArrowLeft size={16} aria-hidden="true" />
        {id ? ct.backToCases : ct.backToCabinet}
      </Link>
    </div>
  );

  if (authLoading || (user && cases.loading)) return shell(<div className="qt-empty-state"><p>{t.portal.common.loading}</p></div>);
  if (!isConfigured || !user) {
    return shell(
      <div className="qt-portal-card">
        <h1 className="qt-portal-h1">{t.portal.common.authRequiredTitle}</h1>
        <p className="qt-portal-sub">{isConfigured ? t.portal.common.authRequiredDesc : t.portal.common.supabaseMissing}</p>
        <div className="qt-form-actions" style={{ marginTop: 20 }}>
          <Link to="/login" className="qt-regbtn qt-regbtn-sm">{t.portal.common.goLogin}</Link>
        </div>
      </div>,
    );
  }
  if (cases.error && cases.cases.length === 0) {
    return shell(
      <>
        {back}
        <div className="qt-alert qt-alert-error" role="alert">
          <AlertCircle size={18} aria-hidden="true" />
          <div className="qt-alert-row">
            <span>{ct.loadError}</span>
            <button type="button" className="qt-btn-ghost-sm" onClick={cases.reload}>
              <RefreshCw size={14} aria-hidden="true" />
              {t.portal.common.retry}
            </button>
          </div>
        </div>
      </>,
    );
  }

  const openDate = cases.publishAtMs ? formatDateTime(new Date(cases.publishAtMs).toISOString(), language) : '';
  if (!cases.published && !isAdmin) {
    return shell(
      <>
        {back}
        <div className="qt-case-locked">
          <Lock size={26} aria-hidden="true" />
          <h1>{openDate ? fill(ct.lockedTitle, { date: openDate }) : ct.lockedNoDate}</h1>
          {openDate && <Countdown targetMs={cases.publishAtMs} offsetMs={cases.offsetMs} units={ct.units} />}
          <p>{openDate ? ct.lockedDesc : ct.lockedNoDateDesc}</p>
        </div>
      </>,
    );
  }

  const preview = !cases.published && (
    <div className="qt-alert qt-alert-info" role="note">
      <Eye size={18} aria-hidden="true" />
      <span>{openDate ? fill(ct.previewNote, { date: openDate }) : ct.previewNoDate}</span>
    </div>
  );

  if (id && !text) return shell(<>{back}<div className="qt-empty-state"><p>{ct.notFound}</p></div></>);

  if (id) {
    const nav = [
      ...text.sections.map((section) => [section.id, section.title]),
      ['criteria', ct.criteria],
      ['deliverables', ct.deliverables],
    ];
    return shell(
      <>
        {back}
        {preview}
        <header className="qt-case-title">
          <div className="qt-card-tag">{fill(ct.number, { n: item.id.replace('case', '') })}</div>
          <h1 className="qt-portal-h1">{text.title}</h1>
          <p className="qt-portal-sub">{text.summary}</p>
          {text.partner && <p className="qt-case-partner">{fill(ct.partner, { name: text.partner })}</p>}
          {!translated && language !== 'ru' && <p className="qt-small-muted">{ct.russianOnly}</p>}
        </header>
        <InAppBrowserNote text={ct.inApp} />
      {cases.published && <DeadlineCountdown ct={ct} language={language} deadlineIso={deadlineIso} offsetMs={cases.offsetMs} submitted={mine.submitted} />}
        <nav className="qt-case-nav" aria-label={ct.navLabel}>
          {nav.map(([anchor, label]) => <a key={anchor} href={`#case-${anchor}`}>{label}</a>)}
        </nav>
        <div className="qt-case-layout">
          <aside className="qt-case-aside">
            <ChoiceCard
              item={item} ct={ct} mine={mine} userId={user.id} deadlineIso={deadlineIso} language={language}
              isStaff={['admin', 'judge', 'staff'].includes(profile?.role)}
            />
            <CaseFiles key={item.id} caseId={item.id} expected={item.requirements?.files || []} ct={ct} />
          </aside>
          <div className="qt-case-main" lang={translated ? undefined : 'ru'}>
            {text.sections.map((section) => <CaseSection key={section.id} section={section} />)}
            <CaseCriteria text={text} ct={ct} />
            <CaseDeliverables text={text} ct={ct} />
          </div>
        </div>
      </>,
    );
  }

  return shell(
    <>
      {back}
      {preview}
      <header className="qt-case-title">
        <div className="qt-card-tag">{ct.kicker}</div>
        <h1 className="qt-portal-h1">{ct.title}</h1>
        <p className="qt-portal-sub">{fill(ct.subtitle, { date: formatDateTime(deadlineIso, language) })}</p>
      </header>
      <InAppBrowserNote text={ct.inApp} />
      {cases.published && <DeadlineCountdown ct={ct} language={language} deadlineIso={deadlineIso} offsetMs={cases.offsetMs} submitted={mine.submitted} />}
      {cases.cases.length === 0 && <div className="qt-empty-state"><p>{ct.empty}</p></div>}
      <ul className="qt-case-list">
        {cases.cases.map((entry) => {
          const { text: card, translated: own } = caseText(entry, language);
          const chosen = mine.team?.case_id === entry.id;
          return (
            <li key={entry.id} className={`qt-case-row ${chosen ? 'is-chosen' : ''}`} lang={own ? undefined : 'ru'}>
              <span className="qt-case-number" aria-hidden="true">{entry.id.replace('case', '')}</span>
              <div className="qt-case-row-body">
                <h2><Link to={`/cabinet/cases/${entry.id}`}>{card.title}</Link></h2>
                <p>{card.summary}</p>
                {card.partner && <p className="qt-case-partner">{fill(ct.partner, { name: card.partner })}</p>}
                <div className="qt-tags">{card.tags.map((tag) => <span key={tag} className="qt-tag">{tag}</span>)}</div>
              </div>
              <div className="qt-case-row-side">
                {chosen && <span className="qt-status-badge qt-status-confirmed"><Check size={14} aria-hidden="true" />{ct.yours}</span>}
                <span className="qt-case-read" aria-hidden="true">{ct.read}<ArrowRight size={16} /></span>
              </div>
            </li>
          );
        })}
      </ul>
    </>,
  );
}
