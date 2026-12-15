// Registration rules shared by the browser form, the portal and the tests.
// The same limits are enforced again inside Supabase (supabase/migrations/*registration*.sql).

// QUATATHON 2027. The database keeps its own copy of the window in public.registration_settings.
export const REGISTRATION_OPENS_AT = '2026-12-14T00:00:00+05:00';
export const REGISTRATION_CLOSES_AT = '2026-12-25T23:59:59+05:00';
// Eligibility: age 13–18 on the first day of the online stage; school (grade 7–12),
// college or university (course 1–4).
export const AGE_REFERENCE_DATE = '2026-12-26';
export const MIN_AGE = 13;
export const MAX_AGE = 18;
export const EDUCATION_LEVELS = ['school', 'college', 'university'];
export const GRADES = [7, 8, 9, 10, 11, 12];
export const COURSES = [1, 2, 3, 4];

// captain: creates a team in the cabinet; member: joins a team by its ID; solo: looks for a team.
export const PARTICIPATION = ['captain', 'member', 'solo'];
export const ROLES = ['backend', 'frontend', 'ml', 'design', 'pm'];

export const LIMITS = {
  fullName: { min: 2, max: 80 },
  email: { max: 254 },
  password: { min: 8, max: 72 },
  school: { min: 2, max: 120 },
};

// Error codes returned per field. The form maps them to translated messages.
export const ERROR_CODES = [
  'required',
  'too_short',
  'too_long',
  'invalid',
  'weak_password',
  'too_young',
  'too_old',
  'consent_required',
];

const NAME_RE = /^\p{L}[\p{L}\p{M}' .-]*$/u;
const SCHOOL_RE = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}' .,"«»№#()/-]*$/u;
const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function cleanText(value) {
  if (typeof value !== 'string') return '';
  // Remove control characters and collapse runs of whitespace.
  // oxlint-disable-next-line no-control-regex -- matching control characters is the point here
  return value.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function normalizeEmail(value) {
  return cleanText(value).toLowerCase();
}

// Kazakhstan mobile/landline numbers: +7XXXXXXXXXX, 8XXXXXXXXXX or 7XXXXXXXXXX with any spaces,
// dashes or brackets. Returns the number as +7XXXXXXXXXX, or null when it is not valid.
export function normalizePhone(value) {
  if (typeof value !== 'string') return null;
  const digits = value.replace(/[\s()-]/g, '');
  const match = /^(?:\+7|8|7)(\d{10})$/.exec(digits);
  return match ? `+7${match[1]}` : null;
}

// Returns full years between birthDate and AGE_REFERENCE_DATE, or null for an invalid date.
export function ageOnReferenceDate(birthDate) {
  const match = DATE_RE.exec(typeof birthDate === 'string' ? birthDate.trim() : '');
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }
  const [refYear, refMonth, refDay] = AGE_REFERENCE_DATE.split('-').map(Number);
  let age = refYear - year;
  if (refMonth < month || (refMonth === month && refDay < day)) age -= 1;
  return age;
}

// Registration window state for a moment in time: 'upcoming' | 'open' | 'closed'.
// opensAt/closesAt come from registration_settings when loaded; the constants are the fallback.
export function registrationState(nowMs = Date.now(), opensAt = REGISTRATION_OPENS_AT, closesAt = REGISTRATION_CLOSES_AT) {
  if (nowMs < Date.parse(opensAt || REGISTRATION_OPENS_AT)) return 'upcoming';
  if (nowMs > Date.parse(closesAt || REGISTRATION_CLOSES_AT)) return 'closed';
  return 'open';
}

// Password rules for sign-up and password change: 8–72 bytes with at least one letter and one digit.
// Returns an ERROR_CODES entry or null.
export function passwordError(password) {
  if (typeof password !== 'string' || !password) return 'required';
  if (password.length < LIMITS.password.min) return 'too_short';
  if (new TextEncoder().encode(password).length > LIMITS.password.max) return 'too_long';
  if (!/\p{L}/u.test(password) || !/\d/.test(password)) return 'weak_password';
  return null;
}

/**
 * Validates raw form input.
 * @returns {{ ok: boolean, data: object|null, errors: Record<string, string> }}
 *   data holds normalized values when ok is true; errors maps field name to an ERROR_CODES entry.
 */
export function validateRegistration(input) {
  const raw = input && typeof input === 'object' ? input : {};
  const errors = {};

  const fullName = cleanText(raw.fullName);
  if (!fullName) errors.fullName = 'required';
  else if (fullName.length < LIMITS.fullName.min) errors.fullName = 'too_short';
  else if (fullName.length > LIMITS.fullName.max) errors.fullName = 'too_long';
  else if (!NAME_RE.test(fullName)) errors.fullName = 'invalid';

  const email = normalizeEmail(raw.email);
  if (!email) errors.email = 'required';
  else if (email.length > LIMITS.email.max) errors.email = 'too_long';
  else if (!EMAIL_RE.test(email)) errors.email = 'invalid';

  const password = typeof raw.password === 'string' ? raw.password : '';
  const passwordCode = passwordError(password);
  if (passwordCode) errors.password = passwordCode;

  const phoneRaw = typeof raw.phone === 'string' ? raw.phone.trim() : '';
  const phone = normalizePhone(phoneRaw);
  if (!phoneRaw) errors.phone = 'required';
  else if (!phone) errors.phone = 'invalid';

  const school = cleanText(raw.school);
  if (!school) errors.school = 'required';
  else if (school.length < LIMITS.school.min) errors.school = 'too_short';
  else if (school.length > LIMITS.school.max) errors.school = 'too_long';
  else if (!SCHOOL_RE.test(school)) errors.school = 'invalid';

  const birthDate = typeof raw.birthDate === 'string' ? raw.birthDate.trim() : '';
  const age = ageOnReferenceDate(birthDate);
  if (!birthDate) errors.birthDate = 'required';
  else if (age === null) errors.birthDate = 'invalid';
  else if (age < MIN_AGE) errors.birthDate = 'too_young';
  else if (age > MAX_AGE) errors.birthDate = 'too_old';

  // Forms written before the education level existed send only a grade: treat them as school.
  const educationLevel = raw.educationLevel || 'school';
  if (!EDUCATION_LEVELS.includes(educationLevel)) errors.educationLevel = 'invalid';
  const isEmpty = (value) => value === undefined || value === null || value === '';
  let grade = null;
  let course = null;
  if (educationLevel === 'school') {
    grade = Number(raw.grade);
    if (isEmpty(raw.grade)) errors.grade = 'required';
    else if (!GRADES.includes(grade)) errors.grade = 'invalid';
  } else if (EDUCATION_LEVELS.includes(educationLevel)) {
    course = Number(raw.course);
    if (isEmpty(raw.course)) errors.course = 'required';
    else if (!COURSES.includes(course)) errors.course = 'invalid';
  }

  const participation = raw.participation;
  if (!participation) errors.participation = 'required';
  else if (!PARTICIPATION.includes(participation)) errors.participation = 'invalid';

  // The role in the team is optional; when given it must be one of ROLES.
  const role = raw.role || null;
  if (role !== null && !ROLES.includes(role)) errors.role = 'invalid';

  if (raw.consent !== true) errors.consent = 'consent_required';

  if (Object.keys(errors).length > 0) return { ok: false, data: null, errors };

  return {
    ok: true,
    errors: {},
    data: {
      fullName, email, password, phone, school, birthDate, educationLevel, grade, course, participation, role,
      consent: true,
    },
  };
}

// Supabase user metadata written at sign-up; the database trigger copies it into public.profiles.
export function toSignUpMetadata(data, lang = 'ru') {
  return {
    full_name: data.fullName,
    birth_date: data.birthDate,
    phone: data.phone,
    school_or_university: data.school,
    education_level: data.educationLevel || 'school',
    grade: data.grade ?? null,
    course: data.course ?? null,
    participation: data.participation,
    preferred_role: data.role || null,
    consent_at: new Date().toISOString(),
    registration_lang: ['ru', 'kz', 'en'].includes(lang) ? lang : 'ru',
  };
}

// Team fee (QUATATHON 2027): one Kaspi transfer per team, receipt uploaded by the captain.
// Teams created up to FEE_FREE_UNTIL (early registration, through 18 December) do not pay.
// Mirrors team_fee_kzt and fee_free_until in public.registration_settings.
export const TEAM_FEE_KZT = 3000;
export const FEE_FREE_UNTIL = '2026-12-18T23:59:59+05:00';
export const KASPI_RECIPIENT = { name: 'Өмірәлі Әмірхан', phoneDisplay: '+7 708 471 08 15', phone: '+77084710815' };
export const teamNeedsFee = (teamCreatedAtIso, feeFreeUntil = FEE_FREE_UNTIL) =>
  Date.parse(teamCreatedAtIso) > Date.parse(feeFreeUntil || FEE_FREE_UNTIL);
