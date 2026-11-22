import { ArrowUpRight, Mail, MessageCircle, Phone, Send } from 'lucide-react';
import { CONFIG } from '../config';
import { useLanguage } from '../context/LanguageContext';
import { useReveal } from '../hooks/useReveal';

export default function Contacts() {
  const { language, t } = useLanguage();
  const [headRef, headRevealed] = useReveal();
  const [gridRef, gridRevealed] = useReveal();

  const hasTelegram = Boolean(CONFIG.TELEGRAM_URL);

  return (
    <section id="contacts" className="qt-section qt-section-tinted" aria-labelledby="contacts-title">
      <div className="qt-container">
        <div
          ref={headRef}
          className={`qt-section-head qt-reveal ${headRevealed ? 'is-revealed' : ''}`}
        >
          <p className="qt-eyebrow">{t.contacts.eyebrow}</p>
          <h2 id="contacts-title" className="qt-h2">{t.contacts.title}</h2>
          <p className="qt-lead">{t.contacts.subtitle}</p>
        </div>

        <div
          ref={gridRef}
          className={`qt-contacts-grid qt-reveal ${gridRevealed ? 'is-revealed' : ''}`}
        >
          {CONFIG.CONTACTS.map((person) => (
            <article className="qt-contact-card" key={person.email}>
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

        {hasTelegram && (
          <div className="qt-tg-banner">
            <div>
              <h3>{t.contacts.tgTitle}</h3>
              <p>{t.contacts.tgDesc}</p>
            </div>

            <a
              href={CONFIG.TELEGRAM_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="qt-btn-primary"
            >
              <Send size={15} aria-hidden="true" />
              <span>{t.contacts.tgBtn}</span>
              <ArrowUpRight size={15} aria-hidden="true" />
            </a>
          </div>
        )}
      </div>
    </section>
  );
}
