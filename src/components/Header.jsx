import Brand from './Brand';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { LayoutDashboard, Menu, Send, X, Zap } from 'lucide-react';
import { CONFIG } from '../config';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { navText } from '../i18n/nav';
import '../styles/header-social.css';

// Anchors point to sections of the home page; routes are portal pages.
const navLinks = [
  { href: '#about', key: 'about' },
  { href: '#schedule', key: 'schedule' },
  { to: '/rules', key: 'criteria' },
  { to: '/people', key: 'people' },
  { to: '/teams', key: 'teams', adminOnly: true },
  { href: '#faq', key: 'faq' },
];

const observedSections = [
  '#top',
  '#about',
  '#schedule',
  '#participants',
  '#cases',
  '#criteria',
  '#prizes',
  '#team',
  '#faq',
  '#register',
  '#contacts',
];

function InstagramIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="2" width="20" height="20" rx="5" ry="5" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
    </svg>
  );
}

function SocialLinks({ ct, className }) {
  const links = [
    CONFIG.INSTAGRAM_URL && { href: CONFIG.INSTAGRAM_URL, label: ct.nav.instagram, icon: <InstagramIcon /> },
    CONFIG.TELEGRAM_URL && { href: CONFIG.TELEGRAM_URL, label: ct.nav.telegram, icon: <Send size={18} aria-hidden="true" /> },
  ].filter(Boolean);
  if (!links.length) return null;
  return (
    <div className={className} role="group" aria-label={ct.nav.social}>
      {links.map(({ href, label, icon }) => (
        <a key={href} href={href} target="_blank" rel="noopener noreferrer" aria-label={label} title={label}>
          {icon}
        </a>
      ))}
    </div>
  );
}

const languages = [
  { code: 'kz', label: 'ҚАЗ' },
  { code: 'ru', label: 'РУС' },
  { code: 'en', label: 'ENG' },
];

export default function Header() {
  const { language, setLanguage, t } = useLanguage();
  const { signedIn, isAdmin, profile } = useAuth();
  const canJudge = isAdmin || profile?.role === 'judge';
  // The team catalog is confidential: only organizers see it in the menu.
  const visibleLinks = navLinks.filter((item) => !item.adminOnly || isAdmin);
  const ct = { nav: navText[language] || navText.ru };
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

  const renderNavItem = ({ href, to, key }) => {
    if (to) {
      const active = location.pathname === to || location.pathname.startsWith(`${to}/`);
      return (
        <Link
          key={key}
          to={to}
          className={active ? 'is-active' : ''}
          aria-current={active ? 'page' : undefined}
          onClick={() => setMenuOpen(false)}
        >
          {ct.nav[key]}
        </Link>
      );
    }
    const active = isHome && activeHref === href;
    return (
      <a
        key={key}
        href={isHome ? href : `/${href}`}
        className={active ? 'is-active' : ''}
        aria-current={active ? 'true' : undefined}
        onClick={(event) => handleAnchorClick(event, href)}
      >
        {ct.nav[key]}
      </a>
    );
  };

  return (
    <>
      <header className="qt-header">
        <Link
          to="/"
          className="qt-brand"
          aria-label="QUATATHON 2027"
          onClick={() => {
            setMenuOpen(false);
            setActiveHref('');
          }}
        >
          <Brand />
        </Link>

        <nav className="qt-nav" aria-label={ct.nav.mainNav}>
          {visibleLinks.map((item) => renderNavItem(item))}
        </nav>

        <div className="qt-header-actions">
          <SocialLinks ct={ct} className="qt-header-social" />
          <div className="qt-header-auth">
            {canJudge && (
              <Link
                to="/judge"
                className={`qt-nav-pill ${location.pathname === '/judge' ? 'is-active' : ''}`}
              >
                {ct.nav.judge}
              </Link>
            )}
            {isAdmin && (
              <Link
                to="/admin"
                className={`qt-nav-pill ${location.pathname === '/admin' ? 'is-active' : ''}`}
              >
                {t.portal.nav.admin}
              </Link>
            )}
            {signedIn ? (
              <Link
                to="/profile"
                className={`qt-nav-pill ${location.pathname === '/profile' ? 'is-active' : ''}`}
              >
                {ct.nav.profile}
              </Link>
            ) : (
              <Link
                to="/login"
                className={`qt-nav-pill ${location.pathname === '/login' ? 'is-active' : ''}`}
              >
                {t.portal.nav.login}
              </Link>
            )}
            {/* A signed-in visitor is already registered: the call to action leads to the cabinet. */}
            {signedIn ? (
              <Link
                to="/cabinet"
                className="qt-nav-cta qt-btn-zap"
                aria-current={location.pathname.startsWith('/cabinet') ? 'page' : undefined}
              >
                <LayoutDashboard size={14} aria-hidden="true" />
                <span>{t.portal.nav.cabinet}</span>
              </Link>
            ) : (
              <a
                href={isHome ? '#register' : '/#register'}
                className="qt-nav-cta qt-btn-zap"
                onClick={(event) => handleAnchorClick(event, '#register')}
              >
                <Zap size={14} aria-hidden="true" />
                <span>{t.nav.register}</span>
              </a>
            )}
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
        <nav id="qt-mobile-nav" className="qt-mobile-drawer" aria-label={ct.nav.mobileNav}>
          {visibleLinks.map((item) => renderNavItem(item))}

          <div className="qt-mobile-divider" />

          <div className="qt-mobile-portal-links">
            {signedIn ? (
              <>
                <Link to="/cabinet" className="qt-mobile-cta qt-btn-zap" onClick={() => setMenuOpen(false)}>
                  <LayoutDashboard size={16} aria-hidden="true" />
                  <span>{t.portal.nav.cabinet}</span>
                </Link>
                <Link to="/profile" onClick={() => setMenuOpen(false)}>
                  {ct.nav.profile}
                </Link>
              </>
            ) : (
              <>
                <a
                  href={isHome ? '#register' : '/#register'}
                  className="qt-mobile-cta qt-btn-zap"
                  onClick={(event) => handleAnchorClick(event, '#register')}
                >
                  <Zap size={16} aria-hidden="true" />
                  <span>{t.nav.register}</span>
                </a>
                <Link to="/login" onClick={() => setMenuOpen(false)}>
                  {t.portal.nav.login}
                </Link>
              </>
            )}
            {canJudge && (
              <Link to="/judge" onClick={() => setMenuOpen(false)}>
                {ct.nav.judge}
              </Link>
            )}
            {isAdmin && (
              <Link to="/admin" onClick={() => setMenuOpen(false)}>
                {t.portal.nav.admin}
              </Link>
            )}
          </div>
          <SocialLinks ct={ct} className="qt-mobile-social" />
        </nav>
      )}
    </>
  );
}
