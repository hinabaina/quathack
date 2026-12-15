import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, ExternalLink, EyeOff, MapPin, UserRoundPen, Users } from 'lucide-react';
import { getPerson } from '../lib/community.js';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import {
  TEAM_MAX_MEMBERS,
  communityText,
  educationText,
  errorText,
  fill,
  handleUrl,
} from '../i18n/community';
import { asRow, useMyTeam } from './communityHooks';
import { AuthGate, Avatar, InvitePanel, PortalError, PortalLoading } from './communityShared';
import '../styles/portal.css';

const LINK_KINDS = [
  { kind: 'telegram', label: 'Telegram' },
  { kind: 'github', label: 'GitHub' },
  { kind: 'instagram', label: 'Instagram' },
];

export default function PersonPage() {
  const { id } = useParams();
  const { language } = useLanguage();
  const ct = communityText[language] || communityText.ru;
  const { user, loading: authLoading } = useAuth();
  const myTeam = useMyTeam(user?.id);

  const [result, setResult] = useState({ key: null, person: null, error: null });
  const [tick, setTick] = useState(0);
  const key = `${id}#${tick}`;

  useEffect(() => {
    if (!user) return undefined;
    let active = true;
    getPerson(id)
      .catch(() => ({ data: null, error: { code: 'network' } }))
      .then(({ data, error }) => {
        if (active) setResult({ key: `${id}#${tick}`, person: error ? null : asRow(data), error: error || null });
      });
    return () => {
      active = false;
    };
  }, [id, tick, user]);

  const loading = authLoading || (Boolean(user) && result.key !== key);
  const person = result.person;
  useDocumentTitle('person', person?.full_name);
  const isMe = Boolean(user && person && person.id === user.id);
  const skills = Array.isArray(person?.skills) ? person.skills : [];
  const links = LINK_KINDS.filter(({ kind }) => person?.[kind]);
  const canInvite =
    Boolean(person) &&
    !isMe &&
    !person.team_id &&
    myTeam.isCaptain &&
    myTeam.memberCount < TEAM_MAX_MEMBERS;

  let body;
  if (loading) {
    body = <PortalLoading text={ct.common.loading} />;
  } else if (!user) {
    body = <AuthGate ct={ct} />;
  } else if (result.error && result.error.code !== 'not_found') {
    body = (
      <PortalError text={errorText(ct, result.error)} retryLabel={ct.common.retry} onRetry={() => setTick((n) => n + 1)} />
    );
  } else if (!person) {
    body = (
      <div className="qt-empty-state">
        <p>{ct.person.notFound}</p>
        <Link to="/people" className="qt-btn-secondary">
          {ct.person.back}
        </Link>
      </div>
    );
  } else {
    const study = educationText(ct, person);
    body = (
      <div className="qt-profile-layout">
        <article className="qt-elevated-card qt-profile-main">
          <div className="qt-profile-hero">
            <Avatar name={person.full_name} size="lg" />
            <div className="qt-person-id">
              <h1 className="qt-portal-h1">{person.full_name}</h1>
              <div className="qt-person-tags">
                {person.preferred_role && (
                  <span className="qt-tag">{ct.common.roles[person.preferred_role] || person.preferred_role}</span>
                )}
                {person.looking_for_team && !person.team_id && (
                  <span className="qt-status-badge qt-status-looking">{ct.common.lookingForTeam}</span>
                )}
                {isMe && <span className="qt-mine-badge">{ct.common.you}</span>}
              </div>
            </div>
          </div>

          {isMe && person.is_public === false && (
            <div className="qt-alert qt-alert-info" style={{ marginBottom: 0 }}>
              <EyeOff size={18} aria-hidden="true" />
              <span>{ct.person.privateNote}</span>
            </div>
          )}

          <dl className="qt-dl">
            {(study || person.school_or_university) && (
              <div>
                <dt>{ct.person.education}</dt>
                <dd>{[study, person.school_or_university].filter(Boolean).join(' · ')}</dd>
              </div>
            )}
            {person.city && (
              <div>
                <dt>{ct.person.city}</dt>
                <dd>
                  <MapPin size={14} aria-hidden="true" /> {person.city}
                </dd>
              </div>
            )}
            <div>
              <dt>{ct.person.team}</dt>
              <dd>
                {person.team_id ? (
                  <Link to={`/teams/${person.team_id}`} className="qt-inline-link">
                    {person.team_name}
                  </Link>
                ) : (
                  ct.person.noTeam
                )}
              </dd>
            </div>
          </dl>

          <section className="qt-profile-section" aria-labelledby="person-bio">
            <h2 id="person-bio" className="qt-portal-h2">
              {ct.person.bio}
            </h2>
            <p className={person.bio ? 'qt-profile-bio' : 'qt-small-muted'}>{person.bio || ct.person.noBio}</p>
          </section>

          <section className="qt-profile-section" aria-labelledby="person-skills">
            <h2 id="person-skills" className="qt-portal-h2">
              {ct.person.skills}
            </h2>
            {skills.length ? (
              <ul className="qt-chip-list">
                {skills.map((skill) => (
                  <li key={skill} className="qt-chip">
                    {skill}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="qt-small-muted">{ct.people.noSkills}</p>
            )}
          </section>
        </article>

        <aside className="qt-profile-side">
          <div className="qt-elevated-card">
            <h2 className="qt-portal-h2">{ct.person.links}</h2>
            {links.length ? (
              <ul className="qt-link-list">
                {links.map(({ kind, label }) => (
                  <li key={kind}>
                    <a href={handleUrl(kind, person[kind])} target="_blank" rel="noopener noreferrer">
                      <span className="qt-link-kind">{label}</span>
                      <span className="qt-link-handle">@{person[kind]}</span>
                      <ExternalLink size={14} aria-hidden="true" />
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="qt-small-muted">{ct.person.noLinks}</p>
            )}
          </div>

          {(isMe || canInvite) && (
            <div className="qt-elevated-card">
              {isMe && (
                <Link to="/profile" className="qt-regbtn qt-regbtn-sm">
                  <UserRoundPen size={16} aria-hidden="true" />
                  {ct.person.edit}
                </Link>
              )}
              {canInvite && (
                <InvitePanel
                  ct={ct}
                  teamName={myTeam.team?.name}
                  profileId={person.id}
                  buttonLabel={ct.person.invite}
                  onSent={myTeam.reload}
                />
              )}
            </div>
          )}

          {person.team_id && (
            <Link to={`/teams/${person.team_id}`} className="qt-btn-secondary">
              <Users size={15} aria-hidden="true" />
              {fill(ct.common.inTeam, { team: person.team_name || '' })}
            </Link>
          )}
        </aside>
      </div>
    );
  }

  return (
    <section className="qt-page qt-portal-shell">
      <div className="qt-container">
        <div className="qt-portal-back-wrap">
          <Link to="/people" className="qt-portal-back-link">
            <ArrowLeft size={16} aria-hidden="true" />
            {ct.person.back}
          </Link>
        </div>
        {!person && <h1 className="qt-portal-h1 qt-page-title-gap">{ct.people.title}</h1>}
        {body}
      </div>
    </section>
  );
}
