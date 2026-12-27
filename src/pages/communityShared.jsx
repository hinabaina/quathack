import { useEffect, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, Check, Copy, KeyRound, LogIn, RefreshCw, Send, UserPlus, X } from 'lucide-react';
import { inviteToTeam, publicStats, regenerateJoinCode } from '../lib/community.js';
import { PROFILE_LIMITS, errorText, fill, formatDateTime, initials } from '../i18n/community';
import { asRow } from './communityHooks';
import '../styles/community.css';

export function Avatar({ name, size = 'md' }) {
  return (
    <span className={`qt-avatar qt-avatar-${size}`} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

export function PortalLoading({ text }) {
  return (
    <div className="qt-empty-state" role="status" aria-live="polite">
      <p>{text}</p>
    </div>
  );
}

export function PortalError({ text, retryLabel, onRetry }) {
  return (
    <div className="qt-alert qt-alert-error" role="alert">
      <AlertCircle size={18} aria-hidden="true" />
      <div className="qt-alert-row">
        <span>{text}</span>
        {onRetry && (
          <button type="button" className="qt-btn-ghost-sm" onClick={onRetry}>
            <RefreshCw size={14} aria-hidden="true" />
            {retryLabel}
          </button>
        )}
      </div>
    </div>
  );
}

// Polite live region that is always present so screen readers announce later changes.
export function LiveStatus({ message, tone = 'ok' }) {
  return (
    <div className={`qt-live-status ${message ? `is-${tone}` : ''}`} role="status" aria-live="polite">
      {message}
    </div>
  );
}

// Error / loading / empty / list + "Show more" for a usePagedList result.
export function CatalogResults({ list, ct, emptyText, emptyAction, renderItem }) {
  if (list.error) {
    return <PortalError text={errorText(ct, list.error)} retryLabel={ct.common.retry} onRetry={list.retry} />;
  }
  if (!list.loaded || (list.loading && list.rows.length === 0)) {
    return <PortalLoading text={ct.common.loading} />;
  }
  if (list.rows.length === 0) {
    return (
      <div className="qt-empty-state">
        <p>{emptyText}</p>
        {emptyAction}
      </div>
    );
  }
  return (
    <>
      <ul className={`qt-community-grid ${list.loading ? 'is-stale' : ''}`} aria-busy={list.loading}>
        {list.rows.map(renderItem)}
      </ul>
      <div className="qt-load-more">
        <p className="qt-small-muted">{fill(ct.common.shown, { shown: list.rows.length, total: list.total })}</p>
        {list.moreError && (
          <PortalError text={errorText(ct, list.moreError)} />
        )}
        {list.rows.length < list.total && (
          <button type="button" className="qt-btn-secondary" onClick={list.loadMore} disabled={list.loadingMore}>
            {list.loadingMore ? ct.common.loading : ct.common.loadMore}
          </button>
        )}
      </div>
    </>
  );
}

// A button that asks for an inline confirmation before a destructive action.
export function ConfirmButton({ label, question, confirmLabel, cancelLabel, onConfirm, busy, className = 'qt-btn-danger-sm', icon }) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <button type="button" className={className} onClick={() => setAsking(true)} disabled={busy}>
        {icon}
        {label}
      </button>
    );
  }
  return (
    <div className="qt-confirm" role="group" aria-label={question}>
      <span className="qt-confirm-text">{question}</span>
      <button
        type="button"
        className="qt-btn-danger-sm"
        // Focus moves to the confirmation the user just asked for.
        autoFocus
        disabled={busy}
        onClick={async () => {
          await onConfirm();
          setAsking(false);
        }}
      >
        {confirmLabel}
      </button>
      <button type="button" className="qt-btn-ghost-sm" onClick={() => setAsking(false)} disabled={busy}>
        {cancelLabel}
      </button>
    </div>
  );
}

// One application or invitation with the actions that fit its direction and status.
export function RequestItem({ ct, language, request, busy, onRespond, onCancel, showTeam = true }) {
  const incoming = request.direction === 'incoming';
  const kindLabel = request.kind === 'invite' ? ct.cabinet.kindInvite : ct.cabinet.kindRequest;
  // The other side of the request: the person for captains, the team for participants.
  const personSide = (request.kind === 'request' && incoming) || (request.kind === 'invite' && !incoming);
  const pending = request.status === 'pending';

  return (
    <li className="qt-request-item">
      <div className="qt-request-main">
        <div className="qt-person-tags">
          <span className="qt-tag">{kindLabel}</span>
          <span className={`qt-status-badge qt-status-${pending ? 'pending' : request.status === 'accepted' ? 'confirmed' : 'none'}`}>
            {ct.cabinet.statuses[request.status] || request.status}
          </span>
        </div>
        <p className="qt-request-who">
          {personSide ? (
            <Link to={`/people/${request.profile_id}`} className="qt-inline-link">
              {fill(incoming ? ct.cabinet.fromPerson : ct.cabinet.toPerson, { name: request.personName })}
            </Link>
          ) : null}
          {showTeam && (
            <Link to={`/teams/${request.team_id}`} className="qt-inline-link">
              {fill(ct.cabinet.teamLabel, { team: request.teamName })}
            </Link>
          )}
        </p>
        {request.message && <p className="qt-request-message">«{request.message}»</p>}
        {request.created_at && <p className="qt-small-muted">{formatDateTime(request.created_at, language)}</p>}
      </div>
      {pending && (
        <div className="qt-request-actions">
          {incoming ? (
            <>
              <button type="button" className="qt-btn-primary qt-btn-sm" disabled={busy} onClick={() => onRespond(request, true)}>
                <Check size={15} aria-hidden="true" />
                {ct.cabinet.accept}
              </button>
              <button type="button" className="qt-btn-ghost-sm" disabled={busy} onClick={() => onRespond(request, false)}>
                <X size={15} aria-hidden="true" />
                {ct.cabinet.decline}
              </button>
            </>
          ) : (
            onCancel && (
              <button type="button" className="qt-btn-ghost-sm" disabled={busy} onClick={() => onCancel(request)}>
                {ct.cabinet.cancel}
              </button>
            )
          )}
        </div>
      )}
    </li>
  );
}

export function JoinCodeBox({ ct, code, canRegenerate, onRegenerated, hint }) {
  // null | 'code' | 'link': what was copied last.
  const [copied, setCopied] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // A new participant registers by this link and finds the team code already filled in.
  const inviteLink = `${window.location.origin}/join/${code}`;

  const copy = async (what) => {
    try {
      await navigator.clipboard.writeText(what === 'link' ? inviteLink : code);
      setCopied(what);
      window.setTimeout(() => setCopied(null), 1800);
    } catch {
      setCopied(null);
    }
  };

  const regenerate = async () => {
    setBusy(true);
    setError('');
    const { error: err } = await regenerateJoinCode();
    setBusy(false);
    if (err) {
      setError(errorText(ct, err));
      return;
    }
    onRegenerated();
  };

  return (
    <div className="qt-subpanel qt-code-box">
      <h3>
        <KeyRound size={16} aria-hidden="true" /> {ct.team.manage.codeTitle}
      </h3>
      <p className="qt-small-muted">{hint}</p>
      <div className="qt-copy-row">
        <code className="qt-code-id qt-join-code">{code}</code>
        <button type="button" className="qt-btn-secondary qt-btn-sm" onClick={() => copy('code')}>
          {copied === 'code' ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          {copied === 'code' ? ct.common.copied : ct.common.copy}
        </button>
      </div>
      <p className="qt-small-muted">{ct.cabinet.inviteHint}</p>
      <div className="qt-copy-row">
        <code className="qt-code-id">{inviteLink}</code>
        <button type="button" className="qt-btn-secondary qt-btn-sm" onClick={() => copy('link')}>
          {copied === 'link' ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          {copied === 'link' ? ct.common.copied : ct.cabinet.copyInvite}
        </button>
      </div>
      <span className="sr-only" role="status" aria-live="polite">
        {copied ? ct.common.copied : ''}
      </span>
      {canRegenerate && (
        <ConfirmButton
          className="qt-btn-ghost-sm"
          icon={<RefreshCw size={14} aria-hidden="true" />}
          label={ct.team.manage.regenerate}
          question={ct.team.manage.regenerateConfirm}
          confirmLabel={ct.team.manage.regenerate}
          cancelLabel={ct.common.cancel}
          busy={busy}
          onConfirm={regenerate}
        />
      )}
      {error && (
        <div className="qt-portal-field-error" role="alert">
          <AlertCircle size={16} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}

// Shown to anonymous visitors instead of profiles and teams.
export function AuthGate({ ct }) {
  const [stats, setStats] = useState(null);

  useEffect(() => {
    let active = true;
    publicStats()
      .then(({ data }) => {
        if (active && data) setStats(asRow(data));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="qt-portal-card qt-gate-card">
      <h2 className="qt-portal-h2">{ct.gate.title}</h2>
      <p className="qt-card-meta">{ct.gate.desc}</p>
      {stats && (
        <div className="qt-gate-stats">
          <p className="qt-portal-filter-label">{ct.gate.statsLabel}</p>
          <dl>
            <div>
              <dt>{ct.gate.participants}</dt>
              <dd>{Number(stats.participants || 0)}</dd>
            </div>
            <div>
              <dt>{ct.gate.teams}</dt>
              <dd>{Number(stats.teams || 0)}</dd>
            </div>
            <div>
              <dt>{ct.gate.looking}</dt>
              <dd>{Number(stats.looking_for_team || 0)}</dd>
            </div>
          </dl>
        </div>
      )}
      <div className="qt-form-actions">
        <Link to="/login" className="qt-regbtn qt-regbtn-sm">
          <LogIn size={16} aria-hidden="true" />
          {ct.gate.login}
        </Link>
        <Link to="/#register" className="qt-btn-secondary">
          {ct.gate.register}
        </Link>
      </div>
    </div>
  );
}

// "Invite to my team" disclosure: a button that opens a short message form.
export function InvitePanel({ ct, teamName, profileId, personName, buttonLabel, onSent }) {
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    if (sending) return;
    setSending(true);
    setError('');
    const { error: err } = await inviteToTeam(profileId, message.trim());
    setSending(false);
    if (err) {
      setError(errorText(ct, err));
      return;
    }
    setSent(true);
    setOpen(false);
    setMessage('');
    onSent?.();
  };

  return (
    <div className="qt-invite-panel">
      <LiveStatus message={sent ? ct.invite.sent : ''} />
      {!sent && !open && (
        <button
          type="button"
          className="qt-btn-secondary qt-btn-sm"
          aria-expanded="false"
          aria-controls={formId}
          onClick={() => setOpen(true)}
        >
          <UserPlus size={15} aria-hidden="true" />
          {buttonLabel || ct.people.invite}
          {personName ? <span className="sr-only">: {personName}</span> : null}
        </button>
      )}
      {open && (
        <form id={formId} className="qt-form qt-invite-form" onSubmit={submit} noValidate>
          <p className="qt-invite-title">{fill(ct.invite.title, { team: teamName || '' })}</p>
          <label className="qt-field">
            <span className="qt-field-head">
              <span>
                {ct.invite.messageLabel} <span className="qt-field-optional">({ct.common.optional})</span>
              </span>
              <span className="qt-counter">{PROFILE_LIMITS.message - message.length}</span>
            </span>
            <textarea
              rows={3}
              maxLength={PROFILE_LIMITS.message}
              value={message}
              placeholder={ct.invite.placeholder}
              onChange={(e) => setMessage(e.target.value)}
              disabled={sending}
              // Focus moves into the form the user just opened.
              autoFocus
            />
          </label>
          {error && (
            <div className="qt-portal-field-error" role="alert">
              <AlertCircle size={16} aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}
          <div className="qt-form-actions">
            <button type="submit" className="qt-btn-primary qt-btn-sm" disabled={sending}>
              <Send size={15} aria-hidden="true" />
              {sending ? ct.common.sending : ct.invite.send}
            </button>
            <button
              type="button"
              className="qt-btn-ghost-sm"
              onClick={() => {
                setOpen(false);
                setError('');
              }}
              disabled={sending}
            >
              {ct.common.cancel}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
