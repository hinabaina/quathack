import { useEffect } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { communityText } from '../i18n/community';
import { cleanPath } from '../lib/cleanPath';
import '../styles/portal.css';

export default function NotFoundPage() {
  const { pathname, search, hash } = useLocation();
  const cleaned = cleanPath(pathname);
  if (cleaned !== pathname) return <Navigate to={{ pathname: cleaned, search, hash }} replace />;
  return <NotFound />;
}

function NotFound() {
  const { language } = useLanguage();
  useDocumentTitle('notFound');
  const ct = communityText[language] || communityText.ru;

  // The static host answers 200 for every path, so tell search engines not to index this page.
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex';
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);

  return (
    <section className="qt-page qt-portal-shell">
      <div className="qt-container">
        <div className="qt-portal-head">
          <div>
            <div className="qt-card-tag">404</div>
            <h1 className="qt-portal-h1">{ct.common.notFoundTitle}</h1>
            <p className="qt-portal-sub">{ct.common.notFoundDesc}</p>
          </div>
        </div>
        <Link to="/" className="qt-btn qt-btn-primary">
          <ArrowLeft size={18} aria-hidden="true" />
          <span>{ct.common.goHome}</span>
        </Link>
      </div>
    </section>
  );
}
