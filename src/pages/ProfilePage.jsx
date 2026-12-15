import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, CheckCircle2, ExternalLink, KeyRound, Plus, X } from 'lucide-react';
import { getPerson, updateMyProfile } from '../lib/community.js';
import { passwordError } from '../../shared/registration.js';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import {
  HANDLE_PATTERNS,
  PROFILE_LIMITS,
  communityText,
  educationText,
  errorText,
  fill,
  normalizeHandle,
} from '../i18n/community';
import { asRow } from './communityHooks';
import { Avatar, PortalError, PortalLoading } from './communityShared';
import '../styles/portal.css';

const HANDLES = ['telegram', 'github', 'instagram'];
const PUBLIC_COLUMNS = 'city, bio, skills, telegram, github, instagram, looking_for_team, is_public';

function toForm(row) {
  return {
    city: row?.city || '',
    bio: row?.bio || '',
    skills: Array.isArray(row?.skills) ? row.skills : [],
    telegram: row?.telegram || '',
    github: row?.github || '',
    instagram: row?.instagram || '',
    looking_for_team: Boolean(row?.looking_for_team),
    is_public: row?.is_public !== false,
  };
}

function validate(form, pe) {
  const errors = {};
  if (form.city.trim().length > PROFILE_LIMITS.city) errors.city = pe.city;
  if (form.bio.trim().length > PROFILE_LIMITS.bio) errors.bio = pe.bio;
  if (form.skills.length > PROFILE_LIMITS.skills) errors.skills = pe.skillsMany;
  else if (form.skills.some((s) => s.length > PROFILE_LIMITS.skill)) errors.skills = pe.skillLong;
  for (const kind of HANDLES) {
    const handle = normalizeHandle(kind, form[kind]);
    if (handle && !HANDLE_PATTERNS[kind].test(handle)) errors[kind] = pe[kind];
  }
  return errors;
}

// Maps a Supabase Auth error from updateUser to a key of profile.password.errors.
function passwordChangeErrorKey(error) {
  const code = String(error?.code || '');
  const message = String(error?.message || '').toLowerCase();
  if (code === 'same_password' || message.includes('different from the old password')) return 'same';
  if (code === 'weak_password' || message.includes('password should')) return 'weak_password';
  if (code === 'reauthentication_needed' || code === 'session_not_found' || message.includes('session missing')) {
    return 'session';
  }
  if (error?.name === 'AuthRetryableFetchError' || /failed to fetch|network|load failed/.test(message)) return 'network';
  return 'unknown';
}

// New password + repeat, same rules as at sign-up; the change applies to the signed-in account.
function PasswordSection({ pwt, email }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState({ text: '', tone: 'ok' });

  const change = (setter, name) => (event) => {
    setter(event.target.value);
    setNotice({ text: '', tone: 'ok' });
    if (errors[name]) setErrors((prev) => ({ ...prev, [name]: undefined }));
  };

  const submit = async (event) => {
    event.preventDefault();
    if (saving) return;
    const code = passwordError(password);
    const next = {
      password: code ? pwt.errors[code] : undefined,
      confirm: !code && confirm !== password ? pwt.errors.mismatch : undefined,
    };
    setErrors(next);
    if (next.password || next.confirm) {
      document.getElementById(next.password ? 'profile-new-password' : 'profile-confirm-password')?.focus();
      return;
    }
    setSaving(true);
    let error = null;
    try {
      ({ error } = await supabase.auth.updateUser({ password }));
    } catch (err) {
      error = err;
    }
    setSaving(false);
    if (error) {
      const key = passwordChangeErrorKey(error);
      if (key === 'same' || key === 'weak_password') {
        setErrors({ password: pwt.errors[key] });
        document.getElementById('profile-new-password')?.focus();
      } else {
        setNotice({ text: pwt.errors[key], tone: 'error' });
      }
      return;
    }
    setPassword('');
    setConfirm('');
    setNotice({ text: pwt.saved, tone: 'ok' });
  };

  const fieldError = (name) =>
    errors[name] ? (
      <span id={`profile-${name}-pw-error`} className="qt-portal-field-error">
        <AlertCircle size={15} aria-hidden="true" />
        <span>{errors[name]}</span>
      </span>
    ) : null;

  return (
    <form className="qt-elevated-card qt-profile-password" onSubmit={submit} noValidate aria-labelledby="profile-password-title">
      <h2 id="profile-password-title" className="qt-portal-h2">
        <KeyRound size={19} aria-hidden="true" />
        {pwt.title}
      </h2>
      <p className="qt-small-muted">{pwt.desc}</p>
      {/* Lets password managers attach the new password to the right account. */}
      <input type="email" autoComplete="username" value={email || ''} readOnly hidden />
      <div className="qt-field">
        <label htmlFor="profile-new-password">{pwt.newPassword}</label>
        <input
          id="profile-new-password"
          type="password"
          autoComplete="new-password"
          value={password}
          maxLength={200}
          aria-invalid={Boolean(errors.password)}
          aria-describedby={['profile-password-hint', errors.password ? 'profile-password-pw-error' : null].filter(Boolean).join(' ')}
          onChange={change(setPassword, 'password')}
        />
        <span id="profile-password-hint" className="qt-field-hint">
          {pwt.hint}
        </span>
        {fieldError('password')}
      </div>
      <div className="qt-field">
        <label htmlFor="profile-confirm-password">{pwt.confirmPassword}</label>
        <input
          id="profile-confirm-password"
          type="password"
          autoComplete="new-password"
          value={confirm}
          maxLength={200}
          aria-invalid={Boolean(errors.confirm)}
          aria-describedby={errors.confirm ? 'profile-confirm-pw-error' : undefined}
          onChange={change(setConfirm, 'confirm')}
        />
        {fieldError('confirm')}
      </div>
      <div
        className={`qt-live-status ${notice.text ? `is-${notice.tone}` : ''}`}
        role={notice.tone === 'error' ? 'alert' : 'status'}
        aria-live="polite"
      >
        {notice.text && (notice.tone === 'error' ? <AlertCircle size={16} aria-hidden="true" /> : <CheckCircle2 size={16} aria-hidden="true" />)}
        {notice.text}
      </div>
      <div className="qt-form-actions">
        <button type="submit" className="qt-btn-primary" disabled={saving}>
          {saving ? pwt.saving : pwt.submit}
        </button>
      </div>
    </form>
  );
}

export default function ProfilePage() {
  const { language } = useLanguage();
  useDocumentTitle('profile');
  const ct = communityText[language] || communityText.ru;
  const pt = ct.profile;
  const { isConfigured, user, profile, loading: authLoading, refreshProfile } = useAuth();

  const [loaded, setLoaded] = useState({ key: null, person: null, error: null });
  const [form, setForm] = useState(null);
  const [skillDraft, setSkillDraft] = useState('');
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState({ text: '', tone: 'ok' });
  const [tick, setTick] = useState(0);
  const skillInputRef = useRef(null);
  const loadKey = user ? `${user.id}#${tick}` : null;

  useEffect(() => {
    if (!user) return undefined;
    let active = true;
    const thisKey = `${user.id}#${tick}`;
    (async () => {
      const { data, error } = await getPerson(user.id).catch(() => ({ data: null, error: { code: 'network' } }));
      let person = error ? null : asRow(data);
      // is_public is not part of the public row; read it from the user's own profile row.
      if (person && person.is_public === undefined && supabase) {
        const { data: own } = await supabase.from('profiles').select(PUBLIC_COLUMNS).eq('id', user.id).maybeSingle();
        if (own) person = { ...person, is_public: own.is_public };
      }
      if (!active) return;
      setLoaded({ key: thisKey, person, error: error || (person ? null : { code: 'not_found' }) });
      if (person) setForm(toForm(person));
    })();
    return () => {
      active = false;
    };
  }, [user, tick]);

  const loading = authLoading || (Boolean(user) && loaded.key !== loadKey && !form);

  const setField = (name, value) => {
    setForm((prev) => ({ ...prev, [name]: value }));
    setNotice({ text: '', tone: 'ok' });
    if (errors[name]) setErrors((prev) => ({ ...prev, [name]: undefined }));
  };

  const addSkill = () => {
    const skill = skillDraft.trim().replace(/\s+/g, ' ');
    if (!skill) return;
    if (skill.length > PROFILE_LIMITS.skill) {
      setErrors((prev) => ({ ...prev, skills: pt.errors.skillLong }));
      return;
    }
    if (form.skills.length >= PROFILE_LIMITS.skills) {
      setErrors((prev) => ({ ...prev, skills: pt.errors.skillsMany }));
      return;
    }
    if (form.skills.some((s) => s.toLowerCase() === skill.toLowerCase())) {
      setErrors((prev) => ({ ...prev, skills: pt.errors.skillDuplicate }));
      return;
    }
    setField('skills', [...form.skills, skill]);
    setErrors((prev) => ({ ...prev, skills: undefined }));
    setSkillDraft('');
  };

  const removeSkill = (skill) => {
    setField(
      'skills',
      form.skills.filter((s) => s !== skill),
    );
    skillInputRef.current?.focus();
  };

  const onSkillKeyDown = (event) => {
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      addSkill();
    } else if (event.key === 'Backspace' && !skillDraft && form.skills.length) {
      setField('skills', form.skills.slice(0, -1));
    }
  };

  const submit = async (event) => {
    event.preventDefault();
    if (saving || !form) return;
    const nextErrors = validate(form, pt.errors);
    setErrors(nextErrors);
    if (Object.values(nextErrors).some(Boolean)) {
      setNotice({ text: pt.fixErrors, tone: 'error' });
      const first = ['city', 'bio', 'skills', ...HANDLES].find((k) => nextErrors[k]);
      document.getElementById(`profile-${first}`)?.focus();
      return;
    }
    const fields = {
      city: form.city.trim() || null,
      bio: form.bio.trim() || null,
      skills: form.skills,
      telegram: normalizeHandle('telegram', form.telegram) || null,
      github: normalizeHandle('github', form.github) || null,
      instagram: normalizeHandle('instagram', form.instagram) || null,
      looking_for_team: form.looking_for_team,
      is_public: form.is_public,
    };
    setSaving(true);
    const { error } = await updateMyProfile(fields).catch(() => ({ error: { code: 'network' } }));
    setSaving(false);
    if (error) {
      setNotice({ text: errorText(ct, error), tone: 'error' });
      return;
    }
    setForm((prev) => ({
      ...prev,
      city: fields.city || '',
      bio: fields.bio || '',
      telegram: fields.telegram || '',
      github: fields.github || '',
      instagram: fields.instagram || '',
    }));
    setNotice({ text: pt.saved, tone: 'ok' });
    refreshProfile?.();
  };

  let body;
  if (loading) {
    body = <PortalLoading text={ct.common.loading} />;
  } else if (!isConfigured || !user) {
    body = (
      <div className="qt-portal-card">
        <h2 className="qt-portal-h2">{ct.errors.not_authenticated}</h2>
        <div className="qt-form-actions">
          <Link to="/login" className="qt-regbtn qt-regbtn-sm">
            {ct.gate.login}
          </Link>
          <Link to="/#register" className="qt-btn-secondary">
            {ct.gate.register}
          </Link>
        </div>
      </div>
    );
  } else if (!form) {
    body = (
      <PortalError
        text={errorText(ct, loaded.error || { code: 'unknown' })}
        retryLabel={ct.common.retry}
        onRetry={() => setTick((n) => n + 1)}
      />
    );
  } else {
    const person = loaded.person || {};
    const name = person.full_name || profile?.full_name || '';
    const study = [educationText(ct, person), person.school_or_university].filter(Boolean).join(' · ');
    const fieldError = (name) =>
      errors[name] ? (
        <span id={`profile-${name}-error`} className="qt-portal-field-error">
          <AlertCircle size={15} aria-hidden="true" />
          <span>{errors[name]}</span>
        </span>
      ) : null;
    const describedBy = (name, hint) =>
      [hint ? `profile-${name}-hint` : null, errors[name] ? `profile-${name}-error` : null].filter(Boolean).join(' ') ||
      undefined;

    body = (
      <form className="qt-profile-layout" onSubmit={submit} noValidate>
        <div className="qt-stack">
          <section className="qt-elevated-card">
            <div className="qt-profile-hero">
              <Avatar name={name} size="lg" />
              <div className="qt-person-id">
                <h2 className="qt-portal-h2">{name}</h2>
                <p className="qt-small-muted">
                  {[study, person.preferred_role ? ct.common.roles[person.preferred_role] : ''].filter(Boolean).join(' · ')}
                </p>
                <p className="qt-small-muted">{pt.readOnly}</p>
              </div>
            </div>

            <div className="qt-field">
              <span className="qt-field-head">
                <label htmlFor="profile-city">{pt.city}</label>
                <span className="qt-counter">{PROFILE_LIMITS.city - form.city.length}</span>
              </span>
              <input
                id="profile-city"
                type="text"
                value={form.city}
                maxLength={PROFILE_LIMITS.city}
                placeholder={pt.cityPlaceholder}
                autoComplete="address-level2"
                aria-invalid={Boolean(errors.city)}
                aria-describedby={describedBy('city')}
                onChange={(e) => setField('city', e.target.value)}
              />
              {fieldError('city')}
            </div>

            <div className="qt-field">
              <span className="qt-field-head">
                <label htmlFor="profile-bio">{pt.bio}</label>
                <span className="qt-counter">{PROFILE_LIMITS.bio - form.bio.length}</span>
              </span>
              <textarea
                id="profile-bio"
                rows={5}
                value={form.bio}
                maxLength={PROFILE_LIMITS.bio}
                placeholder={pt.bioPlaceholder}
                aria-invalid={Boolean(errors.bio)}
                aria-describedby={describedBy('bio')}
                onChange={(e) => setField('bio', e.target.value)}
              />
              {fieldError('bio')}
            </div>

            <div className="qt-field">
              <span className="qt-field-head">
                <label htmlFor="profile-skills">{pt.skills}</label>
                <span className="qt-counter">
                  {form.skills.length}/{PROFILE_LIMITS.skills}
                </span>
              </span>
              {form.skills.length > 0 && (
                <ul className="qt-chip-list qt-chip-list-edit">
                  {form.skills.map((skill) => (
                    <li key={skill} className="qt-chip">
                      {skill}
                      <button
                        type="button"
                        className="qt-chip-remove"
                        aria-label={fill(pt.skillRemove, { skill })}
                        onClick={() => removeSkill(skill)}
                      >
                        <X size={13} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="qt-skill-add">
                <input
                  id="profile-skills"
                  ref={skillInputRef}
                  type="text"
                  value={skillDraft}
                  maxLength={PROFILE_LIMITS.skill + 10}
                  placeholder={pt.skillPlaceholder}
                  aria-invalid={Boolean(errors.skills)}
                  aria-describedby={describedBy('skills', true)}
                  disabled={form.skills.length >= PROFILE_LIMITS.skills}
                  onChange={(e) => setSkillDraft(e.target.value)}
                  onKeyDown={onSkillKeyDown}
                />
                <button
                  type="button"
                  className="qt-btn-secondary qt-btn-sm"
                  onClick={addSkill}
                  disabled={!skillDraft.trim() || form.skills.length >= PROFILE_LIMITS.skills}
                >
                  <Plus size={15} aria-hidden="true" />
                  {pt.skillAdd}
                </button>
              </div>
              <span id="profile-skills-hint" className="qt-field-hint">
                {pt.skillsHint}
              </span>
              {fieldError('skills')}
            </div>
          </section>
        </div>

        <div className="qt-stack">
          <section className="qt-elevated-card" aria-labelledby="profile-links-title">
            <h2 id="profile-links-title" className="qt-portal-h2">
              {ct.person.links}
            </h2>
            {HANDLES.map((kind) => (
              <div key={kind} className="qt-field">
                <label htmlFor={`profile-${kind}`}>
                  {pt[kind]} <span className="qt-field-optional">({ct.common.optional})</span>
                </label>
                <span className="qt-input-prefix">
                  <span aria-hidden="true">@</span>
                  <input
                    id={`profile-${kind}`}
                    type="text"
                    inputMode="text"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={form[kind]}
                    maxLength={80}
                    aria-invalid={Boolean(errors[kind])}
                    aria-describedby={describedBy(kind, true)}
                    onChange={(e) => setField(kind, e.target.value)}
                  />
                </span>
                <span id={`profile-${kind}-hint`} className="qt-field-hint">
                  {pt[`${kind}Hint`]}
                </span>
                {fieldError(kind)}
              </div>
            ))}
          </section>

          <section className="qt-elevated-card">
            <label className="qt-checkbox">
              <input
                type="checkbox"
                checked={form.looking_for_team}
                onChange={(e) => setField('looking_for_team', e.target.checked)}
              />
              <span>
                <strong>{pt.looking}</strong>
                <span className="qt-field-hint">
                  {pt.lookingHint}
                </span>
              </span>
            </label>
            <label className="qt-checkbox">
              <input
                type="checkbox"
                checked={form.is_public}
                onChange={(e) => setField('is_public', e.target.checked)}
              />
              <span>
                <strong>{pt.isPublic}</strong>
                <span className="qt-field-hint">
                  {pt.isPublicHint}
                </span>
              </span>
            </label>
          </section>

          <div className="qt-profile-actions">
            <div
              className={`qt-live-status ${notice.text ? `is-${notice.tone}` : ''}`}
              role={notice.tone === 'error' ? 'alert' : 'status'}
              aria-live="polite"
            >
              {notice.text && (notice.tone === 'error' ? <AlertCircle size={16} aria-hidden="true" /> : <CheckCircle2 size={16} aria-hidden="true" />)}
              {notice.text}
            </div>
            <div className="qt-form-actions">
              <button type="submit" className="qt-regbtn qt-regbtn-sm" disabled={saving}>
                {saving ? ct.common.saving : pt.save}
              </button>
              <Link to={`/people/${user.id}`} className="qt-btn-secondary">
                <ExternalLink size={15} aria-hidden="true" />
                {pt.viewPublic}
              </Link>
            </div>
          </div>
        </div>
      </form>
    );
  }

  return (
    <section className="qt-page qt-portal-shell">
      <div className="qt-container">
        <div className="qt-portal-head">
          <div>
            <div className="qt-card-tag">{pt.kicker}</div>
            <h1 className="qt-portal-h1">{pt.title}</h1>
            <p className="qt-portal-sub">{pt.subtitle}</p>
          </div>
        </div>
        {body}
        {isConfigured && user && !loading && <PasswordSection key={user.id} pwt={pt.password} email={user.email} />}
      </div>
    </section>
  );
}
