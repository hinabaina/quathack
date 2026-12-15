import { useMemo } from 'react';
import { useLanguage } from './useLanguage';
import { portalText } from '../i18n/portal';

// Same as useLanguage(), with t.portal completed by the portal-only texts from i18n/portal.js
// (translations.js keeps only what the landing page needs).
export function usePortalLanguage() {
  const context = useLanguage();
  const { t, language } = context;
  const merged = useMemo(() => {
    const base = t.portal || {};
    const extra = portalText[language] || portalText.ru;
    const portal = { ...base };
    for (const [section, texts] of Object.entries(extra)) portal[section] = { ...base[section], ...texts };
    return { ...t, portal };
  }, [t, language]);
  return { ...context, t: merged };
}
