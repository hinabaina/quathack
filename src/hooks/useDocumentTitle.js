import { useEffect } from 'react';
import { useLanguage } from './useLanguage';

const SITE = 'QUATATHON 2027';

// Tab titles per route. Pages about one team or person pass its name; until it loads,
// the title of the matching catalog is shown.
const TITLES = {
  ru: {
    home: 'QUATATHON 2027 — республиканский AI-хакатон',
    rules: 'Положение',
    login: 'Вход',
    resetPassword: 'Новый пароль',
    cabinet: 'Кабинет',
    cases: 'Кейсы',
    submit: 'Сдача проекта',
    people: 'Участники',
    person: 'Участники',
    teams: 'Команды',
    team: 'Команды',
    profile: 'Профиль',
    judge: 'Жюри',
    admin: 'Админка',
    notFound: 'Страница не найдена',
  },
  kz: {
    home: 'QUATATHON 2027 — республикалық AI-хакатон',
    rules: 'Ереже',
    login: 'Кіру',
    resetPassword: 'Жаңа құпиясөз',
    cabinet: 'Кабинет',
    cases: 'Кейстер',
    submit: 'Жобаны тапсыру',
    people: 'Қатысушылар',
    person: 'Қатысушылар',
    teams: 'Командалар',
    team: 'Командалар',
    profile: 'Профиль',
    judge: 'Қазылар',
    admin: 'Әкімші панелі',
    notFound: 'Бет табылмады',
  },
  en: {
    home: 'QUATATHON 2027 — nationwide AI hackathon',
    rules: 'Regulations',
    login: 'Sign in',
    resetPassword: 'New password',
    cabinet: 'Cabinet',
    cases: 'Cases',
    submit: 'Project submission',
    people: 'Participants',
    person: 'Participants',
    teams: 'Teams',
    team: 'Teams',
    profile: 'Profile',
    judge: 'Jury',
    admin: 'Admin',
    notFound: 'Page not found',
  },
};

const DESCRIPTIONS = {
  ru: 'QUATATHON 2027 — республиканский AI-хакатон для школьников 7–12 классов со всего Казахстана. Онлайн-этап 26–28 декабря 2026, финал 6 января 2027 в Актобе. Призовой фонд 850 000 ₸. Ранняя регистрация бесплатно до 18 декабря.',
  kz: 'QUATATHON 2027 — бүкіл Қазақстандағы 7–12-сынып оқушыларына арналған республикалық AI-хакатон. Онлайн кезең 2026 жылғы 26–28 желтоқсан, финал 2027 жылғы 6 қаңтарда Ақтөбеде. Жүлде қоры 850 000 ₸. Ерте тіркелу 18 желтоқсанға дейін тегін.',
  en: 'QUATATHON 2027 is a nationwide AI hackathon for school students in grades 7–12 across Kazakhstan. Online stage 26–28 December 2026, final on 6 January 2027 in Aktobe. Prize pool 850 000 ₸. Early registration is free until 18 December.',
};

/**
 * Sets the localized tab title and meta description for the current page.
 * @param {keyof typeof TITLES.ru} page
 * @param {string} [name] team or person name for detail pages
 */
export function useDocumentTitle(page, name) {
  const { language } = useLanguage();

  useEffect(() => {
    const titles = TITLES[language] || TITLES.ru;
    const label = (typeof name === 'string' && name.trim()) || titles[page] || '';
    document.title = page === 'home' || !label ? titles.home : `${label} — ${SITE}`;
    const meta = document.querySelector('meta[name="description"]');
    if (meta) meta.setAttribute('content', DESCRIPTIONS[language] || DESCRIPTIONS.ru);
  }, [language, page, name]);
}
