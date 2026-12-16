import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { Crown, Plus, Search } from 'lucide-react';
import { ROLES } from '../../shared/registration.js';
import { listTeams } from '../lib/community.js';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { TEAM_MAX_MEMBERS, communityText, fill } from '../i18n/community';
import { useDebouncedParams, useMyTeam, usePagedList } from './communityHooks';
import { AuthGate, CatalogResults, PortalLoading } from './communityShared';
import '../styles/portal.css';

const TEXT_PARAMS = ['q'];
const fetchTeams = (args) => listTeams(args);

function TeamCard({ team, ct, isMine }) {
  const count = Number(team.member_count || 0);
  const roles = Array.isArray(team.needed_roles) ? team.needed_roles : [];
  const open = team.looking_for_members && count < TEAM_MAX_MEMBERS;

  return (
    <li className="qt-elevated-card qt-team-card">
      <div className="qt-team-card-top">
        <h2 className="qt-person-name">
          <Link to={`/teams/${team.id}`}>{team.name}</Link>
        </h2>
        <span className={`qt-status-badge ${open ? 'qt-status-looking' : 'qt-status-none'}`}>
          {open ? ct.common.lookingForMembers : ct.common.notLooking}
        </span>
      </div>

      <div className="qt-person-tags">
        <span className="qt-tag">{ct.common.teamStatuses[team.status] || team.status}</span>
        {team.case_id && <span className="qt-tag">{ct.common.cases[team.case_id] || team.case_id}</span>}
        {isMine && <span className="qt-mine-badge">{ct.team.yourTeam}</span>}
      </div>

      {team.description && <p className="qt-team-card-desc">{team.description}</p>}

      {roles.length > 0 && (
        <div className="qt-team-needs">
          <span className="qt-small-muted">{ct.teams.needs}</span>
          <ul className="qt-chip-list">
            {roles.map((r) => (
              <li key={r} className="qt-chip">
                {ct.common.roles[r] || r}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="qt-person-foot">
        <span className="qt-small-muted qt-team-captain">
          <Crown size={14} aria-hidden="true" />
          {fill(ct.teams.captain, { name: team.captain_name || '—' })}
        </span>
        <span className="qt-members-meter">
          <span className="qt-members-dots" aria-hidden="true">
            {Array.from({ length: TEAM_MAX_MEMBERS }, (_, i) => (
              <span key={i} className={i < count ? 'is-filled' : ''} />
            ))}
          </span>
          <span>
            <span className="qt-visually-hidden">{ct.common.members}: </span>
            {fill(ct.common.membersCount, { count })}
          </span>
        </span>
      </div>
    </li>
  );
}

export default function TeamsPage() {
  const { language } = useLanguage();
  useDocumentTitle('teams');
  const ct = communityText[language] || communityText.ru;
  const { user, profile, isAdmin, loading: authLoading } = useAuth();
  const myTeam = useMyTeam(user?.id);

  const [params, setParams] = useSearchParams();
  const [text, onTextChange, resetText] = useDebouncedParams(params, setParams, TEXT_PARAMS);
  const query = (params.get('q') || '').trim();
  const role = ROLES.includes(params.get('role')) ? params.get('role') : '';
  const looking = params.get('looking') === '1';

  const list = usePagedList(
    fetchTeams,
    { query: query || null, looking: looking ? true : null, role: role || null },
    Boolean(user && isAdmin),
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

  const hasFilters = Boolean(query || role || looking);
  const resetFilters = () => {
    resetText();
    setParams(new URLSearchParams(), { replace: true });
  };

  // Teams are confidential: participants see their own team in the cabinet.
  if (!authLoading && !isAdmin && (!user || profile)) return <Navigate to="/cabinet" replace />;

  return (
    <section className="qt-page qt-portal-shell">
      <div className="qt-container">
        <div className="qt-portal-head">
          <div>
            <div className="qt-card-tag">{ct.teams.kicker}</div>
            <h1 className="qt-portal-h1">{ct.teams.title}</h1>
            <p className="qt-portal-sub">{ct.teams.subtitle}</p>
          </div>
          {user && !myTeam.loading && !myTeam.team && (
            <div className="qt-portal-head-actions">
              <Link to="/cabinet" className="qt-btn-secondary">
                <Plus size={15} aria-hidden="true" />
                {ct.teams.create}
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
            <form className="qt-portal-filter-wrap" role="search" onSubmit={(e) => e.preventDefault()}>
              <div className="qt-community-filter-grid qt-community-filter-grid-2">
                <label className="qt-field">
                  <span>{ct.teams.searchLabel}</span>
                  <span className="qt-input-icon">
                    <Search size={16} aria-hidden="true" />
                    <input
                      type="search"
                      value={text.q}
                      maxLength={80}
                      placeholder={ct.teams.searchPlaceholder}
                      onChange={onTextChange('q')}
                    />
                  </span>
                </label>
                <label className="qt-field">
                  <span>{ct.teams.neededRole}</span>
                  <select value={role} onChange={(e) => updateParam('role', e.target.value)}>
                    <option value="">{ct.common.anyRole}</option>
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ct.common.roles[r]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="qt-portal-filter-meta">
                <label className="qt-checkbox qt-checkbox-inline">
                  <input
                    type="checkbox"
                    checked={looking}
                    onChange={(e) => updateParam('looking', e.target.checked ? '1' : '')}
                  />
                  <span>{ct.teams.lookingOnly}</span>
                </label>
                <span role="status" aria-live="polite">
                  {list.loaded && !list.loading && !list.error ? fill(ct.teams.results, { count: list.total }) : ''}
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
              emptyText={hasFilters ? ct.teams.emptyFiltered : ct.teams.empty}
              emptyAction={
                hasFilters ? (
                  <button type="button" className="qt-btn-secondary" onClick={resetFilters}>
                    {ct.common.reset}
                  </button>
                ) : (
                  <Link to="/cabinet" className="qt-btn-secondary">
                    {ct.teams.create}
                  </Link>
                )
              }
              renderItem={(team) => (
                <TeamCard key={team.id} team={team} ct={ct} isMine={myTeam.team?.id === team.id} />
              )}
            />
          </>
        )}
      </div>
    </section>
  );
}
