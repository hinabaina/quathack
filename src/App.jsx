import { Suspense, lazy, useEffect } from 'react';
import { BrowserRouter, Route, Routes, useLocation } from 'react-router-dom';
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
import { LanguageProvider, useLanguage } from './context/LanguageContext';
import { AuthProvider } from './context/AuthContext';

const LoginPage = lazy(() => import('./pages/LoginPage'));
const RegisterPage = lazy(() => import('./pages/RegisterPage'));
const LobbyPage = lazy(() => import('./pages/LobbyPage'));
const CabinetPage = lazy(() => import('./pages/CabinetPage'));
const SubmitPage = lazy(() => import('./pages/SubmitPage'));
const AdminPage = lazy(() => import('./pages/AdminPage'));

function HomePage() {
  return (
    <>
      <Hero />
      <LightningDivider />
      <About />
      <Schedule />
      <LightningDivider variant="tinted" />
      <Participants />
      <Cases />
      <LightningDivider variant="tinted" />
      <Criteria />
      <Prizes />
      <LightningDivider variant="tinted" />
      <Team />
      <FAQ />
      <LightningDivider variant="tinted" />
      <RegistrationSection />
      <Contacts />
    </>
  );
}

function ScrollHandler() {
  const { pathname, hash } = useLocation();

  useEffect(() => {
    if (hash) {
      const target = document.querySelector(hash);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth' });
        return;
      }
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [pathname, hash]);

  return null;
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

export default function App() {
  return (
    <LanguageProvider>
      <AuthProvider>
        <BrowserRouter>
          <ScrollHandler />
          <div className="qt-app">
            <SkipLink />
            <Header />
            <main id="main-content" tabIndex={-1}>
              <Suspense fallback={<PageFallback />}>
                <Routes>
                  <Route path="/" element={<HomePage />} />
                  <Route path="/login" element={<LoginPage />} />
                  <Route path="/register" element={<RegisterPage />} />
                  <Route path="/lobby" element={<LobbyPage />} />
                  <Route path="/cabinet" element={<CabinetPage />} />
                  <Route path="/cabinet/submit" element={<SubmitPage />} />
                  <Route path="/admin" element={<AdminPage />} />
                  <Route path="*" element={<HomePage />} />
                </Routes>
              </Suspense>
            </main>
            <Footer />
            <ChatBotLauncher />
          </div>
        </BrowserRouter>
      </AuthProvider>
    </LanguageProvider>
  );
}
