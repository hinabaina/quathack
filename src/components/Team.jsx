import { ArrowRight, Award } from 'lucide-react';
import { CONFIG } from '../config';
import { useLanguage } from '../context/LanguageContext';
import { useReveal } from '../hooks/useReveal';

export default function Team() {
  const { t } = useLanguage();
  const [teamRef, teamRevealed] = useReveal();

  return (
    <section id="team" className="qt-section" aria-labelledby="team-title">
      <div className="qt-container">
        <div className="qt-section-head">
          <p className="qt-eyebrow">{t.team.eyebrow}</p>
          <h2 id="team-title" className="qt-h2">{t.team.title}</h2>
        </div>

        <div
          ref={teamRef}
          className={`qt-team-stack qt-reveal ${teamRevealed ? 'is-revealed' : ''}`}
        >
          <article className="qt-jury-card qt-brick-card">
            <div className="qt-partner-icon">
              <Award size={24} aria-hidden="true" />
            </div>
            <h3>{t.team.juryTitle}</h3>
            <p>{t.team.juryDesc}</p>
          </article>

          <div>
            <h3 className="qt-subheading">{t.team.sponsorsTitle}</h3>
            <ul className="qt-partner-badges" aria-label={t.team.sponsorsTitle}>
              {CONFIG.SPONSORS.map((sponsor, idx) => (
                <li
                  key={sponsor}
                  className="qt-partner-badge qt-brick-card"
                  style={{ '--reveal-delay': `${idx * 65}ms` }}
                >
                  <span>{sponsor}</span>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h3 className="qt-subheading">{t.team.partnersTitle}</h3>
            <ul className="qt-partner-badges" aria-label={t.team.partnersTitle}>
              {CONFIG.PARTNERS.map((partner, idx) => (
                <li
                  key={partner}
                  className="qt-partner-badge qt-brick-card"
                  style={{ '--reveal-delay': `${idx * 65}ms` }}
                >
                  <span>{partner}</span>
                </li>
              ))}
            </ul>
            <p className="qt-partner-cta-row">
              <a href="#contacts" className="qt-inline-link">
                <span>{t.team.becomePartner}</span>
                <ArrowRight size={14} aria-hidden="true" />
              </a>
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
