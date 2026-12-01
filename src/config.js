import { REGISTRATION_OPENS_AT, REGISTRATION_CLOSES_AT } from '../shared/registration.js';

// Конфигурация хакатона QUATATHON 2026
export const CONFIG = {
  // set the real channel URL before launch
  TELEGRAM_URL: '',

  // The AI chat service on Render is suspended; set to true to show the chat button again.
  CHAT_ENABLED: false,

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

  // Карты площадки финала (НИШ ЕМН г. Актобе)
  VENUE_2GIS_URL: 'https://2gis.kz/aktobe/search/НИШ',
  VENUE_YANDEX_URL: 'https://yandex.kz/maps/?text=НИШ%20Актобе',

  // Ключевые даты (UTC+5, время Казахстана)
  REG_OPEN_ISO: REGISTRATION_OPENS_AT,
  REG_CLOSE_ISO: REGISTRATION_CLOSES_AT,
  FINAL_DATE_ISO: '2026-12-12T09:00:00+05:00',

  // Границы этапов для определения активного шага в расписании (UTC+5)
  SCHEDULE_BOUNDS: [
    { start: REGISTRATION_OPENS_AT, end: REGISTRATION_CLOSES_AT },
    { start: '2026-12-01T00:00:00+05:00', end: '2026-12-01T23:59:59+05:00' },
    { start: '2026-12-01T00:00:00+05:00', end: '2026-12-07T23:59:59+05:00' },
    { start: '2026-12-08T00:00:00+05:00', end: '2026-12-08T23:59:59+05:00' },
    { start: '2026-12-08T00:00:00+05:00', end: '2026-12-09T18:00:00+05:00' },
    { start: '2026-12-12T00:00:00+05:00', end: '2026-12-12T23:59:59+05:00' },
  ],

  // Единая точка хранения дедлайна сдачи проектов (UTC+5).
  SUBMISSION_DEADLINE_ISO: '2026-12-07T23:59:59+05:00',

  // Неподтверждённые значения — отображаются через заглушки до финального утверждения
  PLACEHOLDERS: {
    PRIZES: '[ПРИЗЫ]',
    FEE: '[ВЗНОС]',
    SUBMISSION_DEADLINE: '[ДЕДЛАЙН_СДАЧИ]',
    SPONSOR: '[СПОНСОР]',
  },

  // Ссылка на раздел с условиями участия
  REGULATIONS_URL: '#participants',
};

export function isBeforeSubmissionDeadline(nowMs = Date.now()) {
  const deadlineMs = Date.parse(CONFIG.SUBMISSION_DEADLINE_ISO);
  if (Number.isNaN(deadlineMs)) return false;
  return nowMs < deadlineMs;
}
