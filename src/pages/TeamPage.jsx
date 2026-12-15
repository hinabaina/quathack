import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, Crown, Send, Settings, UserMinus } from 'lucide-react';
import { ROLES } from '../../shared/registration.js';
import {
  listMyRequests,
  removeTeamMember,
  requestToJoin,
  respondJoinRequest,
  updateTeamProfile,
} from '../lib/community.js';
import { CaptainNotice, TeamNameForm } from './TeamNameForm';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { PROFILE_LIMITS, TEAM_MAX_MEMBERS, communityText, errorText, fill } from '../i18n/community';
import { getTeamForViewer, normalizeRequests, teamCaptainId, teamMemberCount, teamMembers, useMyTeam } from './communityHooks';
import {
  AuthGate,
  Avatar,
  ConfirmButton,
  JoinCodeBox,
  LiveStatus,
  PortalError,
  PortalLoading,
  RequestItem,
} from './communityShared';
import '../styles/portal.css';

function ApplyForm({ ct, teamId, onSent }) {
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event) => {
    event.preventDefault();
    if (sending) return;
    setSending(true);
    setError('');
    const { error: err } = await requestToJoin(teamId, message.trim());
    setSending(false);
    if (err) {
      setError(errorText(ct, err));
      return;
    }
    setMessage('');
    onSent();
  };

  return (
    <form className="qt-form" onSubmit={submit} noValidate>
      <label className="qt-field">
        <span className="qt-field-head">
          <span>
            {ct.team.apply.messageLabel} <span className="qt-field-optional">({ct.common.optional})</span>
          </span>
          <span className="qt-counter">{PROFILE_LIMITS.message - message.length}</span>
        </span>
        <textarea
          id="team-apply-message"
          rows={4}
          maxLength={PROFILE_LIMITS.message}
          value={message}
          placeholder={ct.team.apply.placeholder}
          onChange={(e) => setMessage(e.target.value)}
          disabled={sending}
        />
      </label>
      {error && (
        <div className="qt-portal-field-error" role="alert">
          <AlertCircle size={16} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}
      <div className="qt-form-actions">
        <button type="submit" className="qt-regbtn qt-regbtn-sm" disabled={sending}>
          <Send size={16} aria-hidden="true" />
          {sending ? ct.common.sending : ct.team.apply.send}
        </button>
      </div>
    </form>
  );
}

function ManageForm({ ct, team, onSaved }) {
  const [description, setDescription] = useState(team.description || '');
  const [looking, setLooking] = useState(Boolean(team.looking_for_members));
  const [roles, setRoles] = useState(Array.isArray(team.needed_roles) ? team.needed_roles : []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const toggleRole = (role) => {
    setRoles((prev) => (prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role]));
  };

  const submit = async (event) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    const { error: err } = await updateTeamProfile({
      description: description.trim(),
      looking,
      neededRoles: ROLES.filter((r) => roles.includes(r)),
    });
    setSaving(false);
    if (err) {
      setError(errorText(ct, err));
      return;
    }
    onSaved(ct.team.manage.saved);
  };

  return (
    <form className="qt-form" onSubmit={submit} noValidate>
      <label className="qt-field">
        <span className="qt-field-head">
          <span>{ct.team.manage.descriptionLabel}</span>
          <span className="qt-counter">{PROFILE_LIMITS.teamDescription - description.length}</span>
        </span>
        <textarea
          rows={4}
          maxLength={PROFILE_LIMITS.teamDescription}
          value={description}
          placeholder={ct.team.manage.descriptionPlaceholder}
          onChange={(e) => setDescription(e.target.value)}
          disabled={saving}
        />
      </label>
      <label className="qt-checkbox">
        <input type="checkbox" checked={looking} onChange={(e) => setLooking(e.target.checked)} disabled={saving} />
        <span>{ct.team.manage.looking}</span>
      </label>
      <fieldset className="qt-fieldset">
        <legend>{ct.team.manage.neededRoles}</legend>
        <div className="qt-role-toggles">
          {ROLES.map((r) => (
            <label key={r} className={`qt-role-toggle ${roles.includes(r) ? 'is-on' : ''}`}>
              <input type="checkbox" checked={roles.includes(r)} onChange={() => toggleRole(r)} disabled={saving} />
              <span>{ct.common.roles[r]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {error && (
        <div className="qt-portal-field-error" role="alert">
          <AlertCircle size={16} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}
      <div className="qt-form-actions">
        <button type="submit" className="qt-btn-primary" disabled={saving}>
          {saving ? ct.common.saving : ct.team.manage.save}
        </button>
      </div>
    </form>
  );
}

export default function TeamPage() {
  const { id } = useParams();
  const { language } = useLanguage();
  const ct = communityText[language] || communityText.ru;
  const { user, profile, loading: authLoading } = useAuth();
  const myTeam = useMyTeam(user?.id);

  const [result, setResult] = useState({ key: null, team: null, error: null });
  const [requests, setRequests] = useState({ key: null, rows: [] });
  const [tick, setTick] = useState(0);
  const [notice, setNotice] = useState({ text: '', tone: 'ok' });
  const [busyId, setBusyId] = useState(null);
  const key = `${user?.id}:${id}#${tick}`;

  const reload = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    if (!user) return undefined;
    let active = true;
    Promise.all([
      getTeamForViewer(id, user.id).catch(() => ({ data: null, error: { code: 'network' } })),
      listMyRequests().catch(() => ({ data: [], error: { code: 'network' } })),
    ]).then(([teamRes, reqRes]) => {
      if (!active) return;
      setResult({ key, team: teamRes.data, error: teamRes.error });
      setRequests({ key, rows: reqRes.error ? [] : normalizeRequests(reqRes.data, user.id) });
    });
    return () => {
      active = false;
    };
  }, [id, key, user]);

  const team = result.key?.startsWith(`${user?.id}:${id}#`) ? result.team : null;
  const loading = authLoading || (Boolean(user) && result.key !== key && !team);
  useDocumentTitle('team', team?.name);
  const members = teamMembers(team);
  const count = teamMemberCount(team);
  const captainId = teamCaptainId(team);
  const isCaptain = Boolean(user && (team?.is_captain ?? captainId === user.id));
  const isMember = Boolean(user && (team?.is_member ?? members.some((m) => m.id === user.id)));
  const roles = Array.isArray(team?.needed_roles) ? team.needed_roles : [];
  const teamRequests = requests.rows.filter((r) => r.team_id === team?.id);
  const incomingApplications = teamRequests.filter((r) => r.kind === 'request' && r.direction === 'incoming' && r.status === 'pending');
  const myPendingApplication =
    teamRequests.find((r) => r.kind === 'request' && r.direction === 'outgoing' && r.status === 'pending') ||
    (team?.my_request?.kind === 'request' && team.my_request.status === 'pending' ? team.my_request : null);
  const myPendingInvite = teamRequests.find((r) => r.kind === 'invite' && r.direction === 'incoming' && r.status === 'pending');

  const say = (text, tone = 'ok') => setNotice({ text, tone });

  const respond = async (request, accept) => {
    setBusyId(request.id);
    const { error } = await respondJoinRequest(request.id, accept);
    setBusyId(null);
    if (error) {
      say(errorText(ct, error), 'error');
      return;
    }
    say(accept ? (request.kind === 'invite' ? ct.cabinet.accepted : ct.team.manage.accepted) : ct.team.manage.declined);
    reload();
    myTeam.reload();
  };

  const remove = async (member) => {
    setBusyId(member.id);
    const { error } = await removeTeamMember(member.id);
    setBusyId(null);
    if (error) {
      say(errorText(ct, error), 'error');
      return;
    }
    say(fill(ct.team.manage.removed, { name: member.full_name || ct.common.member }));
    reload();
  };

  let applyBlock = null;
  if (team && !isMember) {
    let note = '';
    if (myPendingInvite) note = '';
    else if (profile && !['participant', 'captain'].includes(profile.role)) note = ct.team.apply.onlyParticipants;
    else if (!myTeam.loading && myTeam.team) note = ct.team.apply.haveTeam;
    else if (myPendingApplication) note = ct.team.apply.pending;
    else if (count >= TEAM_MAX_MEMBERS) note = ct.team.apply.full;
    else if (!team.looking_for_members) note = ct.team.apply.closed;

    applyBlock = (
      <section className="qt-elevated-card" aria-labelledby="team-apply">
        <h2 id="team-apply" className="qt-portal-h2">
          {ct.team.apply.title}
        </h2>
        {myPendingInvite ? (
          <ul className="qt-request-list">
            <RequestItem
              ct={ct}
              language={language}
              request={myPendingInvite}
              busy={busyId === myPendingInvite.id}
              onRespond={respond}
              showTeam={false}
            />
          </ul>
        ) : note ? (
          <p className="qt-small-muted">{note}</p>
        ) : myTeam.loading ? (
          <p className="qt-small-muted">{ct.common.loading}</p>
        ) : (
          <>
            <p className="qt-small-muted">{ct.team.apply.desc}</p>
            <ApplyForm
              ct={ct}
              teamId={team.id}
              onSent={() => {
                say(ct.team.apply.sent);
                reload();
              }}
            />
          </>
        )}
      </section>
    );
  }

  let body;
  if (loading) {
    body = <PortalLoading text={ct.common.loading} />;
  } else if (!user) {
    body = <AuthGate ct={ct} />;
  } else if (result.error && result.error.code !== 'not_found') {
    body = <PortalError text={errorText(ct, result.error)} retryLabel={ct.common.retry} onRetry={reload} />;
  } else if (!team) {
    body = (
      <div className="qt-empty-state">
        <p>{ct.team.notFound}</p>
        <Link to="/teams" className="qt-btn-secondary">
          {ct.team.back}
        </Link>
      </div>
    );
  } else {
    const open = team.looking_for_members && count < TEAM_MAX_MEMBERS;
    body = (
      <>
        {isCaptain && <CaptainNotice ct={ct} message={team.admin_notice} />}
        <div className="qt-portal-head">
          <div>
            <div className="qt-card-tag">{isMember ? ct.team.yourTeam : ct.teams.kicker}</div>
            <h1 className="qt-portal-h1">{team.name}</h1>
            <div className="qt-person-tags qt-team-head-tags">
              <span className="qt-tag">{ct.common.teamStatuses[team.status] || team.status}</span>
              <span className="qt-tag">
                {team.case_id ? ct.common.cases[team.case_id] || team.case_id : ct.team.caseNotChosen}
              </span>
              <span className={`qt-status-badge ${open ? 'qt-status-looking' : 'qt-status-none'}`}>
                {open ? ct.common.lookingForMembers : ct.common.notLooking}
              </span>
            </div>
          </div>
        </div>

        <LiveStatus message={notice.text} tone={notice.tone} />

        <div className="qt-profile-layout">
          <div className="qt-stack">
            <section className="qt-elevated-card" aria-labelledby="team-about">
              <h2 id="team-about" className="qt-portal-h2">
                {ct.team.description}
              </h2>
              <p className={team.description ? 'qt-profile-bio' : 'qt-small-muted'}>
                {team.description || ct.team.noDescription}
              </p>
              <div>
                <h3 className="qt-mini-head">{ct.team.neededRoles}</h3>
                {roles.length ? (
                  <ul className="qt-chip-list">
                    {roles.map((r) => (
                      <li key={r} className="qt-chip">
                        {ct.common.roles[r] || r}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="qt-small-muted">{ct.team.noNeededRoles}</p>
                )}
              </div>
            </section>

            <section className="qt-elevated-card" aria-labelledby="team-members">
              <h2 id="team-members" className="qt-portal-h2">
                {ct.team.members} ({fill(ct.common.membersCount, { count })})
              </h2>
              <ul className="qt-member-list">
                {members.map((m) => (
                  <li key={m.id} className="qt-member-row">
                    <Avatar name={m.full_name} size="sm" />
                    <div className="qt-member-info">
                      {m.full_name ? (
                        <Link to={`/people/${m.id}`} className="qt-inline-link">
                          {m.full_name}
                        </Link>
                      ) : (
                        <span>{ct.common.member}</span>
                      )}
                      <span className="qt-small-muted">
                        {m.is_captain ? (
                          <>
                            <Crown size={13} aria-hidden="true" /> {ct.common.captain}
                          </>
                        ) : (
                          ct.common.member
                        )}
                        {m.role_in_team ? ` · ${ct.common.roles[m.role_in_team] || m.role_in_team}` : ''}
                      </span>
                    </div>
                    {isCaptain && !m.is_captain && m.id !== user.id && (
                      <ConfirmButton
                        icon={<UserMinus size={14} aria-hidden="true" />}
                        label={ct.team.manage.remove}
                        question={fill(ct.team.manage.removeConfirm, { name: m.full_name || ct.common.member })}
                        confirmLabel={ct.team.manage.remove}
                        cancelLabel={ct.common.cancel}
                        busy={busyId === m.id}
                        onConfirm={() => remove(m)}
                      />
                    )}
                  </li>
                ))}
              </ul>
            </section>

            {applyBlock}
          </div>

          {(isCaptain || (isMember && team.join_code)) && (
            <aside className="qt-stack">
              {isCaptain && (
                <section className="qt-elevated-card" aria-labelledby="team-requests">
                  <h2 id="team-requests" className="qt-portal-h2">
                    {ct.team.manage.requestsTitle}
                  </h2>
                  {incomingApplications.length ? (
                    <ul className="qt-request-list">
                      {incomingApplications.map((r) => (
                        <RequestItem
                          key={r.id}
                          ct={ct}
                          language={language}
                          request={r}
                          busy={busyId === r.id}
                          onRespond={respond}
                          showTeam={false}
                        />
                      ))}
                    </ul>
                  ) : (
                    <p className="qt-small-muted">{ct.team.manage.requestsEmpty}</p>
                  )}
                </section>
              )}

              {team.join_code && (
                <JoinCodeBox
                  ct={ct}
                  code={team.join_code}
                  canRegenerate={isCaptain}
                  hint={isCaptain ? ct.team.manage.codeHint : ct.cabinet.teamCodeMemberHint}
                  onRegenerated={() => {
                    say(ct.team.manage.regenerated);
                    reload();
                  }}
                />
              )}

              {isCaptain && (
                <section className="qt-elevated-card" aria-labelledby="team-manage">
                  <h2 id="team-manage" className="qt-portal-h2">
                    <Settings size={18} aria-hidden="true" /> {ct.team.manage.title}
                  </h2>
                  <TeamNameForm
                    key={team.id}
                    ct={ct}
                    team={team}
                    onSaved={(row) => setResult((prev) => prev.team?.id === row.id
                      ? { ...prev, team: { ...prev.team, ...row } }
                      : prev)}
                  />
                  <ManageForm
                    key={`${team.description}|${team.looking_for_members}|${roles.join(',')}`}
                    ct={ct}
                    team={team}
                    onSaved={(text) => {
                      say(text);
                      reload();
                    }}
                  />
                </section>
              )}
            </aside>
          )}
        </div>
      </>
    );
  }

  return (
    <section className="qt-page qt-portal-shell">
      <div className="qt-container">
        <div className="qt-portal-back-wrap">
          <Link to="/teams" className="qt-portal-back-link">
            <ArrowLeft size={16} aria-hidden="true" />
            {ct.team.back}
          </Link>
        </div>
        {!team && <h1 className="qt-portal-h1 qt-page-title-gap">{ct.teams.title}</h1>}
        {body}
      </div>
    </section>
  );
}
