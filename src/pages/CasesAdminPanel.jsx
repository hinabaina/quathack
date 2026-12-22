import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, CalendarClock, Eye, RefreshCw, Upload } from 'lucide-react';
import { useCases } from '../hooks/useCases';
import { casesText } from '../i18n/cases';
import { fill, formatDateTime } from '../i18n/community';
import { caseText, checkState, listCaseFiles, removeCaseFile, uploadCaseFile } from '../lib/cases';
import { supabase } from '../lib/supabase';
import { ConfirmButton, LiveStatus } from './communityShared';
import '../styles/cases.css';

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const OFFSET_MS = 5 * 3600_000; // The event runs on UTC+5 whatever the organizer's device is set to.
const toLocalInput = (ms) => (ms ? new Date(ms + OFFSET_MS).toISOString().slice(0, 16) : '');
const isPast = (ms, offsetMs) => ms <= Date.now() + offsetMs;
const fromLocalInput = (value) => Date.parse(`${value}:00+05:00`);

function PublishTime({ ct, language, cases }) {
  const [value, setValue] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [question, setQuestion] = useState('');
  const current = value ?? toLocalInput(cases.publishAtMs);
  const nextMs = fromLocalInput(current);
  const date = cases.publishAtMs ? formatDateTime(new Date(cases.publishAtMs).toISOString(), language) : '';

  const save = async () => {
    setQuestion('');
    setBusy(true);
    setError('');
    setNotice('');
    const { data, error: saveError } = await supabase
      .from('registration_settings')
      // The date alone decides from now on, also after a manual opening.
      .update({ cases_publish_at: new Date(nextMs).toISOString(), cases_published: false })
      .eq('id', true)
      .select('cases_publish_at');
    setBusy(false);
    if (saveError || !data?.length) {
      setError(ct.admin.saveError);
      return;
    }
    setNotice(fill(ct.admin.saved, { date: formatDateTime(data[0].cases_publish_at, language) }));
    setValue(null);
    cases.reload();
  };

  const submit = (event) => {
    event.preventDefault();
    if (Number.isNaN(nextMs)) return;
    const past = isPast(nextMs, cases.offsetMs);
    if (!cases.published && past) setQuestion(ct.admin.openConfirm);
    else if (cases.published && !past) setQuestion(ct.admin.hideConfirm);
    else save();
  };

  return (
    <article className="qt-elevated-card">
      <div className="qt-card-head-row">
        <h2 className="qt-portal-h2"><CalendarClock size={19} aria-hidden="true" />{ct.admin.timeTitle}</h2>
        <span className={`qt-status-badge ${cases.published ? 'qt-status-confirmed' : 'qt-status-pending'}`}>
          {cases.published ? ct.admin.statusOpen : date ? fill(ct.admin.statusWaiting, { date }) : ct.admin.statusNone}
        </span>
      </div>
      <p className="qt-small-muted">{ct.admin.timeDesc}</p>
      <form className="qt-form" onSubmit={submit} noValidate>
        <label className="qt-field" style={{ maxWidth: 320 }}>
          <span>{ct.admin.timeLabel}</span>
          <input type="datetime-local" required value={current} onChange={(e) => { setValue(e.target.value); setQuestion(''); }} disabled={busy} />
        </label>
        {question ? (
          <div className="qt-confirm" role="group" aria-label={question}>
            <span className="qt-confirm-text">{question}</span>
            <button type="button" className="qt-btn-primary qt-btn-sm" onClick={save} disabled={busy}>{ct.admin.yes}</button>
            <button type="button" className="qt-btn-ghost-sm" onClick={() => setQuestion('')}>{ct.cancel}</button>
          </div>
        ) : (
          <div className="qt-form-actions">
            <button type="submit" className="qt-btn-primary" disabled={busy || value === null || Number.isNaN(nextMs)}>{ct.admin.save}</button>
          </div>
        )}
      </form>
      {error && <p className="qt-small-warn" role="alert">{error}</p>}
      <LiveStatus message={notice} />
    </article>
  );
}

function CaseRow({ ct, language, item, teamCount }) {
  const { text } = caseText(item, language);
  const [files, setFiles] = useState(null);
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const reload = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    let active = true;
    listCaseFiles(item.id)
      .catch(() => ({ data: [], error: true }))
      .then(({ data, error: listError }) => {
        if (!active) return;
        setFiles(data);
        if (listError) setError(ct.filesError);
      });
    return () => {
      active = false;
    };
  }, [item.id, tick, ct]);

  const upload = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError('');
    if (file.size > MAX_FILE_BYTES) {
      setError(ct.admin.uploadError);
      return;
    }
    setBusy(true);
    const { error: uploadError } = await uploadCaseFile(item.id, file);
    setBusy(false);
    if (uploadError) setError(ct.admin.uploadError);
    reload();
  };
  const remove = async (name) => {
    setBusy(true);
    await removeCaseFile(item.id, name);
    setBusy(false);
    reload();
  };

  const missing = (item.requirements?.files || []).filter((name) => files && !files.some((file) => file.name === name));
  return (
    <section className="qt-case-admin-row" data-case={item.id}>
      <div className="qt-card-head-row">
        <h3>{fill(ct.number, { n: item.id.replace('case', '') })}. {text.title}</h3>
        <span className="qt-tag">{fill(ct.admin.teams, { n: teamCount })}</span>
      </div>
      {files?.length > 0 && (
        <ul className="qt-case-admin-files">
          {files.map((file) => (
            <li key={file.name}>
              <span>{file.name}</span>
              <ConfirmButton
                label={ct.admin.remove} question={fill(ct.admin.removeConfirm, { name: file.name })}
                confirmLabel={ct.admin.remove} cancelLabel={ct.cancel} busy={busy} onConfirm={() => remove(file.name)}
              />
            </li>
          ))}
        </ul>
      )}
      {files?.length === 0 && missing.length === 0 && <p className="qt-small-muted">{ct.admin.filesNone}</p>}
      {missing.length > 0 && <p className="qt-small-warn">{fill(ct.admin.filesMissing, { names: missing.join(', ') })}</p>}
      {error && <p className="qt-small-warn" role="alert">{error}</p>}
      <div className="qt-form-actions">
        <Link to={`/cabinet/cases/${item.id}`} className="qt-btn-secondary"><Eye size={15} aria-hidden="true" />{ct.admin.preview}</Link>
        <label className="qt-btn-secondary qt-case-upload">
          <Upload size={15} aria-hidden="true" />
          {busy ? ct.admin.uploading : ct.admin.upload}
          <input type="file" className="sr-only" onChange={upload} disabled={busy} aria-label={`${ct.admin.upload}: ${text.title}`} />
        </label>
      </div>
    </section>
  );
}

/** Admin tab: opening time, files of the cases and a check of every submitted project. */
export default function CasesAdminPanel({ language, teams, submissionsByTeam, checksByTeam, onCheck }) {
  const ct = casesText[language] || casesText.ru;
  const cases = useCases();
  const [progress, setProgress] = useState(null);
  const [failed, setFailed] = useState(0);
  const submitted = teams.filter((team) => submissionsByTeam[team.id]);
  const states = submitted.map((team) => checkState(submissionsByTeam[team.id], checksByTeam[team.id]));
  const counters = {
    submitted: submitted.length,
    ready: states.filter((state) => state === 'ready').length,
    problems: states.filter((state) => state === 'problems').length,
    unchecked: states.filter((state) => state === 'none' || state === 'stale').length,
  };

  const checkAll = async () => {
    setFailed(0);
    let errors = 0;
    let done = 0;
    setProgress(0);
    const queue = [...submitted];
    // Three teams at a time: quick enough, and the services behind the links are not flooded.
    await Promise.all([0, 1, 2].map(async () => {
      for (let team = queue.shift(); team; team = queue.shift()) {
        if (!(await onCheck(team.id))) errors += 1;
        done += 1;
        setProgress(done);
      }
    }));
    setProgress(null);
    setFailed(errors);
  };

  return (
    <div className="qt-case-admin">
      {cases.error && (
        <div className="qt-alert qt-alert-error" role="alert"><AlertCircle size={18} aria-hidden="true" /><span>{ct.loadError}</span></div>
      )}
      {!cases.loading && !cases.error && <PublishTime ct={ct} language={language} cases={cases} />}

      <article className="qt-elevated-card">
        <h2 className="qt-portal-h2">{ct.admin.casesTitle}</h2>
        {!cases.loading && cases.cases.length === 0 && <p className="qt-small-warn">{ct.admin.casesEmpty}</p>}
        {cases.cases.map((item) => (
          <CaseRow key={item.id} ct={ct} language={language} item={item} teamCount={teams.filter((team) => team.case_id === item.id).length} />
        ))}
      </article>

      <article className="qt-elevated-card">
        <h2 className="qt-portal-h2">{ct.admin.checkTitle}</h2>
        <p className="qt-small-muted">{ct.admin.checkDesc}</p>
        <dl className="qt-case-counters">
          {Object.entries(counters).map(([key, value]) => (
            <div key={key} data-counter={key}><dt>{ct.admin.counters[key]}</dt><dd>{value}</dd></div>
          ))}
        </dl>
        <div className="qt-form-actions">
          <button type="button" className="qt-btn-primary" onClick={checkAll} disabled={progress !== null || submitted.length === 0}>
            <RefreshCw size={15} className={progress !== null ? 'qt-check-spin' : undefined} aria-hidden="true" />
            {progress === null
              ? fill(ct.admin.checkAll, { n: submitted.length })
              : fill(ct.admin.checking, { done: progress, total: submitted.length })}
          </button>
        </div>
        {failed > 0 && <p className="qt-small-warn" role="alert">{fill(ct.admin.checkErrors, { n: failed })}</p>}
      </article>
    </div>
  );
}
