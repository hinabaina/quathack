import { Link, useSearchParams } from 'react-router-dom';
import { MapPin, Search, UserRoundPen, Users } from 'lucide-react';
import { ROLES } from '../../shared/registration.js';
import { listPeople } from '../lib/community.js';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import {
  TEAM_MAX_MEMBERS,
  communityText,
  educationText,
  fill,
} from '../i18n/community';
import { useDebouncedParams, useMyTeam, usePagedList } from './communityHooks';
import { AuthGate, Avatar, CatalogResults, InvitePanel, PortalLoading } from './communityShared';
import '../styles/portal.css';

const MAX_CARD_SKILLS = 6;
const TEXT_PARAMS = ['q', 'city'];
const fetchPeople = (args) => listPeople(args);

function PersonCard({ person, ct, isMe, canInvite, teamName }) {
  const skills = Array.isArray(person.skills) ? person.skills : [];
  const extraSkills = skills.length - MAX_CARD_SKILLS;
  const study = [educationText(ct, person), person.school_or_university].filter(Boolean).join(' · ');

  return (
    <li className="qt-elevated-card qt-person-card">
      <div className="qt-person-head">
        <Avatar name={person.full_name} />
        <div className="qt-person-id">
          <h2 className="qt-person-name">
            <Link to={`/people/${person.id}`}>{person.full_name}</Link>
          </h2>
          <div className="qt-person-tags">
            {person.preferred_role && (
              <span className="qt-tag">{ct.common.roles[person.preferred_role] || person.preferred_role}</span>
            )}
            {isMe && <span className="qt-mine-badge">{ct.common.you}</span>}
          </div>
        </div>
      </div>

      {(study || person.city) && (
        <div className="qt-person-meta">
          {study && <p>{study}</p>}
          {person.city && (
            <p>
              <MapPin size={14} aria-hidden="true" />
              {person.city}
            </p>
          )}
        </div>
      )}

      {skills.length > 0 ? (
        <ul className="qt-chip-list" aria-label={ct.person.skills}>
          {skills.slice(0, MAX_CARD_SKILLS).map((skill) => (
            <li key={skill} className="qt-chip">
              {skill}
            </li>
          ))}
          {extraSkills > 0 && <li className="qt-chip qt-chip-more">+{extraSkills}</li>}
        </ul>
      ) : (
        <p className="qt-small-muted">{ct.people.noSkills}</p>
      )}

      <div className="qt-person-foot">
        {person.team_id ? (
          <Link to={`/teams/${person.team_id}`} className="qt-team-link">
            <Users size={14} aria-hidden="true" />
            {fill(ct.common.inTeam, { team: person.team_name || '' })}
          </Link>
        ) : person.looking_for_team ? (
          <span className="qt-status-badge qt-status-looking">{ct.common.lookingForTeam}</span>
        ) : (
          <span className="qt-small-muted">{ct.common.noTeamYet}</span>
        )}
        {canInvite && (
          <InvitePanel ct={ct} teamName={teamName} profileId={person.id} personName={person.full_name} />
        )}
      </div>
    </li>
  );
}

export default function PeoplePage() {
  const { language } = useLanguage();
  useDocumentTitle('people');
  const ct = communityText[language] || communityText.ru;
  const { user, loading: authLoading } = useAuth();
  const myTeam = useMyTeam(user?.id);

  const [params, setParams] = useSearchParams();
  const [text, onTextChange, resetText] = useDebouncedParams(params, setParams, TEXT_PARAMS);
  const query = (params.get('q') || '').trim();
  const city = (params.get('city') || '').trim();
  const role = ROLES.includes(params.get('role')) ? params.get('role') : '';
  const looking = params.get('looking') === '1';

  const list = usePagedList(
    fetchPeople,
    { query: query || null, role: role || null, city: city || null, looking: looking ? true : null },
    Boolean(user),
  );

  const updateParam = (key, value) => {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
  };

  const hasFilters = Boolean(query || role || city || looking);
  const resetFilters = () => {
    resetText();
    setParams(new URLSearchParams(), { replace: true });
  };

  const canInviteFrom = myTeam.isCaptain && myTeam.memberCount < TEAM_MAX_MEMBERS;

  return (
    <section className="qt-page qt-portal-shell">
      <div className="qt-container">
        <div className="qt-portal-head">
          <div>
            <div className="qt-card-tag">{ct.people.kicker}</div>
            <h1 className="qt-portal-h1">{ct.people.title}</h1>
            <p className="qt-portal-sub">{ct.people.subtitle}</p>
          </div>
          {user && (
            <div className="qt-portal-head-actions">
              <Link to="/profile" className="qt-btn-secondary">
                <UserRoundPen size={15} aria-hidden="true" />
                {ct.people.editMine}
              </Link>
            </div>
          )}
        </div>

        {authLoading ? (
          <PortalLoading text={ct.common.loading} />
        ) : !user ? (
          <AuthGate ct={ct} />
        ) : (
          <>
            <form className="qt-portal-filter-wrap qt-community-filters" role="search" onSubmit={(e) => e.preventDefault()}>
              <div className="qt-community-filter-grid">
                <label className="qt-field qt-field-search">
                  <span>{ct.people.searchLabel}</span>
                  <span className="qt-input-icon">
                    <Search size={16} aria-hidden="true" />
                    <input
                      type="search"
                      value={text.q}
                      maxLength={80}
                      placeholder={ct.people.searchPlaceholder}
                      onChange={onTextChange('q')}
                    />
                  </span>
                </label>
                <label className="qt-field">
                  <span>{ct.people.roleLabel}</span>
                  <select value={role} onChange={(e) => updateParam('role', e.target.value)}>
                    <option value="">{ct.common.anyRole}</option>
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ct.common.roles[r]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="qt-field">
                  <span>{ct.people.cityLabel}</span>
                  <input
                    type="text"
                    value={text.city}
                    maxLength={60}
                    placeholder={ct.people.cityPlaceholder}
                    onChange={onTextChange('city')}
                  />
                </label>
              </div>
              <div className="qt-portal-filter-meta">
                <label className="qt-checkbox qt-checkbox-inline">
                  <input
                    type="checkbox"
                    checked={looking}
                    onChange={(e) => updateParam('looking', e.target.checked ? '1' : '')}
                  />
                  <span>{ct.people.lookingOnly}</span>
                </label>
                <span role="status" aria-live="polite">
                  {list.loaded && !list.loading && !list.error ? fill(ct.people.results, { count: list.total }) : ''}
                </span>
                {hasFilters && (
                  <button type="button" className="qt-text-btn" onClick={resetFilters}>
                    {ct.common.reset}
                  </button>
                )}
              </div>
            </form>

            <CatalogResults
              list={list}
              ct={ct}
              emptyText={hasFilters ? ct.people.emptyFiltered : ct.people.empty}
              emptyAction={
                hasFilters ? (
                  <button type="button" className="qt-btn-secondary" onClick={resetFilters}>
                    {ct.common.reset}
                  </button>
                ) : (
                  <Link to="/profile" className="qt-btn-secondary">
                    {ct.people.editMine}
                  </Link>
                )
              }
              renderItem={(person) => (
                <PersonCard
                  key={person.id}
                  person={person}
                  ct={ct}
                  isMe={person.id === user.id}
                  teamName={myTeam.team?.name}
                  canInvite={canInviteFrom && person.id !== user.id && !person.team_id}
                />
              )}
            />
          </>
        )}
      </div>
    </section>
  );
}
