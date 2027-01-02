// Registration rules shared by the browser form, the portal and the tests.
// The same limits are enforced again inside Supabase (supabase/migrations/*registration*.sql).

// QUATATHON 2027. The database keeps its own copy of the window in public.registration_settings.
export const REGISTRATION_OPENS_AT = '2026-12-14T00:00:00+05:00';
// New teams are accepted until this moment (registration_settings.teams_close_at).
export const REGISTRATION_CLOSES_AT = '2026-12-26T23:59:59+05:00';
// Accounts and joining or leaving existing teams (registration_settings.closes_at).
export const ROSTER_CLOSES_AT = '2026-12-29T23:59:59+05:00';
// Eligibility: school students in grades 7–12. The date of birth is only a sanity check
// (age 8–25 on 26 December 2026), not an admission rule.
// Profiles created before this rule may still hold education_level 'college' or 'university'
// with a course; they are displayed as they are, but new sign-ups are school only.
export const AGE_REFERENCE_DATE = '2026-12-26';
export const MIN_AGE = 8;
export const MAX_AGE = 25;
export const GRADES = [7, 8, 9, 10, 11, 12];

export const BIRTH_DATE_BOUNDS = (() => {
  const [refYear, refMonth, refDay] = AGE_REFERENCE_DATE.split('-').map(Number);
  const minYear = refYear - MAX_AGE - 1;
  const maxYear = refYear - MIN_AGE;
  const pad = (n) => String(n).padStart(2, '0');
  const max = `${maxYear}-${pad(refMonth)}-${pad(refDay)}`;
  const minD = new Date(Date.UTC(minYear, refMonth - 1, refDay + 1));
  const min = minD.toISOString().slice(0, 10);
  return { min, max };
})();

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
  'education_not_allowed',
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
export function registrationState(nowMs = Date.now(), opensAt = REGISTRATION_OPENS_AT, closesAt = ROSTER_CLOSES_AT) {
  if (nowMs < Date.parse(opensAt || REGISTRATION_OPENS_AT)) return 'upcoming';
  if (nowMs > Date.parse(closesAt || ROSTER_CLOSES_AT)) return 'closed';
  return 'open';
}

export const teamCreationClosed = (teamsCloseAt = REGISTRATION_CLOSES_AT, nowMs = Date.now()) => nowMs > Date.parse(teamsCloseAt || REGISTRATION_CLOSES_AT);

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

  // Only school students take part: the grade is required and must be 7–12.
  const grade = Number(raw.grade);
  if (raw.educationLevel != null && raw.educationLevel !== 'school') errors.grade = 'education_not_allowed';
  else if (raw.grade === undefined || raw.grade === null || raw.grade === '') errors.grade = 'required';
  else if (!GRADES.includes(grade)) errors.grade = 'invalid';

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
      fullName, email, password, phone, school, birthDate, grade, participation, role,
      consent: true,
    },
  };
}

// Supabase user metadata written at sign-up; the database trigger copies it into public.profiles.
// inviteCode: the code of a finalist team; with it the server lets a new person in after the registration.
export function toSignUpMetadata(data, lang = 'ru', inviteCode = '') {
  return {
    ...(inviteCode && { invite_code: inviteCode }),
    full_name: data.fullName,
    birth_date: data.birthDate,
    phone: data.phone,
    school_or_university: data.school,
    education_level: 'school',
    grade: data.grade ?? null,
    course: null,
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
export const KASPI_RECIPIENT = { phoneDisplay: '+7 708 471 08 15', phone: '+77084710815', name: 'Әмірхан Ө.' };
export const teamNeedsFee = (teamCreatedAtIso, feeFreeUntil = FEE_FREE_UNTIL) =>
  Date.parse(teamCreatedAtIso) > Date.parse(feeFreeUntil || FEE_FREE_UNTIL);
