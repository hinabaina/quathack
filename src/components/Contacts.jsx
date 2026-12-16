import { ArrowUpRight, Bot, Send } from 'lucide-react';
import { CONFIG } from '../config';
import { useLanguage } from '../context/LanguageContext';

function InstagramIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="2" width="20" height="20" rx="5" ry="5" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function ChannelLinks({ buttons = false }) {
  const { t } = useLanguage();
  const channels = [
    { href: CONFIG.INSTAGRAM_URL, label: t.contacts.instagramBtn, primary: true, icon: <InstagramIcon /> },
    { href: CONFIG.TELEGRAM_URL, label: t.contacts.tgBtn, icon: <Send size={15} aria-hidden="true" /> },
    { href: CONFIG.TELEGRAM_BOT_URL, label: t.contacts.botBtn, icon: <Bot size={15} aria-hidden="true" /> },
  ].filter(({ href }) => href);

  return channels.map(({ href, label, icon, primary }) => (
    <a
      key={href}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={buttons ? (primary ? 'qt-btn-primary' : 'qt-btn-secondary') : undefined}
    >
      {buttons && icon}
      <span>{label}</span>
      {buttons && <ArrowUpRight size={15} aria-hidden="true" />}
    </a>
  ));
}

export default function Contacts() {
  const { t } = useLanguage();

  return (
    <section id="contacts" className="qt-section qt-section-tinted" aria-labelledby="contacts-title">
      <div className="qt-container">
        <div className="qt-section-head">
          <p className="qt-eyebrow">{t.contacts.eyebrow}</p>
          <h2 id="contacts-title" className="qt-h2">{t.contacts.title}</h2>
          <p className="qt-lead">{t.contacts.subtitle}</p>
        </div>

        <div className="qt-tg-banner qt-social-banner qt-brick-card">
          <div>
            <h3>{t.contacts.socialTitle}</h3>
            <p>{t.contacts.socialDesc}</p>
          </div>
          <div className="qt-social-actions">
            <ChannelLinks buttons />
          </div>
        </div>
      </div>
    </section>
  );
}
