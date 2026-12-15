import { useState, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Compass,
  Crown,
  Eye,
  EyeOff,
  Info,
  Loader2,
  Mail,
  RefreshCw,
  ShieldCheck,
  UserPlus,
  UserRound,
} from 'lucide-react';
import {
  validateRegistration,
  toSignUpMetadata,
  registrationState,
  normalizePhone,
  LIMITS,
  GRADES,
  COURSES,
  EDUCATION_LEVELS,
  ROLES,
  PARTICIPATION,
  REGISTRATION_OPENS_AT,
  REGISTRATION_CLOSES_AT,
  AGE_REFERENCE_DATE,
  MIN_AGE,
  MAX_AGE,
} from '../../shared/registration.js';
import { isSupabaseConfigured } from '../lib/supabaseConfig';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { registrationText } from '../i18n/registration';
import BrickBuddy from './BrickBuddy';
import '../styles/registration.css';

const BIRTH_DATE_BOUNDS = (() => {
  const [refYear, refMonth, refDay] = AGE_REFERENCE_DATE.split('-').map(Number);
  const minYear = refYear - MAX_AGE - 1;
  const maxYear = refYear - MIN_AGE;
  const pad = (n) => String(n).padStart(2, '0');
  const max = `${maxYear}-${pad(refMonth)}-${pad(refDay)}`;
  const minD = new Date(Date.UTC(minYear, refMonth - 1, refDay + 1));
  const min = minD.toISOString().slice(0, 10);
  return { min, max };
})();

const INITIAL_FORM = {
  fullName: '',
  email: '',
  password: '',
  phone: '',
  school: '',
  educationLevel: 'school',
  grade: '',
  course: '',
  birthDate: '',
  participation: '',
  role: '',
  consent: false,
  website: '',
};

const PARTICIPATION_ICONS = {
  captain: Crown,
  member: UserPlus,
  solo: Compass,
};

let supabasePromise = null;

function getSupabaseClient() {
  if (!isSupabaseConfigured) return Promise.resolve(null);
  if (!supabasePromise) {
    supabasePromise = import('../lib/supabase').then((mod) => mod.supabase);
  }
  return supabasePromise;
}

function classifySignUpError(err) {
  const msg = (err?.message || '').toLowerCase();
  const code = (err?.code || '').toLowerCase();
  const status = err?.status;

  if (
    status === 429 ||
    msg.includes('rate limit') ||
    code.includes('rate_limit') ||
    msg.includes('too many requests')
  ) {
    return { alertKey: 'rateLimited' };
  }

  if (msg.includes('already registered') || code === 'user_already_exists') {
    return { fieldErrors: { email: 'duplicate_email' } };
  }

  if (msg.includes('password should be') || code.includes('weak_password')) {
    return { fieldErrors: { password: 'weak_password' } };
  }

  if (
    msg.includes('database error saving new user') ||
    msg.includes('registration_closed') ||
    msg.includes('age_out_of_range') ||
    msg.includes('consent_required') ||
    msg.includes('grade_required') ||
    msg.includes('course_required') ||
    msg.includes('invalid_birth_date')
  ) {
    return { alertKey: 'dbValidationFailed' };
  }

  if (
    (!status &&
      (err?.name === 'AuthRetryableFetchError' ||
        msg.includes('fetch') ||
        msg.includes('network'))) ||
    msg.includes('failed to fetch') ||
    msg.includes('networkerror')
  ) {
    return { alertKey: 'networkError' };
  }

  return { alertKey: 'genericError' };
}

export default function RegistrationSection() {
  const { language } = useLanguage();
  const t = registrationText[language] || registrationText.ru;
  const navigate = useNavigate();
  const { signedIn } = useAuth();

  const [form, setForm] = useState(INITIAL_FORM);
  const [errorCodes, setErrorCodes] = useState({});
  const [touched, setTouched] = useState({});
  const [showPassword, setShowPassword] = useState(false);
  const [regState, setRegState] = useState(() => registrationState(Date.now()));
  // Registration window from registration_settings (changed by organizers without a deploy);
  // the built-in dates apply until it loads or when it cannot be read.
  const [regWindow, setRegWindow] = useState({ opensAt: REGISTRATION_OPENS_AT, closesAt: REGISTRATION_CLOSES_AT });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formAlertKey, setFormAlertKey] = useState(null);
  const [submitErrorAnnounce, setSubmitErrorAnnounce] = useState('');

  // Success states: null | 'confirm' | 'signed_in'
  const [successMode, setSuccessMode] = useState(null);
  const [submittedEmail, setSubmittedEmail] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const [isResending, setIsResending] = useState(false);
  const [resendMessageKey, setResendMessageKey] = useState(null);

  const formStartedAtRef = useRef(0);
  const redirectTimerRef = useRef(0);

  // Input refs for keyboard focus management
  const fullNameRef = useRef(null);
  const emailRef = useRef(null);
  const passwordRef = useRef(null);
  const phoneRef = useRef(null);
  const schoolRef = useRef(null);
  const gradeRef = useRef(null);
  const courseRef = useRef(null);
  const birthDateRef = useRef(null);
  const participationRef = useRef(null);
  const roleRef = useRef(null);
  const consentRef = useRef(null);
  const successPanelRef = useRef(null);

  useEffect(() => {
    formStartedAtRef.current = Date.now();
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured) return undefined;
    let active = true;
    const load = () => {
      getSupabaseClient()
        .then((client) => client?.from('registration_settings').select('opens_at, closes_at').maybeSingle())
        .then((res) => {
          const row = res?.data;
          if (active && row?.opens_at && row?.closes_at) setRegWindow({ opensAt: row.opens_at, closesAt: row.closes_at });
        })
        .catch(() => {});
    };
    // Loaded when the browser is idle so the first screen of the landing page is not delayed.
    const idle = typeof window.requestIdleCallback === 'function';
    const id = idle ? window.requestIdleCallback(load, { timeout: 1500 }) : window.setTimeout(load, 0);
    return () => {
      active = false;
      if (idle) window.cancelIdleCallback(id);
      else window.clearTimeout(id);
    };
  }, []);

  useEffect(() => {
    const opensAtMs = Date.parse(regWindow.opensAt);
    const closesAtMs = Date.parse(regWindow.closesAt);
    let timerId = 0;

    const syncAndSchedule = () => {
      const now = Date.now();
      setRegState(registrationState(now, regWindow.opensAt, regWindow.closesAt));

      let targetMs = null;
      if (now < opensAtMs) {
        targetMs = opensAtMs;
      } else if (now <= closesAtMs) {
        targetMs = closesAtMs + 1;
      }

      if (targetMs !== null) {
        const delay = Math.min(Math.max(1, targetMs - now), 2_000_000_000);
        timerId = window.setTimeout(syncAndSchedule, delay);
      }
    };

    syncAndSchedule();
    return () => {
      if (timerId) window.clearTimeout(timerId);
    };
  }, [regWindow]);

  useEffect(() => {
    if (successMode && successPanelRef.current) {
      successPanelRef.current.focus();
    }
  }, [successMode]);

  useEffect(() => {
    if (resendCooldown <= 0) return undefined;
    const id = window.setTimeout(() => {
      setResendCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearTimeout(id);
  }, [resendCooldown]);

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current) {
        window.clearTimeout(redirectTimerRef.current);
      }
    };
  }, []);

  const getTranslatedError = (field, code) => {
    if (!code) return '';
    return t.errors?.[field]?.[code] || t.alerts?.genericError || code;
  };

  const handleBlur = (field, rawValue) => {
    setTouched((prev) => ({ ...prev, [field]: true }));

    let nextForm = rawValue !== undefined ? { ...form, [field]: rawValue } : form;
    if (field === 'phone' && nextForm.phone.trim()) {
      const normalized = normalizePhone(nextForm.phone);
      if (normalized && normalized !== nextForm.phone) {
        nextForm = { ...nextForm, phone: normalized };
        setForm(nextForm);
      }
    }

    const validation = validateRegistration(nextForm);
    const code = validation.errors[field];
    setErrorCodes((prev) => {
      const updated = { ...prev };
      if (code) {
        updated[field] = code;
      } else {
        delete updated[field];
      }
      return updated;
    });
  };

  const handleChange = (e) => {
    const { name, value, type, checked } = e.target;
    const val = type === 'checkbox' ? checked : value;
    const nextForm = { ...form, [name]: val };
    setForm(nextForm);

    if (name === 'educationLevel') {
      setErrorCodes((prev) => {
        const updated = { ...prev };
        delete updated.grade;
        delete updated.course;
        return updated;
      });
      setTouched((prev) => ({ ...prev, grade: false, course: false }));
      return;
    }

    if (touched[name]) {
      const validation = validateRegistration(nextForm);
      const code = validation.errors[name];
      setErrorCodes((prev) => {
        const updated = { ...prev };
        if (code) {
          updated[name] = code;
        } else {
          delete updated[name];
        }
        return updated;
      });
    } else if (name === 'email' && errorCodes.email === 'duplicate_email') {
      setErrorCodes((prev) => {
        const updated = { ...prev };
        delete updated.email;
        return updated;
      });
    }
  };

  const focusFirstInvalidField = (fieldErrors) => {
    const fieldOrder = [
      { name: 'fullName', ref: fullNameRef },
      { name: 'email', ref: emailRef },
      { name: 'password', ref: passwordRef },
      { name: 'phone', ref: phoneRef },
      { name: 'school', ref: schoolRef },
      { name: 'grade', ref: gradeRef },
      { name: 'course', ref: courseRef },
      { name: 'birthDate', ref: birthDateRef },
      { name: 'participation', ref: participationRef },
      { name: 'role', ref: roleRef },
      { name: 'consent', ref: consentRef },
    ];

    for (const { name, ref } of fieldOrder) {
      if (fieldErrors[name] && ref.current) {
        ref.current.focus();
        break;
      }
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isSubmitting || regState !== 'open') return;

    setFormAlertKey(null);
    setSubmitErrorAnnounce('');

    if (!isSupabaseConfigured) {
      setFormAlertKey('supabaseMissing');
      return;
    }

    setTouched({
      fullName: true,
      email: true,
      password: true,
      phone: true,
      school: true,
      grade: true,
      course: true,
      birthDate: true,
      participation: true,
      role: true,
      consent: true,
    });

    const validation = validateRegistration(form);
    if (!validation.ok) {
      setErrorCodes(validation.errors);
      const count = Object.keys(validation.errors).length;
      setSubmitErrorAnnounce(t.fieldsToFix.replace('{count}', String(count)));
      focusFirstInvalidField(validation.errors);
      return;
    }

    const tooFast =
      formStartedAtRef.current === 0 || Date.now() - formStartedAtRef.current < 3000;
    const honeypotFilled = form.website.trim().length > 0;

    if (honeypotFilled || tooFast) {
      setSubmittedEmail(validation.data.email);
      setResendCooldown(0);
      setResendMessageKey(null);
      setSubmitErrorAnnounce('');
      setSuccessMode('confirm');
      return;
    }

    setIsSubmitting(true);
    try {
      const supabase = await getSupabaseClient();
      if (!supabase) {
        setFormAlertKey('supabaseMissing');
        return;
      }

      const emailRedirectTo = `${window.location.origin}/cabinet`;
      const { data, error } = await supabase.auth.signUp({
        email: validation.data.email,
        password: validation.data.password,
        options: {
          data: toSignUpMetadata(validation.data, language),
          emailRedirectTo,
        },
      });

      if (error) {
        const classified = classifySignUpError(error);
        if (classified.fieldErrors) {
          setErrorCodes((prev) => ({ ...prev, ...classified.fieldErrors }));
          setSubmitErrorAnnounce(t.fieldsToFix.replace('{count}', '1'));
          focusFirstInvalidField(classified.fieldErrors);
        } else {
          setFormAlertKey(classified.alertKey || 'genericError');
        }
        return;
      }

      if (data?.session) {
        setSubmittedEmail(validation.data.email);
        setSubmitErrorAnnounce('');
        setSuccessMode('signed_in');
        redirectTimerRef.current = window.setTimeout(() => {
          navigate('/cabinet');
        }, 900);
        return;
      }

      if (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        const dupErrors = { email: 'duplicate_email' };
        setErrorCodes((prev) => ({ ...prev, ...dupErrors }));
        setSubmitErrorAnnounce(t.fieldsToFix.replace('{count}', '1'));
        emailRef.current?.focus();
        return;
      }

      setSubmittedEmail(validation.data.email);
      setResendCooldown(0);
      setResendMessageKey(null);
      setSubmitErrorAnnounce('');
      setSuccessMode('confirm');
    } catch {
      setFormAlertKey('networkError');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResendEmail = async () => {
    if (isResending || resendCooldown > 0 || !submittedEmail) return;
    setResendMessageKey(null);
    setIsResending(true);

    try {
      const supabase = await getSupabaseClient();
      if (!supabase) {
        setResendMessageKey('supabaseMissing');
        return;
      }

      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: submittedEmail,
        options: {
          emailRedirectTo: `${window.location.origin}/cabinet`,
        },
      });

      if (error) {
        const classified = classifySignUpError(error);
        setResendMessageKey(classified.alertKey || 'genericError');
        return;
      }

      setResendCooldown(60);
      setResendMessageKey('resendSuccess');
    } catch {
      setResendMessageKey('networkError');
    } finally {
      setIsResending(false);
    }
  };

  const handleReset = () => {
    if (redirectTimerRef.current) {
      window.clearTimeout(redirectTimerRef.current);
      redirectTimerRef.current = 0;
    }
    setForm(INITIAL_FORM);
    setErrorCodes({});
    setTouched({});
    setShowPassword(false);
    setFormAlertKey(null);
    setSubmitErrorAnnounce('');
    setSuccessMode(null);
    setSubmittedEmail('');
    setResendCooldown(0);
    setResendMessageKey(null);
    formStartedAtRef.current = Date.now();
    window.setTimeout(() => {
      fullNameRef.current?.focus();
    }, 50);
  };

  const isSubmitDisabled = isSubmitting || regState !== 'open' || !isSupabaseConfigured;
  const activeAlertText = !isSupabaseConfigured
    ? t.alerts.supabaseMissing
    : formAlertKey
      ? t.alerts[formAlertKey] || t.alerts.genericError
      : null;

  const emailErrorText = getTranslatedError('email', errorCodes.email);
  const fullNameErrorText = getTranslatedError('fullName', errorCodes.fullName);
  const passwordErrorText = getTranslatedError('password', errorCodes.password);
  const phoneErrorText = getTranslatedError('phone', errorCodes.phone);
  const schoolErrorText = getTranslatedError('school', errorCodes.school);
  const gradeErrorText = getTranslatedError('grade', errorCodes.grade);
  const courseErrorText = getTranslatedError('course', errorCodes.course);
  const isSchool = form.educationLevel === 'school';
  const birthDateErrorText = getTranslatedError('birthDate', errorCodes.birthDate);
  const participationErrorText = getTranslatedError('participation', errorCodes.participation);
  const roleErrorText = getTranslatedError('role', errorCodes.role);
  const consentErrorText = getTranslatedError('consent', errorCodes.consent);

  return (
    <section id="register" className="qt-section qt-reg" aria-labelledby="register-title">
      <div className="qt-container qt-reg-container">
        <div className="qt-section-head">
          <p className="qt-eyebrow">{t.eyebrow}</p>
          <h2 id="register-title" className="qt-h2">
            {t.title}
          </h2>
          <p className="qt-lead">{t.subtitle}</p>
        </div>

        <div className="qt-reg-layout">
          {/* Left Column: Form or Success Panel */}
          <div className="qt-reg-main">
            {successMode === 'signed_in' ? (
              <div
                className="qt-reg-success-card qt-reg-success-panel"
                role="status"
                tabIndex={-1}
                ref={successPanelRef}
              >
                <div className="qt-reg-success-head">
                  <div className="qt-reg-success-buddy-wrap" aria-hidden="true">
                    <BrickBuddy pose="wave" size={96} className="qt-reg-success-buddy" />
                  </div>
                  <div className="qt-reg-success-icon" aria-hidden="true">
                    <CheckCircle2 size={32} />
                  </div>
                  <h3 className="qt-reg-success-title">{t.success.signedInTitle}</h3>
                  <p className="qt-reg-success-sub">{t.success.signedInSubtitle}</p>
                </div>

                <Link to="/cabinet" className="qt-reg-submit-btn" style={{ textDecoration: 'none' }}>
                  <span>{t.success.goCabinetButton}</span>
                  <ArrowRight size={18} aria-hidden="true" />
                </Link>
              </div>
            ) : successMode === 'confirm' ? (
              <div
                className="qt-reg-success-card qt-reg-success-panel"
                role="status"
                tabIndex={-1}
                ref={successPanelRef}
              >
                <div className="qt-reg-success-head">
                  <div className="qt-reg-success-buddy-wrap" aria-hidden="true">
                    <BrickBuddy pose="wave" size={96} className="qt-reg-success-buddy" />
                  </div>
                  <div className="qt-reg-success-icon" aria-hidden="true">
                    <Mail size={30} />
                  </div>
                  <h3 className="qt-reg-success-title">{t.success.title}</h3>
                  <p className="qt-reg-success-sub">
                    {t.success.subtitle.replace('{email}', submittedEmail)}
                  </p>
                </div>

                <div className="qt-reg-confirm-box">
                  <p className="qt-reg-spam-note">{t.success.spamHint}</p>

                  {resendMessageKey === 'resendSuccess' && (
                    <div className="qt-reg-resend-ok" role="status">
                      <CheckCircle2 size={16} aria-hidden="true" />
                      <span>{t.success.resendSuccess}</span>
                    </div>
                  )}

                  {resendMessageKey && resendMessageKey !== 'resendSuccess' && (
                    <div className="qt-reg-form-alert" role="alert">
                      <AlertCircle size={16} aria-hidden="true" />
                      <span>{t.alerts[resendMessageKey] || t.alerts.genericError}</span>
                    </div>
                  )}

                  <div className="qt-reg-confirm-actions">
                    <button
                      type="button"
                      className="qt-reg-resend-btn"
                      onClick={handleResendEmail}
                      disabled={isResending || resendCooldown > 0}
                    >
                      {isResending ? (
                        <>
                          <Loader2 size={16} className="qt-reg-spinner" aria-hidden="true" />
                          <span>{t.success.resending}</span>
                        </>
                      ) : resendCooldown > 0 ? (
                        <>
                          <RefreshCw size={16} aria-hidden="true" />
                          <span>
                            {t.success.resendCooldown.replace('{sec}', String(resendCooldown))}
                          </span>
                        </>
                      ) : (
                        <>
                          <RefreshCw size={16} aria-hidden="true" />
                          <span>{t.success.resendButton}</span>
                        </>
                      )}
                    </button>

                    <Link to="/login" className="qt-reg-login-btn">
                      <span>{t.success.loginButton}</span>
                      <ArrowRight size={16} aria-hidden="true" />
                    </Link>
                  </div>
                </div>

                <button
                  type="button"
                  className="qt-reg-reset-btn"
                  onClick={handleReset}
                >
                  {t.success.resetButton}
                </button>
              </div>
            ) : signedIn ? (
              <div className="qt-reg-success-card qt-reg-success-panel" role="status">
                <div className="qt-reg-success-head">
                  <div className="qt-reg-success-icon" aria-hidden="true">
                    <CheckCircle2 size={32} />
                  </div>
                  <h3 className="qt-reg-success-title">{t.already.title}</h3>
                  <p className="qt-reg-success-sub">{t.already.subtitle}</p>
                </div>
                <div className="qt-reg-confirm-actions qt-reg-already-actions">
                  <Link to="/cabinet" className="qt-reg-login-btn">
                    <span>{t.already.cabinetButton}</span>
                    <ArrowRight size={16} aria-hidden="true" />
                  </Link>
                  <Link to="/profile" className="qt-reg-resend-btn">
                    <UserRound size={16} aria-hidden="true" />
                    <span>{t.already.profileButton}</span>
                  </Link>
                </div>
              </div>
            ) : (
              <div className="qt-reg-form-card">
                {regState === 'upcoming' && (
                  <div className="qt-reg-status-banner qt-reg-status-upcoming" role="status">
                    <Info size={18} aria-hidden="true" />
                    <span>{t.statusUpcoming}</span>
                  </div>
                )}

                {regState === 'closed' && (
                  <div className="qt-reg-status-banner qt-reg-status-closed" role="status">
                    <AlertCircle size={18} aria-hidden="true" />
                    <span>{t.statusClosed}</span>
                  </div>
                )}

                {activeAlertText && (
                  <div className="qt-reg-form-alert" role="alert">
                    <AlertCircle size={18} aria-hidden="true" />
                    <span>{activeAlertText}</span>
                  </div>
                )}

                <form
                  className="qt-reg-form"
                  onSubmit={handleSubmit}
                  noValidate
                  aria-busy={isSubmitting}
                >
                  <div className="qt-visually-hidden" aria-live="polite" aria-atomic="true">
                    {submitErrorAnnounce}
                  </div>

                  {/* 1. Full name */}
                  <div className="qt-reg-field">
                    <label htmlFor="reg-fullname" className="qt-reg-label">
                      <span>{t.fields.fullName.label}</span>
                      <span className="qt-req" aria-hidden="true">*</span>
                    </label>
                    <input
                      id="reg-fullname"
                      ref={fullNameRef}
                      type="text"
                      name="fullName"
                      value={form.fullName}
                      onChange={handleChange}
                      onBlur={() => handleBlur('fullName')}
                      placeholder={t.fields.fullName.placeholder}
                      autoComplete="name"
                      maxLength={LIMITS.fullName.max}
                      aria-required="true"
                      aria-invalid={Boolean(fullNameErrorText)}
                      aria-describedby={fullNameErrorText ? 'reg-fullname-err' : undefined}
                      className={`qt-reg-input ${fullNameErrorText ? 'is-invalid' : ''}`}
                    />
                    {fullNameErrorText && (
                      <div id="reg-fullname-err" className="qt-reg-error">
                        <AlertCircle size={14} aria-hidden="true" />
                        <span>{fullNameErrorText}</span>
                      </div>
                    )}
                  </div>

                  {/* 2. Email */}
                  <div className="qt-reg-field">
                    <label htmlFor="reg-email" className="qt-reg-label">
                      <span>{t.fields.email.label}</span>
                      <span className="qt-req" aria-hidden="true">*</span>
                    </label>
                    <input
                      id="reg-email"
                      ref={emailRef}
                      type="email"
                      name="email"
                      value={form.email}
                      onChange={handleChange}
                      onBlur={() => handleBlur('email')}
                      placeholder={t.fields.email.placeholder}
                      autoComplete="email"
                      inputMode="email"
                      maxLength={LIMITS.email.max}
                      aria-required="true"
                      aria-invalid={Boolean(emailErrorText)}
                      aria-describedby={emailErrorText ? 'reg-email-err' : undefined}
                      className={`qt-reg-input ${emailErrorText ? 'is-invalid' : ''}`}
                    />
                    {emailErrorText && (
                      <>
                        <div id="reg-email-err" className="qt-reg-error">
                          <AlertCircle size={14} aria-hidden="true" />
                          <span>{emailErrorText}</span>
                        </div>
                        {errorCodes.email === 'duplicate_email' && (
                          <div className="qt-reg-error-links">
                            <Link to="/login" className="qt-inline-link">
                              {t.errors.email.loginLink}
                            </Link>
                            <Link to="/login?reset=1" className="qt-inline-link">
                              {t.errors.email.forgotLink}
                            </Link>
                          </div>
                        )}
                      </>
                    )}
                  </div>

                  {/* 3. Password */}
                  <div className="qt-reg-field">
                    <label htmlFor="reg-password" className="qt-reg-label">
                      <span>{t.fields.password.label}</span>
                      <span className="qt-req" aria-hidden="true">*</span>
                    </label>
                    <div className="qt-reg-password-wrap">
                      <input
                        id="reg-password"
                        ref={passwordRef}
                        type={showPassword ? 'text' : 'password'}
                        name="password"
                        value={form.password}
                        onChange={handleChange}
                        onBlur={() => handleBlur('password')}
                        placeholder={t.fields.password.placeholder}
                        autoComplete="new-password"
                        maxLength={LIMITS.password.max}
                        aria-required="true"
                        aria-invalid={Boolean(passwordErrorText)}
                        aria-describedby={
                          passwordErrorText
                            ? 'reg-password-err reg-password-hint'
                            : 'reg-password-hint'
                        }
                        className={`qt-reg-input ${passwordErrorText ? 'is-invalid' : ''}`}
                      />
                      <button
                        type="button"
                        className="qt-reg-password-toggle"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? t.fields.password.hide : t.fields.password.show}
                        aria-pressed={showPassword}
                      >
                        {showPassword ? (
                          <EyeOff size={18} aria-hidden="true" />
                        ) : (
                          <Eye size={18} aria-hidden="true" />
                        )}
                      </button>
                    </div>
                    <span id="reg-password-hint" className="qt-reg-hint">
                      {t.fields.password.hint}
                    </span>
                    {passwordErrorText && (
                      <div id="reg-password-err" className="qt-reg-error">
                        <AlertCircle size={14} aria-hidden="true" />
                        <span>{passwordErrorText}</span>
                      </div>
                    )}
                  </div>

                  {/* 4. Phone */}
                  <div className="qt-reg-field">
                    <label htmlFor="reg-phone" className="qt-reg-label">
                      <span>{t.fields.phone.label}</span>
                      <span className="qt-req" aria-hidden="true">*</span>
                    </label>
                    <input
                      id="reg-phone"
                      ref={phoneRef}
                      type="tel"
                      inputMode="tel"
                      name="phone"
                      value={form.phone}
                      onChange={handleChange}
                      onBlur={(e) => handleBlur('phone', e.target.value)}
                      placeholder={t.fields.phone.placeholder}
                      autoComplete="tel"
                      aria-required="true"
                      aria-invalid={Boolean(phoneErrorText)}
                      aria-describedby={
                        phoneErrorText ? 'reg-phone-err reg-phone-hint' : 'reg-phone-hint'
                      }
                      className={`qt-reg-input ${phoneErrorText ? 'is-invalid' : ''}`}
                    />
                    <span id="reg-phone-hint" className="qt-reg-hint">
                      {t.fields.phone.hint}
                    </span>
                    {phoneErrorText && (
                      <div id="reg-phone-err" className="qt-reg-error">
                        <AlertCircle size={14} aria-hidden="true" />
                        <span>{phoneErrorText}</span>
                      </div>
                    )}
                  </div>

                  {/* 5. School */}
                  <div className="qt-reg-field">
                    <label htmlFor="reg-school" className="qt-reg-label">
                      <span>{t.fields.school.label}</span>
                      <span className="qt-req" aria-hidden="true">*</span>
                    </label>
                    <input
                      id="reg-school"
                      ref={schoolRef}
                      type="text"
                      name="school"
                      value={form.school}
                      onChange={handleChange}
                      onBlur={() => handleBlur('school')}
                      placeholder={t.fields.school.placeholder}
                      autoComplete="organization"
                      maxLength={LIMITS.school.max}
                      aria-required="true"
                      aria-invalid={Boolean(schoolErrorText)}
                      aria-describedby={schoolErrorText ? 'reg-school-err' : undefined}
                      className={`qt-reg-input ${schoolErrorText ? 'is-invalid' : ''}`}
                    />
                    {schoolErrorText && (
                      <div id="reg-school-err" className="qt-reg-error">
                        <AlertCircle size={14} aria-hidden="true" />
                        <span>{schoolErrorText}</span>
                      </div>
                    )}
                  </div>

                  {/* Education level */}
                  <div className="qt-reg-field">
                    <label htmlFor="reg-education" className="qt-reg-label">
                      <span>{t.fields.educationLevel.label}</span>
                      <span className="qt-req" aria-hidden="true">*</span>
                    </label>
                    <select
                      id="reg-education"
                      name="educationLevel"
                      value={form.educationLevel}
                      onChange={handleChange}
                      aria-required="true"
                      className="qt-reg-input qt-reg-select"
                    >
                      {EDUCATION_LEVELS.map((level) => (
                        <option key={level} value={level}>
                          {t.fields.educationLevel.options[level]}
                        </option>
                      ))}
                    </select>
                  </div>

                  {isSchool ? (
                    <div className="qt-reg-field">
                      <label htmlFor="reg-grade" className="qt-reg-label">
                        <span>{t.fields.grade.label}</span>
                        <span className="qt-req" aria-hidden="true">*</span>
                      </label>
                      <select
                        id="reg-grade"
                        ref={gradeRef}
                        name="grade"
                        value={form.grade}
                        onChange={handleChange}
                        onBlur={() => handleBlur('grade')}
                        aria-required="true"
                        aria-invalid={Boolean(gradeErrorText)}
                        aria-describedby={gradeErrorText ? 'reg-grade-err' : undefined}
                        className={`qt-reg-input qt-reg-select ${gradeErrorText ? 'is-invalid' : ''}`}
                      >
                        <option value="">{t.fields.grade.placeholder}</option>
                        {GRADES.map((g) => (
                          <option key={g} value={g}>
                            {t.fields.grade.options[g]}
                          </option>
                        ))}
                      </select>
                      {gradeErrorText && (
                        <div id="reg-grade-err" className="qt-reg-error">
                          <AlertCircle size={14} aria-hidden="true" />
                          <span>{gradeErrorText}</span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="qt-reg-field">
                      <label htmlFor="reg-course" className="qt-reg-label">
                        <span>{t.fields.course.label}</span>
                        <span className="qt-req" aria-hidden="true">*</span>
                      </label>
                      <select
                        id="reg-course"
                        ref={courseRef}
                        name="course"
                        value={form.course}
                        onChange={handleChange}
                        onBlur={() => handleBlur('course')}
                        aria-required="true"
                        aria-invalid={Boolean(courseErrorText)}
                        aria-describedby={courseErrorText ? 'reg-course-err' : undefined}
                        className={`qt-reg-input qt-reg-select ${courseErrorText ? 'is-invalid' : ''}`}
                      >
                        <option value="">{t.fields.course.placeholder}</option>
                        {COURSES.map((c) => (
                          <option key={c} value={c}>
                            {t.fields.course.options[c]}
                          </option>
                        ))}
                      </select>
                      {courseErrorText && (
                        <div id="reg-course-err" className="qt-reg-error">
                          <AlertCircle size={14} aria-hidden="true" />
                          <span>{courseErrorText}</span>
                        </div>
                      )}
                    </div>
                  )}

                  {/* 6. Date of birth */}
                  <div className="qt-reg-field">
                    <label htmlFor="reg-birthdate" className="qt-reg-label">
                      <span>{t.fields.birthDate.label}</span>
                      <span className="qt-req" aria-hidden="true">*</span>
                    </label>
                    <input
                      id="reg-birthdate"
                      ref={birthDateRef}
                      type="date"
                      name="birthDate"
                      value={form.birthDate}
                      onChange={handleChange}
                      onBlur={() => handleBlur('birthDate')}
                      min={BIRTH_DATE_BOUNDS.min}
                      max={BIRTH_DATE_BOUNDS.max}
                      aria-required="true"
                      aria-invalid={Boolean(birthDateErrorText)}
                      aria-describedby={
                        birthDateErrorText
                          ? (t.fields.birthDate.hint ? 'reg-birthdate-err reg-birthdate-hint' : 'reg-birthdate-err')
                          : (t.fields.birthDate.hint ? 'reg-birthdate-hint' : undefined)
                      }
                      className={`qt-reg-input ${birthDateErrorText ? 'is-invalid' : ''}`}
                    />
                    {t.fields.birthDate.hint ? (
                      <span id="reg-birthdate-hint" className="qt-reg-hint">
                        {t.fields.birthDate.hint}
                      </span>
                    ) : null}
                    {birthDateErrorText && (
                      <div id="reg-birthdate-err" className="qt-reg-error">
                        <AlertCircle size={14} aria-hidden="true" />
                        <span>{birthDateErrorText}</span>
                      </div>
                    )}
                  </div>

                  {/* 7. Participation Format (3 option cards) */}
                  <fieldset className="qt-reg-fieldset">
                    <legend className="qt-reg-legend">
                      <span>{t.fields.participation.label}</span>
                      <span className="qt-req" aria-hidden="true">*</span>
                      <span className="qt-visually-hidden"> {t.required}</span>
                    </legend>
                    <div className="qt-reg-cards-3">
                      {PARTICIPATION.map((option, idx) => {
                        const Icon = PARTICIPATION_ICONS[option] || Compass;
                        const item = t.fields.participation[option];
                        return (
                          <label key={option} className="qt-reg-card">
                            <input
                              ref={idx === 0 ? participationRef : undefined}
                              type="radio"
                              name="participation"
                              value={option}
                              checked={form.participation === option}
                              onChange={handleChange}
                              onBlur={() => handleBlur('participation')}
                              className="qt-reg-card-input"
                              aria-invalid={Boolean(participationErrorText)}
                              aria-describedby={
                                participationErrorText ? 'reg-participation-err' : undefined
                              }
                            />
                            <span className="qt-reg-card-content">
                              <span className="qt-reg-card-head">
                                <Icon size={17} aria-hidden="true" />
                                <span className="qt-reg-card-title">{item.title}</span>
                              </span>
                              <span className="qt-reg-card-desc">{item.desc}</span>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                    {participationErrorText && (
                      <div id="reg-participation-err" className="qt-reg-error">
                        <AlertCircle size={14} aria-hidden="true" />
                        <span>{participationErrorText}</span>
                      </div>
                    )}
                  </fieldset>

                  {/* 8. Role chips */}
                  <fieldset className="qt-reg-fieldset">
                    <legend className="qt-reg-legend">
                      <span>{t.fields.role.label}</span>
                      <span className="qt-reg-optional">({t.optional})</span>
                    </legend>
                    <div className="qt-reg-chips-grid qt-reg-chips-roles">
                      {['', ...ROLES].map((r, idx) => (
                        <label key={r || 'none'} className="qt-reg-chip">
                          <input
                            ref={idx === 0 ? roleRef : undefined}
                            type="radio"
                            name="role"
                            value={r}
                            checked={form.role === r}
                            onChange={handleChange}
                            onBlur={() => handleBlur('role')}
                            className="qt-reg-chip-input"
                            aria-invalid={Boolean(roleErrorText)}
                            aria-describedby={roleErrorText ? 'reg-role-err' : undefined}
                          />
                          <span className="qt-reg-chip-content">{r ? t.fields.role[r] : t.fields.role.none}</span>
                        </label>
                      ))}
                    </div>
                    {roleErrorText && (
                      <div id="reg-role-err" className="qt-reg-error">
                        <AlertCircle size={14} aria-hidden="true" />
                        <span>{roleErrorText}</span>
                      </div>
                    )}
                  </fieldset>

                  {/* 9. Personal Data Consent */}
                  <div className="qt-reg-field">
                    <label htmlFor="reg-consent" className="qt-reg-checkbox-label">
                      <input
                        id="reg-consent"
                        ref={consentRef}
                        type="checkbox"
                        name="consent"
                        checked={form.consent}
                        onChange={handleChange}
                        onBlur={() => handleBlur('consent')}
                        aria-required="true"
                        aria-invalid={Boolean(consentErrorText)}
                        aria-describedby={consentErrorText ? 'reg-consent-err' : undefined}
                        className="qt-reg-checkbox-input"
                      />
                      <span>
                        {t.fields.consent.label}
                        <span className="qt-req" aria-hidden="true"> *</span>
                      </span>
                    </label>

                    <details className="qt-reg-details">
                      <summary className="qt-reg-summary">
                        <Info size={14} aria-hidden="true" />
                        <span>{t.fields.consent.summary}</span>
                      </summary>
                      <div className="qt-reg-details-body">{t.fields.consent.details}</div>
                    </details>

                    {consentErrorText && (
                      <div id="reg-consent-err" className="qt-reg-error">
                        <AlertCircle size={14} aria-hidden="true" />
                        <span>{consentErrorText}</span>
                      </div>
                    )}
                  </div>

                  {/* 10. Honeypot (Off-screen) */}
                  <div
                    style={{
                      position: 'absolute',
                      left: '-10000px',
                      width: '1px',
                      height: '1px',
                      overflow: 'hidden',
                    }}
                    aria-hidden="true"
                  >
                    <label htmlFor="reg-website">
                      {t.fields.website.label}
                    </label>
                    <input
                      id="reg-website"
                      type="text"
                      name="website"
                      value={form.website}
                      onChange={handleChange}
                      tabIndex={-1}
                      autoComplete="off"
                    />
                  </div>

                  {/* Submit Button */}
                  <button
                    type="submit"
                    disabled={isSubmitDisabled}
                    className="qt-reg-submit-btn"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 size={18} className="qt-reg-spinner" aria-hidden="true" />
                        <span>{t.submit.submitting}</span>
                      </>
                    ) : (
                      <span>{t.submit.button}</span>
                    )}
                  </button>
                </form>
              </div>
            )}
          </div>

          {/* Right Column: Information Aside */}
          <div className="qt-reg-aside-card">
            <div className="qt-reg-aside-head">
              <h3 className="qt-reg-aside-title">{t.aside.title}</h3>
              <div className="qt-reg-aside-buddy-wrap" aria-hidden="true">
                <BrickBuddy pose="wave" size={80} className="qt-reg-aside-buddy" />
              </div>
            </div>
            <ol className="qt-reg-steps">
              <li className="qt-reg-step-item">
                <span className="qt-reg-step-num" aria-hidden="true">1</span>
                <div>{t.aside.step1}</div>
              </li>
              <li className="qt-reg-step-item">
                <span className="qt-reg-step-num" aria-hidden="true">2</span>
                <div>{t.aside.step2}</div>
              </li>
              <li className="qt-reg-step-item">
                <span className="qt-reg-step-num" aria-hidden="true">3</span>
                <div>
                  <span>{t.aside.step3Before}</span>
                  <Link to="/teams" className="qt-inline-link">
                    {t.aside.step3Lobby}
                  </Link>
                  <span>{t.aside.step3After}</span>
                </div>
              </li>
              <li className="qt-reg-step-item">
                <span className="qt-reg-step-num" aria-hidden="true">4</span>
                <div>{t.aside.step4}</div>
              </li>
              <li className="qt-reg-step-item">
                <span className="qt-reg-step-num" aria-hidden="true">5</span>
                <div>{t.aside.step5}</div>
              </li>
            </ol>

            <div className="qt-reg-aside-privacy">
              <div className="qt-reg-aside-privacy-head">
                <ShieldCheck size={18} aria-hidden="true" />
                <span>{t.aside.privacyTitle}</span>
              </div>
              <p>{t.aside.privacyNote}</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
