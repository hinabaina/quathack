import { useEffect, useState } from 'react';
import { AlertCircle, MessageSquareText, PartyPopper, RefreshCw, Trophy } from 'lucide-react';
import { resultsText } from '../i18n/results';
import { judgeText } from '../i18n/judge';
import { fill } from '../i18n/community';
import { caseText } from '../lib/cases';
import { describeCriteria, maxTotal, myTeamResult } from '../lib/judging';

const LOCALES = { ru: 'ru-RU', kz: 'ru-RU', en: 'en-US' };

/**
 * Place, points and jury feedback of the viewer's team. Renders nothing until the results are published.
 * finalistName: name of a team that has reached the final, otherwise null.
 */
export default function TeamResultCard({ teamId, finalistName, cases, language, retryLabel }) {
  const [state, setState] = useState({ teamId: null, data: null, error: false });
  const [tick, setTick] = useState(0);
  const rt = resultsText[language] || resultsText.ru;

  useEffect(() => {
    let active = true;
    myTeamResult('online').then(({ data, error }) => {
      if (active) setState({ teamId, data, error: Boolean(error) });
    });
    return () => {
      active = false;
    };
  }, [teamId, tick]);

  if (state.teamId !== teamId) return null;
  if (state.error) {
    return (
      <div className="qt-alert qt-alert-error" role="alert">
        <AlertCircle size={18} aria-hidden="true" />
        <div className="qt-alert-row">
          <span>{rt.error}</span>
          <button type="button" className="qt-btn-ghost-sm" onClick={() => setTick((n) => n + 1)}>
            <RefreshCw size={14} aria-hidden="true" />
            {retryLabel}
          </button>
        </div>
      </div>
    );
  }
  const result = state.data;
  if (!result) return null;

  const number = (value) => Number(value).toLocaleString(LOCALES[language] || LOCALES.ru, { maximumFractionDigits: 2 });
  const caseItem = cases.find((item) => item.id === result.case_id);
  const texts = caseText(caseItem, language).text;
  const criteria = describeCriteria(result.criteria, texts?.criteria, (judgeText[language] || judgeText.ru).criteria);

  return (
    <article className="qt-elevated-card qt-team-result" aria-labelledby="team-result-title">
      <div className="qt-card-head-row">
        <h2 className="qt-portal-h2" id="team-result-title">
          <Trophy size={19} aria-hidden="true" />
          {rt.title}
        </h2>
        {texts?.title && <span className="qt-tag">{texts.title}</span>}
      </div>

      {finalistName && (
        <div className="qt-team-result-finalist">
          <PartyPopper size={26} aria-hidden="true" />
          <div>
            <strong>{rt.finalistTitle}</strong>
            <p>{fill(rt.finalistText, { team: finalistName })}</p>
          </div>
        </div>
      )}

      <dl className="qt-team-result-main">
        <div>
          <dt>{rt.place}</dt>
          <dd><strong>{result.place}</strong> {fill(rt.placeOf, { count: result.teams_count })}</dd>
        </div>
        <div>
          <dt>{rt.total}</dt>
          <dd><strong>{number(result.total)}</strong> {fill(rt.totalOf, { max: maxTotal(criteria) })}</dd>
        </div>
      </dl>
      {result.compared && <p className="qt-small-muted">{rt.compared}</p>}

      <div>
        <h3>{rt.criteria}</h3>
        <dl className="qt-team-result-criteria">
          {criteria.map((c) => (
            <div key={c.id}>
              <dt>{c.name}</dt>
              <dd>{number(result.scores[c.id] ?? 0)} / {c.max}</dd>
              <span className="qt-team-result-bar" aria-hidden="true">
                <span style={{ width: `${Math.min(100, (100 * (result.scores[c.id] ?? 0)) / c.max)}%` }} />
              </span>
            </div>
          ))}
        </dl>
      </div>

      <div>
        <h3><MessageSquareText size={17} aria-hidden="true" /> {rt.feedback}</h3>
        <p className="qt-team-result-feedback" lang="ru">{result.feedback}</p>
      </div>
    </article>
  );
}
