import {
  FEE_FREE_UNTIL,
  REGISTRATION_CLOSES_AT,
  REGISTRATION_OPENS_AT,
} from '../shared/registration.js';

// QUATATHON 2027 configuration
export const CONFIG = {
  TELEGRAM_URL: 'https://t.me/+DsUe8W1OHXszZjgy',
  INSTAGRAM_URL: 'https://www.instagram.com/quatathon/',

  // The AI chat service on Render is suspended; set to true to show the chat button again.
  CHAT_ENABLED: false,

  // Partner brands confirmed for QUATATHON 2027
  PARTNERS: ['DEVS.KZ', 'Turan SAT', 'TAKSIM', 'Vinterio', 'Wokpoint'],

  // Organizing team shown in the Team section (roles are kept in English in every language).
  ORGANIZERS: [
    { name: { ru: 'Ислам', kz: 'Ислам', en: 'Islam' }, role: 'Head of Organization' },
    { name: { ru: 'Чингиз', kz: 'Чингиз', en: 'Chingiz' }, role: 'Head of Product & Tech' },
    { name: { ru: 'Рус', kz: 'Рус', en: 'Rus' }, role: 'Head of Operations' },
    { name: { ru: 'Муслима', kz: 'Муслима', en: 'Muslima' }, role: 'Head of Marketing & Media' },
    { name: { ru: 'Хасен', kz: 'Хасен', en: 'Khasen' }, role: 'Head of Partnerships' },
    { name: { ru: 'Мирас', kz: 'Мирас', en: 'Miras' }, role: 'Head of Access & Event Production' },
  ],

  // Контакты организаторов
  CONTACTS: [
    {
      name: {
        ru: 'Космухамбетов Рустэм',
        kz: 'Қосмұхамбетов Рустэм',
        en: 'Rustem Kosmukhambetov',
      },
      email: 'rustem19.02.09@gmail.com',
      phoneDisplay: '8 705 974 33 52',
      phoneHref: 'tel:+77059743352',
      whatsappHref: 'https://wa.me/77059743352',
    },
    {
      name: {
        ru: 'Өмірәлі Әмірхан',
        kz: 'Өмірәлі Әмірхан',
        en: 'Amirkhan Omirali',
      },
      email: '1amir1top1@gmail.com',
      phoneDisplay: '8 708 471 08 15',
      phoneHref: 'tel:+77084710815',
      whatsappHref: 'https://wa.me/77084710815',
    },
    {
      name: {
        ru: 'Байна Чингиз',
        kz: 'Байна Чингиз',
        en: 'Chingiz Baina',
      },
      email: 'chingizbaina@gmail.com',
      phoneDisplay: '8 775 165 39 80',
      phoneHref: 'tel:+77751653980',
      whatsappHref: 'https://wa.me/77751653980',
    },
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
    { start: '2026-12-26T00:00:00+05:00', end: '2026-12-28T23:59:59+05:00' },
    { start: '2026-12-29T00:00:00+05:00', end: '2027-01-05T23:59:59+05:00' },
    { start: '2027-01-06T00:00:00+05:00', end: '2027-01-06T23:59:59+05:00' },
  ],

  // Online stage submission deadline (UTC+5)
  SUBMISSION_DEADLINE_ISO: '2026-12-28T23:59:59+05:00',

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
