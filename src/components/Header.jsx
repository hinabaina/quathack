import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Menu, X, Zap } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';

const navLinks = [
  { href: '#about', key: 'about' },
  { href: '#schedule', key: 'schedule' },
  { href: '#participants', key: 'participants' },
  { href: '#cases', key: 'cases' },
  { href: '#criteria', key: 'criteria' },
  { href: '#prizes', key: 'prizes' },
  { href: '#team', key: 'team' },
  { href: '#faq', key: 'faq' },
];

const observedSections = [
  '#top',
  ...navLinks.map((item) => item.href),
  '#register',
  '#contacts',
];

const languages = [
  { code: 'kz', label: 'ҚАЗ' },
  { code: 'ru', label: 'РУС' },
  { code: 'en', label: 'ENG' },
];

export default function Header() {
  const { language, setLanguage, t } = useLanguage();
  const { user, isAdmin } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const [menuOpen, setMenuOpen] = useState(false);
  const [activeHref, setActiveHref] = useState(() => location.hash || '');
  const menuBtnRef = useRef(null);

  const isHome = location.pathname === '/';

  useEffect(() => {
    if (!isHome) return undefined;

    const sections = observedSections
      .map((href) => document.querySelector(href))
      .filter(Boolean);

    if (!sections.length || typeof IntersectionObserver === 'undefined') return undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
        if (visible[0]?.target?.id) {
          const nextId = `#${visible[0].target.id}`;
          setActiveHref(nextId === '#top' ? '' : nextId);
        }
      },
      { rootMargin: '-25% 0px -55% 0px', threshold: [0, 0.2, 0.5] },
    );

    sections.forEach((section) => observer.observe(section));
    return () => observer.disconnect();
  }, [isHome]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
        menuBtnRef.current?.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [menuOpen]);

  const handleAnchorClick = (event, href) => {
    setMenuOpen(false);
    setActiveHref(href);
    if (!isHome) {
      event.preventDefault();
      navigate(`/${href}`);
    }
  };

  return (
    <>
      <header className="qt-header">
        <Link
          to="/"
          className="qt-brand"
          aria-label="QUATATHON 2026"
          onClick={() => {
            setMenuOpen(false);
            setActiveHref('');
          }}
        >
          <img src="/wordmark.png" alt="QUATATHON" width="857" height="183" />
        </Link>

        <nav className="qt-nav" aria-label="Main navigation">
          {navLinks.map(({ href, key }) => (
            <a
              key={key}
              href={isHome ? href : `/${href}`}
              className={isHome && activeHref === href ? 'is-active' : ''}
              aria-current={isHome && activeHref === href ? 'true' : undefined}
              onClick={(event) => handleAnchorClick(event, href)}
            >
              {t.nav[key]}
            </a>
          ))}
        </nav>

        <div className="qt-header-actions">
          <div className="qt-header-auth">
            {isAdmin && (
              <Link
                to="/admin"
                className={`qt-nav-pill ${location.pathname === '/admin' ? 'is-active' : ''}`}
              >
                {t.portal.nav.admin}
              </Link>
            )}
            {user ? (
              <Link
                to="/cabinet"
                className={`qt-nav-pill ${location.pathname.startsWith('/cabinet') ? 'is-active' : ''}`}
              >
                {t.portal.nav.cabinet}
              </Link>
            ) : (
              <Link
                to="/login"
                className={`qt-nav-pill ${location.pathname === '/login' ? 'is-active' : ''}`}
              >
                {t.portal.nav.login}
              </Link>
            )}
            <a
              href={isHome ? '#register' : '/#register'}
              className="qt-nav-cta qt-btn-zap"
              onClick={(event) => handleAnchorClick(event, '#register')}
            >
              <Zap size={14} aria-hidden="true" />
              <span>{t.nav.register}</span>
            </a>
          </div>

          <div className="qt-lang-switch" role="group" aria-label={t.nav.language}>
            {languages.map(({ code, label }) => (
              <button
                key={code}
                type="button"
                onClick={() => setLanguage(code)}
                className={language === code ? 'is-active' : ''}
                aria-pressed={language === code}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            ref={menuBtnRef}
            type="button"
            className="qt-menu-btn"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-label={menuOpen ? t.nav.menuClose : t.nav.menuOpen}
            aria-expanded={menuOpen}
            aria-controls="qt-mobile-nav"
          >
            {menuOpen ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}
          </button>
        </div>
      </header>

      {menuOpen && (
        <nav id="qt-mobile-nav" className="qt-mobile-drawer" aria-label="Mobile navigation">
          {navLinks.map(({ href, key }) => (
            <a
              key={key}
              href={isHome ? href : `/${href}`}
              className={isHome && activeHref === href ? 'is-active' : ''}
              aria-current={isHome && activeHref === href ? 'true' : undefined}
              onClick={(event) => handleAnchorClick(event, href)}
            >
              {t.nav[key]}
            </a>
          ))}

          <div className="qt-mobile-divider" />

          <div className="qt-mobile-portal-links">
            <a
              href={isHome ? '#register' : '/#register'}
              className="qt-mobile-cta qt-btn-zap"
              onClick={(event) => handleAnchorClick(event, '#register')}
            >
              <Zap size={16} aria-hidden="true" />
              <span>{t.nav.register}</span>
            </a>
            {user ? (
              <Link to="/cabinet" onClick={() => setMenuOpen(false)}>
                {t.portal.nav.cabinet}
              </Link>
            ) : (
              <Link to="/login" onClick={() => setMenuOpen(false)}>
                {t.portal.nav.login}
              </Link>
            )}
            <Link to="/lobby" onClick={() => setMenuOpen(false)}>
              {t.portal.nav.lobby}
            </Link>
            {isAdmin && (
              <Link to="/admin" onClick={() => setMenuOpen(false)}>
                {t.portal.nav.admin}
              </Link>
            )}
          </div>
        </nav>
      )}
    </>
  );
}
