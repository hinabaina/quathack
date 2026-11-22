import { useEffect, useState } from 'react';
import { translations } from '../translations';
import { LanguageContext } from '../hooks/useLanguage';

// eslint-disable-next-line react/only-export-components -- keep existing page imports working
export { useLanguage } from '../hooks/useLanguage';

export function LanguageProvider({ children }) {
  const [language, setLanguageState] = useState(() => {
    try {
      const saved = localStorage.getItem('quathack_lang');
      if (saved && (saved === 'kz' || saved === 'ru' || saved === 'en')) {
        return saved;
      }
    } catch {
      // ignore storage access errors
    }
    return 'ru';
  });

  const setLanguage = (lang) => {
    if (lang === 'kz' || lang === 'ru' || lang === 'en') {
      setLanguageState(lang);
      try {
        localStorage.setItem('quathack_lang', lang);
      } catch {
        // ignore storage access errors
      }
    }
  };

  useEffect(() => {
    document.documentElement.lang = language === 'kz' ? 'kk' : language;
  }, [language]);

  const t = translations[language] || translations.ru;

  return (
    <LanguageContext.Provider value={{ language, setLanguage, t }}>
      {children}
    </LanguageContext.Provider>
  );
}
