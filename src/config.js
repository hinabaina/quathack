import {
  FEE_FREE_UNTIL,
  REGISTRATION_CLOSES_AT,
  REGISTRATION_OPENS_AT,
} from '../shared/registration.js';

// QUATATHON 2027 configuration
export const CONFIG = {
  SITE_URL: 'https://quathack.onrender.com/',
  TELEGRAM_BOT_URL: '',
  TELEGRAM_URL: 'https://t.me/+DsUe8W1OHXszZjgy',
  INSTAGRAM_URL: 'https://www.instagram.com/quatathon/',

  // The AI chat service on Render is suspended; set to true to show the chat button again.
  CHAT_ENABLED: false,

  // Partner brands confirmed for QUATATHON 2027
  PARTNERS: [
    { name: 'Женімпаз-Н', logo: '/partners/zhenimpaz-n.webp' },
    { name: 'DEVS.KZ', logo: '/partners/devs-kz.webp' },
    { name: 'Nan and Bakes', logo: '/partners/nan-and-bakes.webp' },
    { name: 'Turan SAT', logo: '/partners/turan-sat.webp' },
    { name: 'Bolt M3 FTC', logo: '/partners/bolt-m3-ftc.webp' },
    { name: 'TAKSIM', logo: '/partners/taksim.webp' },
    { name: 'Vinterio', logo: '/partners/vinterio.webp' },
    { name: 'Wokpoint', logo: '/partners/wokpoint.webp' },
  ],

  // Key dates (UTC+5, Kazakhstan time)
  REG_OPEN_ISO: REGISTRATION_OPENS_AT,
  REG_CLOSE_ISO: REGISTRATION_CLOSES_AT,
  FEE_FREE_UNTIL_ISO: FEE_FREE_UNTIL,
  // The start time of the final is not announced yet, so the countdown targets the start of the day.
  FINAL_DATE_ISO: '2027-01-06T00:00:00+05:00',

  // Bounds of the schedule steps, in the order of translations.schedule.items (UTC+5).
  // Deadline steps cover their last day; when bounds overlap, the later step is highlighted.
  SCHEDULE_BOUNDS: [
    { start: REGISTRATION_OPENS_AT, end: FEE_FREE_UNTIL },
    { start: '2026-12-18T00:00:00+05:00', end: FEE_FREE_UNTIL },
    { start: '2026-12-19T00:00:00+05:00', end: REGISTRATION_CLOSES_AT },
    { start: '2026-12-25T00:00:00+05:00', end: REGISTRATION_CLOSES_AT },
    { start: '2026-12-27T00:00:00+05:00', end: '2026-12-29T23:59:59+05:00' },
    { start: '2026-12-30T00:00:00+05:00', end: '2027-01-05T23:59:59+05:00' },
    { start: '2027-01-06T00:00:00+05:00', end: '2027-01-06T23:59:59+05:00' },
  ],

  // Online stage submission deadline (UTC+5)
  SUBMISSION_DEADLINE_ISO: '2026-12-29T23:59:59+05:00',

  // Regulations page & downloadable PDF
  REGULATIONS_URL: '/rules',
  REGULATIONS_PDF_URL: '/docs/quatathon-2027-regulations-ru.pdf',
};

// deadlineIso is registration_settings.submission_deadline when loaded; the constant is the fallback.
export function isBeforeSubmissionDeadline(deadlineIso = CONFIG.SUBMISSION_DEADLINE_ISO, nowMs = Date.now()) {
  const deadlineMs = Date.parse(deadlineIso || CONFIG.SUBMISSION_DEADLINE_ISO);
  if (Number.isNaN(deadlineMs)) return false;
  return nowMs < deadlineMs;
}
