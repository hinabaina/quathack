import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { finalText } from '../i18n/final';
import { fill, formatDateTime } from '../i18n/community';
import { adminFinals } from '../lib/final';

/** Organizers see who comes to the final and who has sent the presentation. Render it only for admins. */
export default function FinalistsPanel({ language, caseNames }) {
  const ft = finalText[language] || finalText.ru;
  const at = ft.admin;
  const [state, setState] = useState({ rows: null, failed: false });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let active = true;
    adminFinals().then(({ data, error }) => {
      if (active) setState({ rows: data || [], failed: Boolean(error) });
    });
    return () => {
      active = false;
    };
  }, [tick]);

  if (!state.rows) return null;
  const rows = state.rows;
  const count = (test) => rows.filter(test).length;
  const answer = (row) => (row.attending === null ? 'none' : row.attending ? 'yes' : 'no');
  const badge = { yes: 'qt-status-confirmed', no: 'qt-status-rejected', none: 'qt-status-pending' };

  return (
    <>
      <div className="qt-admin-toolbar">
        <p role="status">
          {state.failed ? ft.error : fill(at.summary, {
            yes: count((r) => r.attending === true),
            no: count((r) => r.attending === false),
            none: count((r) => r.attending === null),
            sent: count((r) => r.presentation_url),
          })}
        </p>
        <button type="button" className="qt-btn-secondary" onClick={() => setTick((n) => n + 1)}>
          <RefreshCw size={15} aria-hidden="true" />
          {at.refresh}
        </button>
      </div>
      {rows.length === 0 ? (
        !state.failed && <div className="qt-empty-state"><p>{at.empty}</p></div>
      ) : (
        <div className="qt-admin-table-wrap">
          <table className="qt-admin-table">
            <thead>
              <tr>
                <th>{at.team}</th>
                <th>{at.captain}</th>
                <th>{at.answer}</th>
                <th>{at.presentation}</th>
                <th>{at.repo}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.team_id}>
                  <td data-label={at.team}>
                    <strong>{row.name}</strong>
                    <div className="qt-small-muted">
                      {[caseNames[row.case_id] || row.case_id, row.place && fill(at.place, { place: row.place })].filter(Boolean).join(' · ')}
                    </div>
                    <ul className="qt-final-members">
                      {(row.members || []).map((m) => (
                        <li key={m.id}>{m.name}{m.joined && <span className="qt-tag">{at.joined}</span>}</li>
                      ))}
                    </ul>
                  </td>
                  <td data-label={at.captain}>
                    {row.captain}
                    <div className="qt-small-muted">{row.phone}</div>
                  </td>
                  <td data-label={at.answer}>
                    <span className={`qt-status-badge ${badge[answer(row)]}`}>{at[answer(row)]}</span>
                    <div className="qt-small-muted">
                      {row.answered_at
                        ? `${row.answered_by || ''} ${formatDateTime(row.answered_at, language)}`
                        : fill(ft.until, { date: formatDateTime(row.answer_until, language) })}
                    </div>
                  </td>
                  <td data-label={at.presentation}>
                    {row.presentation_url
                      ? <a href={row.presentation_url} target="_blank" rel="noopener noreferrer">{at.open}</a>
                      : '—'}
                    {row.presentation_at && <div className="qt-small-muted">{formatDateTime(row.presentation_at, language)}</div>}
                  </td>
                  <td data-label={at.repo}>
                    {row.repo_url ? <a href={row.repo_url} target="_blank" rel="noopener noreferrer">{at.open}</a> : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
