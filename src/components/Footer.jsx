import { CONFIG } from '../config';
import { useLanguage } from '../context/LanguageContext';

export default function Footer() {
  const { t } = useLanguage();
  const hasTelegram = Boolean(CONFIG.TELEGRAM_URL);

  return (
    <footer className="qt-footer">
      <div className="qt-footer-inner">
        <a href="#top" className="qt-footer-brand" aria-label="QUATATHON 2026">
          <img src="/wordmark.png" alt="QUATATHON" width="857" height="183" />
        </a>

        <div className="qt-footer-mid">
          <div>{t.footer.place}</div>
          <div>
            {CONFIG.CONTACTS.map((person, i) => (
              <span key={person.email}>
                {i > 0 && ' · '}
                <a href={`mailto:${person.email}`}>{person.email}</a>
              </span>
            ))}
          </div>
        </div>

        <div className="qt-footer-right">
          {hasTelegram && (
            <div>
              <a href={CONFIG.TELEGRAM_URL} target="_blank" rel="noopener noreferrer">
                {t.footer.tg}
              </a>
            </div>
          )}
          <div className="qt-footer-copy">{t.footer.copy}</div>
        </div>
      </div>
    </footer>
  );
}
