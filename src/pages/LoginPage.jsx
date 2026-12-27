import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowRight, CheckCircle2, Eye, EyeOff, RefreshCw, Send } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { botUrl, telegramReset } from '../lib/telegram';
import { useAuth } from '../context/AuthContext';
import { usePortalLanguage } from '../hooks/usePortalLanguage';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { authText } from '../i18n/auth';
import '../styles/portal.css';

function isNetworkFailure(err) {
  const msg = (err?.message || '').toLowerCase();
  return (
    msg.includes('fetch') ||
    msg.includes('network') ||
    err?.name === 'AuthRetryableFetchError'
  );
}

function isRateLimited(err) {
  const msg = (err?.message || '').toLowerCase();
  const code = (err?.code || '').toLowerCase();
  return (
    err?.status === 429 ||
    msg.includes('rate limit') ||
    code.includes('rate_limit') ||
    msg.includes('too many requests')
  );
}

export default function LoginPage() {
  const { language, t } = usePortalLanguage();
  useDocumentTitle('login');
  const at = authText[language] || authText.ru;
  const { isConfigured, user } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const isResetParam = searchParams.get('reset') === '1';
  const [manualMode, setManualMode] = useState(null); // null | 'login' | 'reset'
  const mode = manualMode || (isResetParam ? 'reset' : 'login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [errorKind, setErrorKind] = useState(null); // null | 'network' | 'unconfirmed' | 'invalid_creds'
  const [resetSent, setResetSent] = useState(false);
  const [resetMethod, setResetMethod] = useState('email'); // 'email' | 'telegram'
  const [telegramLink, setTelegramLink] = useState('');

  const [resending, setResending] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resendMessage, setResendMessage] = useState('');

  const switchToMode = (nextMode) => {
    setError('');
    setErrorKind(null);
    setResendMessage('');
    setResetSent(false);
    setTelegramLink('');
    if (nextMode === 'login') {
      setManualMode(null);
      if (isResetParam) {
        setSearchParams({}, { replace: true });
      }
    } else {
      setManualMode('reset');
    }
  };

  useEffect(() => {
    if (resendCooldown <= 0) return undefined;
    const id = window.setTimeout(() => {
      setResendCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearTimeout(id);
  }, [resendCooldown]);

  const handleLogin = async (event) => {
    event?.preventDefault();
    if (!supabase || submitting) return;

    setError('');
    setErrorKind(null);
    setResendMessage('');

    if (!email.trim() || !password) {
      setError(t.portal.register.errors.requiredFields);
      return;
    }

    setSubmitting(true);
    try {
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (signInError) {
        const msg = (signInError.message || '').toLowerCase();
        const code = (signInError.code || '').toLowerCase();

        if (isNetworkFailure(signInError)) {
          setErrorKind('network');
          setError(t.portal.common.networkError);
        } else if (code === 'email_not_confirmed' || msg.includes('email not confirmed')) {
          setErrorKind('unconfirmed');
          setError(at.login.emailNotConfirmed);
        } else if (isRateLimited(signInError)) {
          setError(at.login.rateLimited);
        } else {
          setErrorKind('invalid_creds');
          setError(at.login.invalidCreds);
        }
        return;
      }

      navigate('/cabinet');
    } catch {
      setErrorKind('network');
      setError(t.portal.common.networkError);
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendConfirmation = async () => {
    if (!supabase || resending || resendCooldown > 0) return;

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setError(at.login.emailRequiredForResend);
      return;
    }

    setResending(true);
    setResendMessage('');
    try {
      const { error: resendError } = await supabase.auth.resend({
        type: 'signup',
        email: trimmedEmail,
        options: {
          emailRedirectTo: `${window.location.origin}/cabinet`,
        },
      });

      if (resendError) {
        if (isNetworkFailure(resendError)) {
          setErrorKind('network');
          setError(t.portal.common.networkError);
        } else if (isRateLimited(resendError)) {
          setError(at.login.rateLimited);
        } else {
          setError(at.login.resendError);
        }
        return;
      }

      setResendCooldown(60);
      setResendMessage(at.login.resendSuccess);
    } catch {
      setErrorKind('network');
      setError(t.portal.common.networkError);
    } finally {
      setResending(false);
    }
  };

  const handleReset = async (event) => {
    event?.preventDefault();
    if (!supabase || submitting) return;

    setError('');
    setErrorKind(null);
    setResetSent(false);
    setTelegramLink('');
    setResendMessage('');
    setResetMethod('email');

    if (!email.trim()) {
      setError(t.portal.register.errors.requiredFields);
      return;
    }

    setSubmitting(true);
    try {
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (resetError) {
        if (isNetworkFailure(resetError)) {
          setErrorKind('network');
          setError(t.portal.common.networkError);
        } else if (isRateLimited(resetError)) {
          setError(botUrl ? at.login.resetRateLimited : at.login.rateLimited);
        } else {
          setError(at.login.resetError);
        }
        return;
      }
      setResetSent(true);
    } catch {
      setErrorKind('network');
      setError(t.portal.common.networkError);
    } finally {
      setSubmitting(false);
    }
  };

  // The link is shown, not opened with window.open: after an await, mobile browsers block popups.
  const handleTelegramReset = async (event) => {
    event?.preventDefault();
    if (!supabase || !botUrl || submitting) return;

    setError('');
    setErrorKind(null);
    setResetSent(false);
    setTelegramLink('');
    setResendMessage('');
    setResetMethod('telegram');

    if (!email.trim()) {
      setError(t.portal.register.errors.requiredFields);
      return;
    }

    setSubmitting(true);
    try {
      const { data, error: rpcError } = await telegramReset(email.trim());
      if (rpcError) {
        const msg = (rpcError.message || '').toLowerCase();
        if (msg.includes('invalid_email')) {
          setError(at.login.invalidEmail);
        } else if (msg.includes('rate_limited')) {
          setError(at.login.telegramRateLimited);
        } else if (isNetworkFailure(rpcError)) {
          setErrorKind('network');
          setError(t.portal.common.networkError);
        } else {
          setError(at.login.resetError);
        }
        return;
      }
      if (typeof data !== 'string' || !/^[0-9a-f]{32}$/.test(data)) {
        setError(at.login.resetError);
        return;
      }
      setTelegramLink(botUrl + '?start=r' + data);
    } catch {
      setErrorKind('network');
      setError(t.portal.common.networkError);
    } finally {
      setSubmitting(false);
    }
  };

  const retry = () => {
    if (mode === 'login') handleLogin();
    else if (resetMethod === 'telegram') handleTelegramReset();
    else handleReset();
  };

  return (
    <section className="qt-page qt-portal-shell qt-portal-auth-page">
      <div className="qt-page-narrow">
        <div className="qt-portal-card">
          <div className="qt-card-tag">{t.portal.login.kicker}</div>
          <h1 className="qt-portal-h1">
            {mode === 'login' ? t.portal.login.title : t.portal.login.resetTitle}
          </h1>
          <p className="qt-portal-sub" style={{ marginBottom: 20 }}>
            {mode === 'login' ? t.portal.login.subtitle : t.portal.login.resetDesc}
          </p>

          {!isConfigured && (
            <div className="qt-alert qt-alert-warn" role="alert">
              <AlertCircle size={18} aria-hidden="true" />
              <span>{t.portal.common.supabaseMissing}</span>
            </div>
          )}

          {user && (
            <div className="qt-alert qt-alert-ok">
              <CheckCircle2 size={18} aria-hidden="true" />
              <div className="qt-alert-row">
                <span>{user.email}</span>
                <Link to="/cabinet" className="qt-inline-link">
                  {t.portal.flash.toCabinet} &rarr;
                </Link>
              </div>
            </div>
          )}

          {error && (
            <div className="qt-alert qt-alert-error" role="alert">
              <AlertCircle size={18} aria-hidden="true" />
              <div className="qt-alert-row">
                <span>{error}</span>
                {errorKind === 'network' && (
                  <button
                    type="button"
                    className="qt-btn-ghost-sm"
                    onClick={retry}
                  >
                    <RefreshCw size={14} aria-hidden="true" />
                    {t.portal.common.retry}
                  </button>
                )}
                {errorKind === 'unconfirmed' && (
                  <button
                    type="button"
                    className="qt-btn-ghost-sm"
                    onClick={handleResendConfirmation}
                    disabled={resending || resendCooldown > 0}
                  >
                    <RefreshCw size={14} aria-hidden="true" />
                    {resending
                      ? at.login.resending
                      : resendCooldown > 0
                        ? at.login.resendCooldown.replace('{sec}', String(resendCooldown))
                        : at.login.resendButton}
                  </button>
                )}
                {errorKind === 'invalid_creds' && (
                  <button
                    type="button"
                    className="qt-btn-ghost-sm"
                    onClick={() => switchToMode('reset')}
                  >
                    {t.portal.login.forgotPassword}
                  </button>
                )}
              </div>
            </div>
          )}

          {resendMessage && (
            <div className="qt-alert qt-alert-ok" role="status">
              <CheckCircle2 size={18} aria-hidden="true" />
              <span>{resendMessage}</span>
            </div>
          )}

          {resetSent && (
            <div className="qt-alert qt-alert-ok" role="status">
              <CheckCircle2 size={18} aria-hidden="true" />
              <span>{t.portal.login.resetSent}</span>
            </div>
          )}

          {telegramLink && (
            <div className="qt-alert qt-alert-ok" role="status">
              <CheckCircle2 size={18} aria-hidden="true" />
              <div className="qt-alert-row">
                <span>{at.login.telegramReady}</span>
                <a
                  className="qt-regbtn qt-btn-full"
                  href={telegramLink}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Send size={18} aria-hidden="true" />
                  {at.login.telegramOpen}
                </a>
              </div>
            </div>
          )}

          {mode === 'login' ? (
            <form onSubmit={handleLogin} className="qt-form" noValidate>
              <label className="qt-field">
                <span>{t.portal.login.email}</span>
                <input
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  disabled={!isConfigured || submitting}
                />
              </label>

              <label className="qt-field">
                <span>{t.portal.login.password}</span>
                <div className="qt-portal-password-wrap">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={!isConfigured || submitting}
                  />
                  <button
                    type="button"
                    className="qt-portal-password-toggle"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? at.login.hidePassword : at.login.showPassword}
                    aria-pressed={showPassword}
                  >
                    {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
                  </button>
                </div>
              </label>

              <button
                type="submit"
                className="qt-regbtn qt-btn-full"
                disabled={!isConfigured || submitting}
              >
                {submitting ? t.portal.login.submitting : t.portal.login.submit}
                <ArrowRight size={18} aria-hidden="true" />
              </button>

              <div className="qt-form-links">
                <button
                  type="button"
                  className="qt-text-btn"
                  onClick={() => switchToMode('reset')}
                >
                  {t.portal.login.forgotPassword}
                </button>
                {!user && (
                  <span>
                    {t.portal.login.noAccount}{' '}
                    <Link to="/#register" className="qt-inline-link">
                      {t.portal.login.registerLink}
                    </Link>
                  </span>
                )}
              </div>
            </form>
          ) : (
            <form onSubmit={botUrl ? handleTelegramReset : handleReset} className="qt-form" noValidate>
              <label className="qt-field">
                <span>{t.portal.login.email}</span>
                <input
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setTelegramLink('');
                  }}
                  placeholder="name@example.com"
                  disabled={!isConfigured || submitting}
                />
              </label>

              {botUrl && (
                <button
                  type="submit"
                  className="qt-regbtn qt-btn-full"
                  disabled={!isConfigured || submitting}
                >
                  <Send size={18} aria-hidden="true" />
                  {submitting && resetMethod === 'telegram' ? t.portal.common.loading : at.login.telegramSubmit}
                </button>
              )}

              <button
                type={botUrl ? 'button' : 'submit'}
                className={botUrl ? 'qt-btn-secondary qt-btn-full' : 'qt-regbtn qt-btn-full'}
                onClick={botUrl ? handleReset : undefined}
                disabled={!isConfigured || submitting}
              >
                {submitting && resetMethod === 'email' ? t.portal.common.loading : t.portal.login.resetSubmit}
              </button>

              <div className="qt-form-links">
                <button
                  type="button"
                  className="qt-text-btn"
                  onClick={() => switchToMode('login')}
                >
                  {t.portal.login.backToLogin}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </section>
  );
}
