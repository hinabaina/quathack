import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowRight } from 'lucide-react';
import { passwordError } from '../../shared/registration.js';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { usePortalLanguage } from '../hooks/usePortalLanguage';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { authText } from '../i18n/auth';
import { communityText } from '../i18n/community';
import { passwordChangeErrorKey } from './communityHooks';
import '../styles/portal.css';

// A failed or reused recovery link arrives as "#error=access_denied&error_code=otp_expired&…";
// supabase-js leaves such a fragment in the address bar.
function hasLinkError() {
  try {
    return /(?:^#|&)error(?:_code)?=/.test(window.location.hash);
  } catch {
    return false;
  }
}

// "New password" form opened from the password recovery email. The link signs the user in
// (supabase-js reads it from the URL); the new password follows the sign-up rules.
export default function ResetPasswordPage() {
  const { language, t } = usePortalLanguage();
  useDocumentTitle('resetPassword');
  const rt = (authText[language] || authText.ru).reset;
  const pwt = (communityText[language] || communityText.ru).profile.password;
  const { isConfigured, user, loading, clearPasswordRecovery } = useAuth();
  const navigate = useNavigate();

  const [linkError] = useState(hasLinkError);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState({});
  const [notice, setNotice] = useState('');
  const [expired, setExpired] = useState(false);
  const [saving, setSaving] = useState(false);

  // Leaving the page ends the forced redirect here, so a user who opened the link can browse the site.
  useEffect(() => clearPasswordRecovery, [clearPasswordRecovery]);

  const change = (setter, name) => (event) => {
    setter(event.target.value);
    setNotice('');
    if (errors[name]) setErrors((prev) => ({ ...prev, [name]: undefined }));
  };

  const submit = async (event) => {
    event.preventDefault();
    if (saving || !supabase) return;
    const code = passwordError(password);
    const next = {
      password: code ? pwt.errors[code] : undefined,
      confirm: !code && confirm !== password ? pwt.errors.mismatch : undefined,
    };
    setErrors(next);
    if (next.password || next.confirm) {
      document.getElementById(next.password ? 'reset-new-password' : 'reset-confirm-password')?.focus();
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
        document.getElementById('reset-new-password')?.focus();
      } else if (key === 'session') {
        setExpired(true);
      } else {
        setNotice(pwt.errors[key]);
      }
      return;
    }
    clearPasswordRecovery();
    navigate('/cabinet', { replace: true });
  };

  const fieldError = (name) =>
    errors[name] ? (
      <span id={`reset-${name}-error`} className="qt-portal-field-error">
        <AlertCircle size={15} aria-hidden="true" />
        <span>{errors[name]}</span>
      </span>
    ) : null;

  let body;
  if (!isConfigured) {
    body = (
      <div className="qt-alert qt-alert-warn" role="alert">
        <AlertCircle size={18} aria-hidden="true" />
        <span>{t.portal.common.supabaseMissing}</span>
      </div>
    );
  } else if (loading) {
    body = <p className="qt-portal-sub">{t.portal.common.loading}</p>;
  } else if (linkError || expired || !user) {
    body = (
      <>
        <div className="qt-alert qt-alert-warn" role="alert">
          <AlertCircle size={18} aria-hidden="true" />
          <div>
            <strong>{rt.expiredTitle}</strong>
            <div>{rt.expiredDesc}</div>
          </div>
        </div>
        <div className="qt-form-links">
          <Link to="/login?reset=1" className="qt-regbtn qt-regbtn-sm">
            {rt.requestNew}
            <ArrowRight size={16} aria-hidden="true" />
          </Link>
          <Link to="/login" className="qt-inline-link">
            {rt.backToLogin}
          </Link>
        </div>
      </>
    );
  } else {
    body = (
      <form onSubmit={submit} className="qt-form" noValidate>
        <p className="qt-portal-sub">{rt.desc.replace('{email}', user.email || '')}</p>
        {/* Lets password managers attach the new password to the right account. */}
        <input type="email" autoComplete="username" value={user.email || ''} readOnly hidden />
        <div className="qt-field">
          <label htmlFor="reset-new-password">{pwt.newPassword}</label>
          <input
            id="reset-new-password"
            type="password"
            autoComplete="new-password"
            value={password}
            maxLength={200}
            aria-invalid={Boolean(errors.password)}
            aria-describedby={['reset-password-hint', errors.password ? 'reset-password-error' : null].filter(Boolean).join(' ')}
            onChange={change(setPassword, 'password')}
            disabled={saving}
          />
          <span id="reset-password-hint" className="qt-field-hint">
            {pwt.hint}
          </span>
          {fieldError('password')}
        </div>
        <div className="qt-field">
          <label htmlFor="reset-confirm-password">{pwt.confirmPassword}</label>
          <input
            id="reset-confirm-password"
            type="password"
            autoComplete="new-password"
            value={confirm}
            maxLength={200}
            aria-invalid={Boolean(errors.confirm)}
            aria-describedby={errors.confirm ? 'reset-confirm-error' : undefined}
            onChange={change(setConfirm, 'confirm')}
            disabled={saving}
          />
          {fieldError('confirm')}
        </div>
        {notice && (
          <div className="qt-alert qt-alert-error" role="alert">
            <AlertCircle size={18} aria-hidden="true" />
            <span>{notice}</span>
          </div>
        )}
        <button type="submit" className="qt-regbtn qt-btn-full" disabled={saving}>
          {saving ? rt.saving : rt.submit}
          <ArrowRight size={18} aria-hidden="true" />
        </button>
      </form>
    );
  }

  return (
    <section className="qt-page qt-portal-shell qt-portal-auth-page">
      <div className="qt-page-narrow">
        <div className="qt-portal-card">
          <div className="qt-card-tag">{rt.kicker}</div>
          <h1 className="qt-portal-h1" style={{ marginBottom: 16 }}>
            {rt.title}
          </h1>
          {body}
        </div>
      </div>
    </section>
  );
}
