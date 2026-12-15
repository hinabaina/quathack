import { Link } from 'react-router-dom';
import { ArrowUpRight, CheckSquare, LayoutDashboard, Send, UserSearch, Users, Zap } from 'lucide-react';
import { CONFIG } from '../config';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { useReveal } from '../hooks/useReveal';

export default function Participants() {
  const { t } = useLanguage();
  const { signedIn } = useAuth();
  const [layoutRef, layoutRevealed] = useReveal();

  return (
    <section id="participants" className="qt-section" aria-labelledby="participants-title">
      <div className="qt-container">
        <div className="qt-section-head">
          <p className="qt-eyebrow">{t.participants.eyebrow}</p>
          <h2 id="participants-title" className="qt-h2">{t.participants.title}</h2>
          <p className="qt-lead">{t.participants.subtitle}</p>
        </div>

        <div
          ref={layoutRef}
          className={`qt-participants-layout qt-reveal ${layoutRevealed ? 'is-revealed' : ''}`}
        >
          <ol className="qt-steps-grid">
            {t.participants.steps.map((text, idx) => (
              <li
                className="qt-step-card"
                key={text}
                style={{ '--reveal-delay': `${idx * 45}ms` }}
              >
                <span className="qt-step-num">{String(idx + 1).padStart(2, '0')}</span>
                <p>{text}</p>
              </li>
            ))}
          </ol>

          <div className="qt-participants-side">
            <div className="qt-elevated-card qt-brick-card">
              <div className="qt-card-head-row">
                <CheckSquare size={18} className="qt-accent-icon" aria-hidden="true" />
                <h3 className="qt-card-title">{t.participants.checklistTitle}</h3>
              </div>
              <p className="qt-card-meta">{t.participants.checklistNote}</p>

              <ol className="qt-submission-list">
                {t.participants.checklist.map((item, idx) => (
                  <li key={item.title}>
                    <span className="qt-sub-num">0{idx + 1}</span>
                    <div className="qt-sub-body">
                      <strong>{item.title}</strong>
                      <span>{item.desc}</span>
                    </div>
                  </li>
                ))}
              </ol>
            </div>

            <div className="qt-elevated-card qt-roles-card qt-brick-card">
              <div className="qt-card-head-row">
                <Users size={18} className="qt-accent-icon" aria-hidden="true" />
                <h3 className="qt-card-title">{t.participants.rolesTitle}</h3>
              </div>
              <div className="qt-tags">
                {t.participants.roles.map((role) => (
                  <span key={role} className="qt-tag">{role}</span>
                ))}
              </div>
              {signedIn ? (
                <Link to="/cabinet" className="qt-regbtn qt-regbtn-compact qt-btn-zap">
                  <LayoutDashboard size={16} aria-hidden="true" />
                  <span>{t.portal.nav.cabinet}</span>
                </Link>
              ) : (
                <a href="#register" className="qt-regbtn qt-regbtn-compact qt-btn-zap">
                  <Zap size={16} aria-hidden="true" />
                  <span>{t.participants.ctaBtn}</span>
                </a>
              )}
            </div>
          </div>
        </div>

        <div className="qt-noteam-banner qt-brick-card">
          <div>
            <h3>{t.participants.noTeamTitle}</h3>
            <p>{t.participants.noTeamDesc}</p>
          </div>
          <div className="qt-noteam-actions">
            <Link to="/teams" className="qt-btn-primary">
              <Users size={15} aria-hidden="true" />
              <span>{t.participants.teamsCatalogBtn}</span>
            </Link>
            <Link to="/people" className="qt-btn-secondary">
              <UserSearch size={15} aria-hidden="true" />
              <span>{t.participants.peopleCatalogBtn}</span>
            </Link>
            {CONFIG.TELEGRAM_URL && (
              <a
                href={CONFIG.TELEGRAM_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="qt-btn-secondary"
              >
                <Send size={15} aria-hidden="true" />
                <span>{t.participants.tgTeamBtn}</span>
                <ArrowUpRight size={14} aria-hidden="true" />
              </a>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
