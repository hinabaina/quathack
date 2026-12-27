import { Suspense, lazy, useEffect, useRef } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import Header from './components/Header';
import Hero from './components/Hero';
import About from './components/About';
import Schedule from './components/Schedule';
import Participants from './components/Participants';
import Cases from './components/Cases';
import Criteria from './components/Criteria';
import Prizes from './components/Prizes';
import Team from './components/Team';
import FAQ from './components/FAQ';
import RegistrationSection from './components/RegistrationSection';
import Contacts from './components/Contacts';
import Footer from './components/Footer';
import LightningDivider from './components/LightningDivider';
import ChatBotLauncher from './components/ChatBotLauncher';
import { CONFIG } from './config';
import { LanguageProvider, useLanguage } from './context/LanguageContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { useDocumentTitle } from './hooks/useDocumentTitle';
import { anchorId } from './lib/anchor';

const LoginPage = lazy(() => import('./pages/LoginPage'));
const ResetPasswordPage = lazy(() => import('./pages/ResetPasswordPage'));
const JoinPage = lazy(() => import('./pages/JoinPage'));
const CabinetPage = lazy(() => import('./pages/CabinetPage'));
const CasesPage = lazy(() => import('./pages/CasesPage'));
const SubmitPage = lazy(() => import('./pages/SubmitPage'));
const AdminPage = lazy(() => import('./pages/AdminPage'));
const PeoplePage = lazy(() => import('./pages/PeoplePage'));
const PersonPage = lazy(() => import('./pages/PersonPage'));
const TeamsPage = lazy(() => import('./pages/TeamsPage'));
const TeamPage = lazy(() => import('./pages/TeamPage'));
const ProfilePage = lazy(() => import('./pages/ProfilePage'));
const RulesPage = lazy(() => import('./pages/RulesPage'));
const JudgePage = lazy(() => import('./pages/JudgePage'));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'));

function HomePage() {
  useDocumentTitle('home');
  return (
    <>
      <Hero />
      <LightningDivider />
      <About />
      <Schedule />
      <Participants />
      <Cases />
      <Criteria />
      <Prizes />
      <Team />
      <FAQ />
      <LightningDivider />
      <RegistrationSection />
      <Contacts />
    </>
  );
}

function ScrollHandler() {
  const { pathname, hash } = useLocation();

  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    // Supabase auth links put "#access_token=…&type=recovery" or "#error=…" into the fragment;
    // supabase-js reads those, so only plain anchor ids are looked up here.
    const id = anchorId(hash);
    if (id) {
      const target = document.getElementById(id);
      if (target) {
        target.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth' });
        return;
      }
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [pathname, hash]);

  useEffect(() => {
    const handleAnchorClick = (event) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      const link = event.target?.closest?.('a[href^="#"]');
      if (!link) return;
      const href = link.getAttribute('href');
      if (!href || href === '#') return;
      const target = document.getElementById(href.slice(1));
      if (!target) return;
      event.preventDefault();
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      target.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth' });
      if (window.location.hash !== href) {
        window.history.pushState(null, '', href);
      }
    };
    document.addEventListener('click', handleAnchorClick);
    return () => document.removeEventListener('click', handleAnchorClick);
  }, []);

  return null;
}

// A password recovery link may land on any page (Supabase falls back to the Site URL when the
// redirect address is not allowed). The fragment is kept so supabase-js can still read the session.
function RecoveryRedirect() {
  const { passwordRecovery } = useAuth();
  const { pathname, hash } = useLocation();
  if (!passwordRecovery || pathname === '/reset-password') return null;
  return <Navigate to={{ pathname: '/reset-password', hash }} replace />;
}

function PageFallback() {
  return (
    <section className="qt-page">
      <div className="qt-container">
        <div className="qt-empty-state">
          <p>...</p>
        </div>
      </div>
    </section>
  );
}

function SkipLink() {
  const { t } = useLanguage();
  return (
    <a
      href="#main-content"
      className="qt-skip-link"
      onClick={() => {
        document.getElementById('main-content')?.focus();
      }}
    >
      {t.nav.skipToContent}
    </a>
  );
}

function AppShell() {
  const { language } = useLanguage();
  const { pathname } = useLocation();
  const prevLangRef = useRef(language);
  const mainRef = useRef(null);

  useEffect(() => {
    if (prevLangRef.current === language) return undefined;
    prevLangRef.current = language;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined;
    const el = mainRef.current;
    if (!el) return undefined;
    el.classList.remove('is-lang-fading');
    // Restart single-shot opacity crossfade without unmounting form/section state
    void el.offsetWidth;
    el.classList.add('is-lang-fading');
    const id = window.setTimeout(() => el.classList.remove('is-lang-fading'), 240);
    return () => window.clearTimeout(id);
  }, [language]);

  return (
    <div className="qt-app">
      <SkipLink />
      <Header />
      <main id="main-content" ref={mainRef} tabIndex={-1} className="qt-main-stage">
        <div key={pathname} className="qt-route-view">
          <Suspense fallback={<PageFallback />}>
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/login" element={<LoginPage />} />
              <Route path="/reset-password" element={<ResetPasswordPage />} />
              <Route path="/register" element={<Navigate to="/#register" replace />} />
              <Route path="/join/:code" element={<JoinPage />} />
              <Route path="/lobby" element={<Navigate to="/teams" replace />} />
              <Route path="/people" element={<PeoplePage />} />
              <Route path="/people/:id" element={<PersonPage />} />
              <Route path="/teams" element={<TeamsPage />} />
              <Route path="/teams/:id" element={<TeamPage />} />
              <Route path="/profile" element={<ProfilePage />} />
              <Route path="/rules" element={<RulesPage />} />
              <Route path="/judge" element={<JudgePage />} />
              <Route path="/cabinet" element={<CabinetPage />} />
              <Route path="/cabinet/cases" element={<CasesPage />} />
              <Route path="/cabinet/cases/:id" element={<CasesPage />} />
              <Route path="/cabinet/submit" element={<SubmitPage />} />
              <Route path="/admin" element={<AdminPage />} />
              <Route path="*" element={<NotFoundPage />} />
            </Routes>
          </Suspense>
        </div>
      </main>
      <Footer />
      {CONFIG.CHAT_ENABLED && <ChatBotLauncher />}
    </div>
  );
}

export default function App() {
  return (
    <LanguageProvider>
      <AuthProvider>
        <BrowserRouter>
          <ScrollHandler />
          <RecoveryRedirect />
          <AppShell />
        </BrowserRouter>
      </AuthProvider>
    </LanguageProvider>
  );
}
