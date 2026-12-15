import { ArrowUpRight, Mail, MessageCircle, Phone, Send } from 'lucide-react';
import { CONFIG } from '../config';
import { useLanguage } from '../context/LanguageContext';
import { useReveal } from '../hooks/useReveal';

function InstagramIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="2" width="20" height="20" rx="5" ry="5" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
    </svg>
  );
}

export default function Contacts() {
  const { language, t } = useLanguage();
  const [gridRef, gridRevealed] = useReveal();

  const hasTelegram = Boolean(CONFIG.TELEGRAM_URL);
  const hasInstagram = Boolean(CONFIG.INSTAGRAM_URL);

  return (
    <section id="contacts" className="qt-section qt-section-tinted" aria-labelledby="contacts-title">
      <div className="qt-container">
        <div className="qt-section-head">
          <p className="qt-eyebrow">{t.contacts.eyebrow}</p>
          <h2 id="contacts-title" className="qt-h2">{t.contacts.title}</h2>
          <p className="qt-lead">{t.contacts.subtitle}</p>
        </div>

        <div
          ref={gridRef}
          className={`qt-contacts-grid qt-reveal ${gridRevealed ? 'is-revealed' : ''}`}
        >
          {CONFIG.CONTACTS.map((person, idx) => (
            <article
              className="qt-contact-card qt-brick-card"
              key={person.email}
              style={{ '--reveal-delay': `${idx * 70}ms` }}
            >
              <span className="qt-partner-tier">{t.contacts.roleLabel}</span>
              <h3>{person.name[language] || person.name.ru}</h3>

              <a href={`mailto:${person.email}`} className="qt-contact-row">
                <Mail size={17} aria-hidden="true" />
                <span>{person.email}</span>
              </a>

              <a href={person.phoneHref} className="qt-contact-row">
                <Phone size={17} aria-hidden="true" />
                <span>
                  {person.phoneDisplay} ({t.contacts.phoneLabel})
                </span>
              </a>

              <div className="qt-contact-actions">
                <a
                  href={person.whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="qt-btn-secondary"
                >
                  <MessageCircle size={15} aria-hidden="true" />
                  <span>{t.contacts.whatsappBtn}</span>
                  <ArrowUpRight size={14} aria-hidden="true" />
                </a>
              </div>
            </article>
          ))}
        </div>

        {(hasInstagram || hasTelegram) && (
          <div className="qt-tg-banner qt-social-banner qt-brick-card">
            <div>
              <h3>{t.contacts.socialTitle}</h3>
              <p>{t.contacts.socialDesc}</p>
            </div>

            <div className="qt-social-actions">
              {hasInstagram && (
                <a
                  href={CONFIG.INSTAGRAM_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="qt-btn-primary"
                >
                  <InstagramIcon />
                  <span>{t.contacts.instagramBtn}</span>
                  <ArrowUpRight size={15} aria-hidden="true" />
                </a>
              )}
              {hasTelegram && (
                <a
                  href={CONFIG.TELEGRAM_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="qt-btn-secondary"
                >
                  <Send size={15} aria-hidden="true" />
                  <span>{t.contacts.tgBtn}</span>
                  <ArrowUpRight size={15} aria-hidden="true" />
                </a>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
