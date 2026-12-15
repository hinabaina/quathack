import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, Phone, Plus, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { usePortalLanguage } from '../hooks/usePortalLanguage';
import { authText } from '../i18n/auth';
import BrickBuddy from '../components/BrickBuddy';
import '../styles/portal.css';

export default function LobbyPage() {
  const { language, t } = usePortalLanguage();
  const at = authText[language] || authText.ru;
  const { isConfigured, user } = useAuth();

  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(isConfigured);
  const [error, setError] = useState('');

  const [typeFilter, setTypeFilter] = useState('all'); // 'all' | 'need_team' | 'need_member'
  const [caseFilter, setCaseFilter] = useState('all'); // 'all' | 'olzha' | 'alur'
  const [skillFilter, setSkillFilter] = useState('all');

  const [showForm, setShowForm] = useState(false);
  const [postType, setPostType] = useState('need_team');
  const [postCase, setPostCase] = useState('olzha');
  const [skillsInput, setSkillsInput] = useState('');
  const [postText, setPostText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  const [revealedContacts, setRevealedContacts] = useState({}); // { [postId]: { author_name, phone, school_or_university } }
  const [contactLoadingId, setContactLoadingId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);

  const formTextareaRef = useRef(null);

  const [reloadTick, setReloadTick] = useState(0);
  const loadPosts = useCallback(() => {
    setReloadTick((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!supabase) return undefined;
    let active = true;

    (async () => {
      try {
        const { data, error: rpcError } = await supabase.rpc('list_active_lobby_posts');
        if (!active) return;
        if (rpcError) {
          setError(rpcError.message || t.portal.common.networkError);
          setLoading(false);
          return;
        }
        setError('');
        setPosts(Array.isArray(data) ? data : []);
      } catch {
        if (active) setError(t.portal.common.networkError);
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [reloadTick, t.portal.common.networkError]);

  const myActivePost = useMemo(
    () => (user ? posts.find((p) => p.author_id === user.id) : null),
    [posts, user],
  );

  const allSkills = useMemo(() => {
    const set = new Set();
    for (const p of posts) {
      if (Array.isArray(p.skills)) {
        for (const s of p.skills) {
          const clean = s.trim();
          if (clean) set.add(clean);
        }
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [posts]);

  const filteredPosts = useMemo(
    () =>
      posts.filter((p) => {
        if (typeFilter !== 'all' && p.type !== typeFilter) return false;
        if (caseFilter !== 'all' && p.case_id !== caseFilter) return false;
        if (skillFilter !== 'all') {
          const skills = Array.isArray(p.skills) ? p.skills : [];
          if (!skills.some((s) => s.toLowerCase() === skillFilter.toLowerCase())) return false;
        }
        return true;
      }),
    [posts, typeFilter, caseFilter, skillFilter],
  );

  const hasActiveFilters =
    typeFilter !== 'all' || caseFilter !== 'all' || skillFilter !== 'all';

  const resetFilters = () => {
    setTypeFilter('all');
    setCaseFilter('all');
    setSkillFilter('all');
  };

  const openPublishForm = () => {
    setShowForm(true);
    window.setTimeout(() => {
      formTextareaRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      formTextareaRef.current?.focus({ preventScroll: true });
    }, 50);
  };

  const handlePublish = async (event) => {
    event.preventDefault();
    if (!supabase || !user || submitting) return;

    setFormError('');
    const trimmedText = postText.trim();
    if (!trimmedText || trimmedText.length > 300) {
      setFormError(t.portal.lobby.errors.textRequired);
      return;
    }
    if (myActivePost) {
      setFormError(t.portal.lobby.errors.oneActiveLimit);
      return;
    }

    const skills = skillsInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 8);

    setSubmitting(true);
    try {
      const { error: insertError } = await supabase.from('lobby_posts').insert({
        author_id: user.id,
        type: postType,
        case_id: postCase,
        skills,
        text: trimmedText,
        is_active: true,
      });

      if (insertError) {
        if (insertError.code === '23505') {
          setFormError(t.portal.lobby.errors.oneActiveLimit);
        } else {
          setFormError(insertError.message);
        }
        return;
      }

      setPostText('');
      setSkillsInput('');
      setShowForm(false);
      await loadPosts();
    } catch {
      setFormError(t.portal.common.networkError);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (postId) => {
    if (!supabase || !user || deletingId) return;
    setDeletingId(postId);
    setError('');
    try {
      const { error: delError } = await supabase
        .from('lobby_posts')
        .delete()
        .eq('id', postId)
        .eq('author_id', user.id);

      if (delError) {
        setError(delError.message);
        return;
      }
      await loadPosts();
    } catch {
      setError(t.portal.common.networkError);
    } finally {
      setDeletingId(null);
    }
  };

  const handleShowContact = async (postId) => {
    if (!supabase || !user || contactLoadingId) return;
    setContactLoadingId(postId);
    setError('');
    try {
      const { data, error: rpcError } = await supabase.rpc('get_lobby_post_contact', {
        p_post_id: postId,
      });
      if (rpcError) {
        setError(rpcError.message);
        return;
      }
      const contact = Array.isArray(data) ? data[0] : data;
      if (contact) {
        setRevealedContacts((prev) => ({ ...prev, [postId]: contact }));
      }
    } catch {
      setError(t.portal.common.networkError);
    } finally {
      setContactLoadingId(null);
    }
  };

  return (
    <section className="qt-page qt-portal-shell">
      <div className="qt-container">
        <div className="qt-portal-head">
          <div>
            <div className="qt-card-tag">{t.portal.lobby.kicker}</div>
            <h1 className="qt-portal-h1">{t.portal.lobby.title}</h1>
            <p className="qt-portal-sub">{t.portal.lobby.subtitle}</p>
          </div>

          <div className="qt-portal-head-actions">
            {user ? (
              <button
                type="button"
                className={showForm ? 'qt-btn-secondary' : 'qt-regbtn qt-regbtn-sm'}
                onClick={() => (showForm ? setShowForm(false) : openPublishForm())}
                disabled={Boolean(myActivePost) && !showForm}
              >
                <Plus size={16} aria-hidden="true" />
                {showForm ? t.portal.lobby.closeFormBtn : t.portal.lobby.publishBtn}
              </button>
            ) : (
              <Link to="/login" className="qt-regbtn qt-regbtn-sm">
                {t.portal.common.goLogin}
              </Link>
            )}
          </div>
        </div>

        {!isConfigured && (
          <div className="qt-alert qt-alert-warn" role="alert">
            <AlertCircle size={18} aria-hidden="true" />
            <span>{t.portal.common.supabaseMissing}</span>
          </div>
        )}

        {user && myActivePost && (
          <div className="qt-alert qt-alert-info">
            <span>{t.portal.lobby.alreadyActiveNote}</span>
          </div>
        )}

        {showForm && user && !myActivePost && (
          <form onSubmit={handlePublish} className="qt-portal-card qt-lobby-form" noValidate>
            <h2 className="qt-portal-h2">{t.portal.lobby.formTitle}</h2>

            {formError && (
              <div className="qt-alert qt-alert-error" role="alert" style={{ marginTop: 14 }}>
                <AlertCircle size={18} aria-hidden="true" />
                <span>{formError}</span>
              </div>
            )}

            <div className="qt-form-grid-2" style={{ marginTop: 14 }}>
              <label className="qt-field">
                <span>{t.portal.lobby.formType}</span>
                <select
                  value={postType}
                  onChange={(e) => setPostType(e.target.value)}
                  disabled={submitting}
                >
                  <option value="need_team">{t.portal.lobby.typeNeedTeam}</option>
                  <option value="need_member">{t.portal.lobby.typeNeedMember}</option>
                </select>
              </label>

              <label className="qt-field">
                <span>{t.portal.lobby.formCase}</span>
                <select
                  value={postCase}
                  onChange={(e) => setPostCase(e.target.value)}
                  disabled={submitting}
                >
                  <option value="olzha">{t.portal.common.cases.olzha}</option>
                  <option value="alur">{t.portal.common.cases.alur}</option>
                </select>
              </label>
            </div>

            <label className="qt-field" style={{ marginTop: 14 }}>
              <span>{t.portal.lobby.formSkills}</span>
              <input
                type="text"
                value={skillsInput}
                onChange={(e) => setSkillsInput(e.target.value)}
                placeholder={t.portal.lobby.formSkillsPlaceholder}
                disabled={submitting}
              />
            </label>

            <label className="qt-field" style={{ marginTop: 14 }}>
              <div className="qt-field-head">
                <span>{t.portal.lobby.formText} *</span>
                <span className="qt-counter">{postText.length}/300</span>
              </div>
              <textarea
                ref={formTextareaRef}
                rows={3}
                maxLength={300}
                required
                value={postText}
                onChange={(e) => setPostText(e.target.value)}
                placeholder={t.portal.lobby.formTextPlaceholder}
                disabled={submitting}
              />
            </label>

            <div className="qt-form-actions" style={{ marginTop: 16 }}>
              <button type="submit" className="qt-regbtn qt-regbtn-sm" disabled={submitting}>
                {submitting ? t.portal.common.saving : t.portal.lobby.formSubmit}
              </button>
              <button
                type="button"
                className="qt-btn-secondary"
                onClick={() => setShowForm(false)}
                disabled={submitting}
              >
                {t.portal.common.cancel}
              </button>
            </div>
          </form>
        )}

        {/* Clear Filters */}
        <div className="qt-portal-filter-wrap">
          <div className="qt-portal-filter-top">
            <div className="qt-portal-filter-group">
              <span className="qt-portal-filter-label">{t.portal.lobby.formType}</span>
              <div className="qt-filter-pills" role="group" aria-label={t.portal.lobby.formType}>
                {[
                  { id: 'all', label: t.portal.lobby.filterTypeAll },
                  { id: 'need_team', label: t.portal.lobby.typeNeedTeam },
                  { id: 'need_member', label: t.portal.lobby.typeNeedMember },
                ].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={typeFilter === item.id}
                    className={`qt-pill ${typeFilter === item.id ? 'is-active' : ''}`}
                    onClick={() => setTypeFilter(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="qt-filter-selects">
              <label className="qt-portal-filter-group">
                <span className="qt-portal-filter-label">{at.lobby.filterCaseLabel}</span>
                <select
                  aria-label={t.portal.lobby.formCase}
                  value={caseFilter}
                  onChange={(e) => setCaseFilter(e.target.value)}
                >
                  <option value="all">{t.portal.common.allCases}</option>
                  <option value="olzha">{t.portal.common.cases.olzha}</option>
                  <option value="alur">{t.portal.common.cases.alur}</option>
                </select>
              </label>

              <label className="qt-portal-filter-group">
                <span className="qt-portal-filter-label">{at.lobby.filterSkillLabel}</span>
                <select
                  aria-label={t.portal.lobby.formSkills}
                  value={skillFilter}
                  onChange={(e) => setSkillFilter(e.target.value)}
                >
                  <option value="all">{t.portal.common.allSkills}</option>
                  {allSkills.map((sk) => (
                    <option key={sk} value={sk}>
                      {sk}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          {!loading && posts.length > 0 && (
            <div className="qt-portal-filter-meta">
              <span>
                {at.lobby.resultsCount
                  .replace('{shown}', String(filteredPosts.length))
                  .replace('{total}', String(posts.length))}
              </span>
              {hasActiveFilters && (
                <button
                  type="button"
                  className="qt-btn-ghost-sm"
                  onClick={resetFilters}
                >
                  <RotateCcw size={14} aria-hidden="true" />
                  {at.lobby.resetFilters}
                </button>
              )}
            </div>
          )}
        </div>

        {error && (
          <div className="qt-alert qt-alert-error" role="alert">
            <AlertCircle size={18} aria-hidden="true" />
            <div className="qt-alert-row">
              <span>{error}</span>
              <button type="button" className="qt-btn-ghost-sm" onClick={loadPosts}>
                <RefreshCw size={14} aria-hidden="true" />
                {t.portal.common.retry}
              </button>
            </div>
          </div>
        )}

        {loading ? (
          <div className="qt-empty-state">
            <p>{t.portal.common.loading}</p>
          </div>
        ) : filteredPosts.length === 0 ? (
          <div className="qt-empty-state">
            <BrickBuddy pose="laptop" size={108} className="qt-empty-buddy" />
            {hasActiveFilters && posts.length > 0 ? (
              <>
                <p>{at.lobby.emptyFiltered}</p>
                <button type="button" className="qt-regbtn qt-regbtn-sm" onClick={resetFilters}>
                  <RotateCcw size={15} aria-hidden="true" />
                  {at.lobby.resetFilters}
                </button>
              </>
            ) : (
              <>
                <p>{t.portal.lobby.empty}</p>
                {user ? (
                  myActivePost ? (
                    <Link to="/cabinet" className="qt-regbtn qt-regbtn-sm">
                      {at.lobby.emptyCtaCabinet}
                    </Link>
                  ) : (
                    <button
                      type="button"
                      className="qt-regbtn qt-regbtn-sm"
                      onClick={openPublishForm}
                    >
                      <Plus size={16} aria-hidden="true" />
                      {at.lobby.emptyCtaPublish}
                    </button>
                  )
                ) : (
                  <Link to="/login" className="qt-regbtn qt-regbtn-sm">
                    {at.lobby.emptyCtaLogin}
                  </Link>
                )}
              </>
            )}
          </div>
        ) : (
          <div className="qt-lobby-grid">
            {filteredPosts.map((post) => {
              const isMine = user && post.author_id === user.id;
              const contact = revealedContacts[post.id];
              return (
                <article key={post.id} className="qt-elevated-card qt-lobby-card">
                  <div className="qt-lobby-card-top">
                    <span className="qt-tag">
                      {post.type === 'need_team'
                        ? t.portal.lobby.typeNeedTeam
                        : t.portal.lobby.typeNeedMember}
                    </span>
                    <span className="qt-lobby-case">
                      {t.portal.common.cases[post.case_id] || post.case_id}
                    </span>
                  </div>

                  <div className="qt-lobby-author">
                    <strong>{post.author_name}</strong>
                    {isMine && <span className="qt-mine-badge">{t.portal.lobby.yourPost}</span>}
                  </div>

                  <p className="qt-lobby-text">{post.text}</p>

                  {Array.isArray(post.skills) && post.skills.length > 0 && (
                    <div className="qt-tags">
                      {post.skills.map((skill) => (
                        <span key={skill} className="qt-tag">
                          {skill}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="qt-lobby-footer">
                    {contact ? (
                      <div className="qt-revealed-contact">
                        <Phone size={15} aria-hidden="true" />
                        <span>
                          <strong>{contact.phone}</strong>
                          {contact.school_or_university ? ` · ${contact.school_or_university}` : ''}
                        </span>
                      </div>
                    ) : user ? (
                      <button
                        type="button"
                        className="qt-btn-secondary qt-btn-sm"
                        onClick={() => handleShowContact(post.id)}
                        disabled={contactLoadingId === post.id}
                      >
                        <Phone size={14} aria-hidden="true" />
                        {contactLoadingId === post.id
                          ? t.portal.lobby.contactLoading
                          : t.portal.lobby.showContact}
                      </button>
                    ) : (
                      <Link to="/login" className="qt-portal-inline-cta qt-btn-secondary qt-btn-sm">
                        {t.portal.lobby.loginToSeeContact}
                      </Link>
                    )}

                    {isMine && (
                      <button
                        type="button"
                        className="qt-btn-danger-sm"
                        onClick={() => handleDelete(post.id)}
                        disabled={deletingId === post.id}
                        aria-label={t.portal.common.delete}
                      >
                        <Trash2 size={14} aria-hidden="true" />
                        {t.portal.common.delete}
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
