import Brand from './Brand';
import { CONFIG } from '../config';
import { useLanguage } from '../context/LanguageContext';

export default function Footer() {
  const { t } = useLanguage();
  const hasTelegram = Boolean(CONFIG.TELEGRAM_URL);
  const hasInstagram = Boolean(CONFIG.INSTAGRAM_URL);

  return (
    <footer className="qt-footer">
      <div className="qt-footer-inner">
        <a href="#top" className="qt-footer-brand" aria-label="QUATATHON 2027">
          <Brand />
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
          {(hasInstagram || hasTelegram) && (
            <div className="qt-footer-socials">
              <span className="qt-footer-social-label">{t.footer.socialTitle}:</span>
              {hasInstagram && (
                <a href={CONFIG.INSTAGRAM_URL} target="_blank" rel="noopener noreferrer">
                  {t.footer.instagram}
                </a>
              )}
              {hasTelegram && (
                <a href={CONFIG.TELEGRAM_URL} target="_blank" rel="noopener noreferrer">
                  {t.footer.tg}
                </a>
              )}
            </div>
          )}
          <div className="qt-footer-copy">{t.footer.copy}</div>
        </div>
      </div>
    </footer>
  );
}
