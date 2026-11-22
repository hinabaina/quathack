import { ArrowRight, Award, Handshake, School, Sprout } from 'lucide-react';
import { CONFIG } from '../config';
import { useLanguage } from '../context/LanguageContext';
import { useReveal } from '../hooks/useReveal';

export default function Team() {
  const { language, t } = useLanguage();
  const [teamRef, teamRevealed] = useReveal();

  const renderPartnerIcon = (index) => {
    if (index === 0) return <Sprout size={24} aria-hidden="true" />;
    if (index === 1) return <School size={24} aria-hidden="true" />;
    return <Handshake size={24} aria-hidden="true" />;
  };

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
          <div className="qt-team-top">
            <div>
              <h3 className="qt-subheading">{t.team.organizersTitle}</h3>
              <div className="qt-organizers-grid">
                {CONFIG.CONTACTS.map((person, idx) => (
                  <article
                    className="qt-organizer-card"
                    key={person.email}
                    style={{ '--reveal-delay': `${idx * 65}ms` }}
                  >
                    <div className="qt-organizer-avatar" aria-hidden="true">
                      {(person.name[language] || person.name.ru).split(' ').map((word) => word[0]).join('')}
                    </div>
                    <div className="qt-organizer-info">
                      <span className="qt-partner-tier">{t.team.organizerRole}</span>
                      <h4>{person.name[language] || person.name.ru}</h4>
                      <a href="#contacts" className="qt-inline-link">
                        <span>{t.team.contactLink}</span>
                        <ArrowRight size={14} aria-hidden="true" />
                      </a>
                    </div>
                  </article>
                ))}
              </div>
            </div>

            <article className="qt-jury-card qt-brick-card">
              <div className="qt-partner-icon">
                <Award size={24} aria-hidden="true" />
              </div>
              <span className="qt-partner-tier">{t.team.juryTitle}</span>
              <h3>{t.team.juryTitle}</h3>
              <p>{t.team.juryDesc}</p>
            </article>
          </div>

          <div>
            <h3 className="qt-subheading">{t.team.partnersTitle}</h3>
            <div className="qt-partners-grid qt-partners-grid-3">
              {t.team.partners.map((item, idx) => {
                const cardBody = (
                  <>
                    <span className="qt-partner-tier">{item.tier}</span>
                    <span className="qt-partner-icon">{renderPartnerIcon(idx)}</span>
                    <h4>{item.name}</h4>
                    <p>{item.desc}</p>
                  </>
                );

                if (item.isCta) {
                  return (
                    <a
                      key={item.name}
                      href="#contacts"
                      className="qt-partner-card qt-partner-cta qt-brick-card"
                      style={{ '--reveal-delay': `${idx * 75}ms` }}
                    >
                      {cardBody}
                    </a>
                  );
                }

                return (
                  <article
                    key={item.name}
                    className="qt-partner-card qt-brick-card"
                    style={{ '--reveal-delay': `${idx * 75}ms` }}
                  >
                    {cardBody}
                  </article>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
