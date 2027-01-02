import { useEffect, useState } from 'react';
import { AlertCircle, Crown, DoorOpen, UserMinus } from 'lucide-react';
import { finalText } from '../i18n/final';
import { errorText, fill, formatDateTime } from '../i18n/community';
import { joinTeamByCode, leaveTeam, removeTeamMember } from '../lib/community';
import { finalRostersUntil, myFinal, transferCaptain } from '../lib/final';
import { JOIN_CODE_RE, clearInviteCode, normalizeJoinCode, readInviteCode } from '../lib/invite';
import { ConfirmButton, JoinCodeBox } from './communityShared';

const Problem = ({ text }) => text && (
  <p className="qt-portal-field-error" role="alert">
    <AlertCircle size={16} aria-hidden="true" />
    <span>{text}</span>
  </p>
);

/** A finalist team changes its line-up: the code for new people, captaincy, removing and leaving. */
export function FinalRoster({ ct, language, team, roster, userId, onChanged }) {
  const rt = (finalText[language] || finalText.ru).roster;
  const [final, setFinal] = useState(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const isCaptain = team.captain_id === userId;

  useEffect(() => {
    let active = true;
    myFinal().then(({ data }) => {
      if (active) setFinal(data);
    });
    return () => {
      active = false;
    };
  }, [team.id]);

  // Until the date is known nothing is promised; the server checks it again on every action.
  if (!final) return null;
  const until = formatDateTime(final.presentation_until, language);
  if (!final.presentation_open) {
    return (
      <div className="qt-subpanel">
        <h3>{rt.title}</h3>
        <p className="qt-small-muted">{fill(rt.closed, { date: until })}</p>
      </div>
    );
  }

  const run = async (action, notice) => {
    setBusy(true);
    setProblem('');
    const { error } = await action;
    setBusy(false);
    if (error) setProblem(errorText(ct, error));
    else onChanged(notice);
  };
  const others = roster.filter((m) => m.profile_id !== userId);

  return (
    <div className="qt-subpanel qt-final-roster">
      <h3>{rt.title}</h3>
      <p>{fill(rt.desc, { date: until })}</p>
      <p className="qt-small-muted">{rt.keep}</p>

      {roster.length >= 4 ? <p className="qt-small-warn">{isCaptain ? rt.fullCaptain : rt.full}</p> : team.join_code && (
        <JoinCodeBox
          ct={ct}
          code={team.join_code}
          canRegenerate={isCaptain}
          hint={rt.codeHint}
          onRegenerated={() => onChanged(ct.cabinet.regenerated)}
        />
      )}

      {isCaptain && others.length > 0 && (
        <ul className="qt-final-roster-list">
          {others.map((m) => (
            <li key={m.profile_id}>
              <strong>{m.full_name}</strong>
              <div className="qt-form-actions">
                <ConfirmButton
                  className="qt-btn-ghost-sm"
                  icon={<Crown size={14} aria-hidden="true" />}
                  label={rt.makeCaptain}
                  question={fill(rt.makeCaptainConfirm, { name: m.full_name })}
                  confirmLabel={rt.makeCaptain}
                  cancelLabel={ct.common.cancel}
                  busy={busy}
                  onConfirm={() => run(transferCaptain(m.profile_id), fill(rt.captainChanged, { name: m.full_name }))}
                />
                <ConfirmButton
                  icon={<UserMinus size={14} aria-hidden="true" />}
                  label={ct.team.manage.remove}
                  question={fill(ct.team.manage.removeConfirm, { name: m.full_name })}
                  confirmLabel={ct.team.manage.remove}
                  cancelLabel={ct.common.cancel}
                  busy={busy}
                  onConfirm={() => run(removeTeamMember(m.profile_id), fill(ct.team.manage.removed, { name: m.full_name }))}
                />
              </div>
            </li>
          ))}
        </ul>
      )}

      {isCaptain ? <p className="qt-small-muted">{rt.captainLeave}</p> : (
        <ConfirmButton
          icon={<DoorOpen size={15} aria-hidden="true" />}
          label={ct.cabinet.leave}
          question={fill(ct.cabinet.leaveConfirm, { team: team.name })}
          confirmLabel={ct.cabinet.leave}
          cancelLabel={ct.common.cancel}
          busy={busy}
          onConfirm={() => run(leaveTeam(), ct.cabinet.left)}
        />
      )}
      <Problem text={problem} />
    </div>
  );
}

/** For people in a team that is not in the final: move to a finalist team by its code. */
export function FinalInvite({ ct, language, teamName, role, onJoined }) {
  const it = (finalText[language] || finalText.ru).invite;
  const [until, setUntil] = useState(null);
  const [saved] = useState(readInviteCode);
  const [code, setCode] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  useEffect(() => {
    let active = true;
    finalRostersUntil().then(({ data }) => {
      if (active) setUntil(data || null);
    });
    return () => {
      active = false;
    };
  }, []);

  if (!until) return null;

  const join = async () => {
    const clean = normalizeJoinCode(code);
    if (!JOIN_CODE_RE.test(clean)) {
      setProblem(ct.cabinet.codeInvalid);
      return;
    }
    setBusy(true);
    setProblem('');
    const { error } = await joinTeamByCode(clean, role);
    setBusy(false);
    if (error) {
      setProblem(errorText(ct, error));
      return;
    }
    clearInviteCode();
    onJoined(ct.cabinet.joined);
  };

  return (
    <details className="qt-subpanel qt-final-invite" open={Boolean(saved)}>
      <summary>{it.title}</summary>
      <div className="qt-form">
        <p>{fill(it.desc, { team: teamName, date: formatDateTime(until, language) })}</p>
        <label className="qt-field">
          <span>{ct.cabinet.codeLabel}</span>
          <input
            type="text"
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            maxLength={12}
            value={code}
            onChange={(event) => setCode(event.target.value)}
            placeholder={ct.cabinet.codePlaceholder}
            disabled={busy}
          />
        </label>
        <ConfirmButton
          className="qt-btn-primary"
          label={it.join}
          question={fill(it.confirm, { team: teamName })}
          confirmLabel={it.join}
          cancelLabel={ct.common.cancel}
          busy={busy}
          onConfirm={join}
        />
        <Problem text={problem} />
      </div>
    </details>
  );
}
