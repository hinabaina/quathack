import { useState } from 'react';
import { AlertCircle, UserRoundPen } from 'lucide-react';
import {
  BIRTH_DATE_BOUNDS,
  GRADES,
  LIMITS,
  MAX_AGE,
  MIN_AGE,
  ROLES,
  ageOnReferenceDate,
  normalizePhone,
} from '../../shared/registration.js';
import { supabase } from '../lib/supabase';
import { registrationText } from '../i18n/registration';
import { errorText } from '../i18n/community';

// Database exceptions from enforce_profile_rules() that map to a single field.
const DB_FIELD_ERRORS = {
  invalid_birth_date: 'birthDate',
  education_not_allowed: 'grade',
  grade_required: 'grade',
  invalid_phone: 'phone',
};

function toForm(profile) {
  return {
    birthDate: profile?.birth_date || '',
    grade: profile?.grade ? String(profile.grade) : '',
    school: profile?.school_or_university || '',
    phone: profile?.phone || '',
    role: ROLES.includes(profile?.preferred_role) ? profile.preferred_role : '',
  };
}

function validate(form, askPhone, rt) {
  const fe = rt.errors;
  const errors = {};
  const age = ageOnReferenceDate(form.birthDate);
  if (!form.birthDate) errors.birthDate = fe.birthDate.required;
  else if (age === null) errors.birthDate = fe.birthDate.invalid;
  else if (age < MIN_AGE) errors.birthDate = fe.birthDate.too_young;
  else if (age > MAX_AGE) errors.birthDate = fe.birthDate.too_old;

  if (!form.grade) errors.grade = fe.grade.required;
  else if (!GRADES.includes(Number(form.grade))) errors.grade = fe.grade.invalid;

  const school = form.school.trim().replace(/\s+/g, ' ');
  if (!school) errors.school = fe.school.required;
  else if (school.length < LIMITS.school.min) errors.school = fe.school.too_short;
  else if (school.length > LIMITS.school.max) errors.school = fe.school.too_long;

  if (askPhone) {
    if (!form.phone.trim()) errors.phone = fe.phone.required;
    else if (!normalizePhone(form.phone)) errors.phone = fe.phone.invalid;
  }
  return errors;
}

const FIELD_ORDER = ['birthDate', 'grade', 'school', 'phone'];

/**
 * "Complete your profile" step for accounts imported from the application form: birth date,
 * school and grade, phone (when missing) and an optional role. Saves with a plain update
 * of the user's own profiles row; the database repeats the checks.
 */
export default function CompleteProfileCard({ ct, language, profile, userId, onSaved }) {
  const rt = registrationText[language] || registrationText.ru;
  const cpt = ct.cabinet.complete;
  const [askPhone] = useState(() => !profile?.phone);
  const [form, setForm] = useState(() => toForm(profile));
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const setField = (name, value) => {
    setForm((prev) => ({ ...prev, [name]: value }));
    setFormError('');
    if (errors[name]) setErrors((prev) => ({ ...prev, [name]: undefined }));
  };

  const focusFirst = (nextErrors) => {
    const first = FIELD_ORDER.find((name) => nextErrors[name]);
    if (first) document.getElementById(`complete-${first}`)?.focus();
  };

  const submit = async (event) => {
    event.preventDefault();
    if (saving) return;
    const nextErrors = validate(form, askPhone, rt);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) {
      setFormError(cpt.fixErrors);
      focusFirst(nextErrors);
      return;
    }
    const patch = {
      birth_date: form.birthDate,
      education_level: 'school',
      grade: Number(form.grade),
      course: null,
      school_or_university: form.school.trim().replace(/\s+/g, ' '),
      preferred_role: form.role || null,
    };
    if (askPhone) patch.phone = normalizePhone(form.phone);

    setSaving(true);
    let error = null;
    try {
      ({ error } = await supabase.from('profiles').update(patch).eq('id', userId).select('id').single());
    } catch {
      error = { code: 'network' };
    }
    setSaving(false);
    if (error) {
      const code = String(error.message || '').trim();
      const field = DB_FIELD_ERRORS[code];
      if (field) {
        setErrors({ [field]: ct.errors[code] });
        focusFirst({ [field]: true });
      }
      setFormError(field ? cpt.fixErrors : errorText(ct, error));
      return;
    }
    onSaved?.();
  };

  const fieldError = (name) =>
    errors[name] ? (
      <span id={`complete-${name}-error`} className="qt-portal-field-error">
        <AlertCircle size={15} aria-hidden="true" />
        <span>{errors[name]}</span>
      </span>
    ) : null;
  const errorProps = (name) => ({
    'aria-invalid': Boolean(errors[name]),
    'aria-describedby': errors[name] ? `complete-${name}-error` : undefined,
  });

  return (
    <article className="qt-elevated-card qt-complete-card" aria-labelledby="complete-profile-title">
      <div className="qt-next-step-kicker">
        <UserRoundPen size={16} aria-hidden="true" />
        <span>{cpt.kicker}</span>
      </div>
      <h2 id="complete-profile-title" className="qt-portal-next-title">
        {cpt.title}
      </h2>
      <p className="qt-small-muted">{cpt.desc}</p>

      <form className="qt-complete-form" onSubmit={submit} noValidate>
        <div className="qt-field">
          <label htmlFor="complete-birthDate">{rt.fields.birthDate.label}</label>
          <input
            id="complete-birthDate"
            type="date"
            min={BIRTH_DATE_BOUNDS.min}
            max={BIRTH_DATE_BOUNDS.max}
            value={form.birthDate}
            onChange={(e) => setField('birthDate', e.target.value)}
            {...errorProps('birthDate')}
          />
          {fieldError('birthDate')}
        </div>

        <div className="qt-field">
          <label htmlFor="complete-grade">{rt.fields.grade.label}</label>
          <select id="complete-grade" value={form.grade} onChange={(e) => setField('grade', e.target.value)} {...errorProps('grade')}>
            <option value="">{rt.fields.grade.placeholder}</option>
            {GRADES.map((grade) => (
              <option key={grade} value={grade}>
                {rt.fields.grade.options[grade]}
              </option>
            ))}
          </select>
          {fieldError('grade')}
        </div>

        <div className="qt-field">
          <label htmlFor="complete-school">{rt.fields.school.label}</label>
          <input
            id="complete-school"
            type="text"
            value={form.school}
            maxLength={LIMITS.school.max + 20}
            placeholder={rt.fields.school.placeholder}
            autoComplete="organization"
            onChange={(e) => setField('school', e.target.value)}
            {...errorProps('school')}
          />
          {fieldError('school')}
        </div>

        {askPhone && (
          <div className="qt-field">
            <label htmlFor="complete-phone">{rt.fields.phone.label}</label>
            <input
              id="complete-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              value={form.phone}
              maxLength={24}
              placeholder={rt.fields.phone.placeholder}
              onChange={(e) => setField('phone', e.target.value)}
              {...errorProps('phone')}
            />
            <span className="qt-field-hint">{rt.fields.phone.hint}</span>
            {fieldError('phone')}
          </div>
        )}

        <div className="qt-field">
          <label htmlFor="complete-role">
            {rt.fields.role.label} <span className="qt-field-optional">({ct.common.optional})</span>
          </label>
          <select id="complete-role" value={form.role} onChange={(e) => setField('role', e.target.value)}>
            <option value="">{rt.fields.role.none}</option>
            {ROLES.map((role) => (
              <option key={role} value={role}>
                {rt.fields.role[role]}
              </option>
            ))}
          </select>
        </div>

        {formError && (
          <div className="qt-alert qt-alert-error qt-complete-wide" role="alert">
            <AlertCircle size={18} aria-hidden="true" />
            <span>{formError}</span>
          </div>
        )}

        <div className="qt-form-actions qt-complete-wide">
          <button type="submit" className="qt-regbtn qt-regbtn-sm" disabled={saving}>
            {saving ? ct.common.saving : cpt.save}
          </button>
        </div>
      </form>
    </article>
  );
}
