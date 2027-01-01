import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, ExternalLink, PartyPopper, RefreshCw } from 'lucide-react';
import { finalText } from '../i18n/final';
import { fill, formatDateTime } from '../i18n/community';
import { FINAL_MAP_URL, answerFinal, myFinal, presentationLink, sendFinalPresentation } from '../lib/final';
import { ConfirmButton } from './communityShared';

/** The final for a finalist team: date and place, the answer about coming, the repository and the presentation. */
export default function FinalistCard({ team, language, retryLabel }) {
  const ft = finalText[language] || finalText.ru;
  const [state, setState] = useState({ teamId: null, data: null, failed: false });
  const [tick, setTick] = useState(0);
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(''); // '' | 'answer' | 'presentation'
  const [problem, setProblem] = useState({ step: '', text: '' });

  useEffect(() => {
    let active = true;
    myFinal().then(({ data, error }) => {
      if (!active) return;
      setState({ teamId: team.id, data, failed: Boolean(error) });
      setLink(data?.presentation_url || '');
    });
    return () => {
      active = false;
    };
  }, [team.id, tick]);

  const save = async (step, request) => {
    if (busy) return;
    setBusy(step);
    setProblem({ step: '', text: '' });
    const { data, error } = await request;
    setBusy('');
    if (error) {
      const text = /not_eligible/.test(error.message) ? ft.notEligible : /invalid_url/.test(error.message) ? ft.invalidUrl : ft.error;
      setProblem({ step, text });
      return;
    }
    setState({ teamId: team.id, data, failed: false });
    setLink(data?.presentation_url || '');
  };

  const sendPresentation = (event) => {
    event.preventDefault();
    const url = presentationLink(link);
    if (!url) setProblem({ step: 'presentation', text: ft.invalidUrl });
    else save('presentation', sendFinalPresentation(url));
  };

  const final = state.teamId === team.id ? state.data : null;
  const date = (iso) => formatDateTime(iso, language);
  const problemOf = (step) => problem.step === step && (
    <p className="qt-portal-field-error" role="alert">
      <AlertCircle size={16} aria-hidden="true" />
      <span>{problem.text}</span>
    </p>
  );

  return (
    <article className="qt-elevated-card qt-final" aria-labelledby="final-title">
      <div className="qt-team-result-finalist">
        <PartyPopper size={26} aria-hidden="true" />
        <div>
          <h2 id="final-title">{ft.title}</h2>
          <p>{fill(ft.text, { team: team.name })}</p>
        </div>
      </div>

      <dl className="qt-final-facts">
        <div>
          <dt>{ft.date}</dt>
          <dd>{ft.dateValue}</dd>
        </div>
        <div>
          <dt>{ft.venue}</dt>
          <dd>
            {ft.venueValue}
            <br />
            <a href={FINAL_MAP_URL} target="_blank" rel="noopener noreferrer" className="qt-inline-link">{ft.map}</a>
          </dd>
        </div>
        <div>
          <dt>{ft.schedule}</dt>
          <dd>{ft.scheduleValue}</dd>
        </div>
        <div>
          <dt>{ft.certificate}</dt>
          <dd>{ft.certificateValue}</dd>
        </div>
      </dl>

      {state.failed && (
        <div className="qt-alert qt-alert-error" role="alert">
          <AlertCircle size={18} aria-hidden="true" />
          <div className="qt-alert-row">
            <span>{ft.error}</span>
            <button type="button" className="qt-btn-ghost-sm" onClick={() => setTick((n) => n + 1)}>
              <RefreshCw size={14} aria-hidden="true" />
              {retryLabel}
            </button>
          </div>
        </div>
      )}

      {final && (
        <>
          <h3 className="qt-final-todo">{ft.todo}</h3>
          <ol className="qt-final-steps">
            <li data-done={final.attending === true}>
              <h4>
                {ft.answerTitle} <span className="qt-final-until">{fill(ft.until, { date: date(final.answer_until) })}</span>
              </h4>
              <div role="status">
                {final.attending !== null && (
                  <p className={`qt-status-badge ${final.attending ? 'qt-status-confirmed' : 'qt-status-rejected'}`}>
                    {final.attending ? ft.saidYes : ft.saidNo}
                  </p>
                )}
              </div>
              <p>
                {!final.answer_open
                  ? ft.answerClosed
                  : final.attending === null ? ft.answerDesc : fill(ft.change, { date: date(final.answer_until) })}
              </p>
              {final.answer_open && (
                <div className="qt-form-actions">
                  {final.attending !== true && (
                    <button type="button" className="qt-regbtn qt-regbtn-sm" disabled={Boolean(busy)} onClick={() => save('answer', answerFinal(true))}>
                      <CheckCircle2 size={16} aria-hidden="true" />
                      {ft.yes}
                    </button>
                  )}
                  {final.attending !== false && (
                    <ConfirmButton
                      className="qt-btn-secondary"
                      label={ft.no}
                      question={ft.noConfirm}
                      confirmLabel={ft.no}
                      cancelLabel={ft.cancel}
                      busy={Boolean(busy)}
                      onConfirm={() => save('answer', answerFinal(false))}
                    />
                  )}
                </div>
              )}
              {problemOf('answer')}
            </li>

            <li>
              <h4>{ft.repoTitle}</h4>
              <p>{ft.repoDesc}</p>
              {final.repo_url && (
                <div className="qt-form-actions">
                  <a href={final.repo_url} target="_blank" rel="noopener noreferrer" className="qt-btn-secondary">
                    <ExternalLink size={15} aria-hidden="true" />
                    {ft.repoOpen}
                  </a>
                </div>
              )}
            </li>

            <li data-done={Boolean(final.presentation_url)}>
              <h4>
                {ft.presentationTitle} <span className="qt-final-until">{fill(ft.until, { date: date(final.presentation_until) })}</span>
              </h4>
              <div role="status">
                {final.presentation_url && (
                  <p>
                    <span className="qt-status-badge qt-status-confirmed">{fill(ft.sent, { date: date(final.presentation_at) })}</span>{' '}
                    <a href={final.presentation_url} target="_blank" rel="noopener noreferrer" className="qt-inline-link">{ft.presentationOpen}</a>
                  </p>
                )}
              </div>
              {!final.presentation_open && <p>{ft.presentationClosed}</p>}
              {final.presentation_open && final.attending !== true && <p>{ft.presentationFirst}</p>}
              {final.presentation_open && final.attending === true && (
                <form className="qt-form" onSubmit={sendPresentation} noValidate>
                  <p>{ft.presentationDesc}</p>
                  <label className="qt-field">
                    <span>{ft.presentationLabel}</span>
                    <input
                      type="url"
                      inputMode="url"
                      autoComplete="off"
                      placeholder="https://"
                      value={link}
                      onChange={(event) => setLink(event.target.value)}
                      disabled={Boolean(busy)}
                      aria-invalid={problem.step === 'presentation'}
                    />
                  </label>
                  {problemOf('presentation')}
                  <div className="qt-form-actions">
                    <button type="submit" className="qt-btn-primary" disabled={Boolean(busy) || (Boolean(link) && link === final.presentation_url)}>
                      {final.presentation_url ? ft.replace : ft.send}
                    </button>
                  </div>
                </form>
              )}
            </li>
          </ol>
        </>
      )}
    </article>
  );
}
