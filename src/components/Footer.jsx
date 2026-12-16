import Brand from './Brand';
import { ChannelLinks } from './Contacts';
import { useLanguage } from '../context/LanguageContext';

export default function Footer() {
  const { t } = useLanguage();

  return (
    <footer className="qt-footer">
      <div className="qt-footer-inner">
        <a href="#top" className="qt-footer-brand" aria-label="QUATATHON 2027">
          <Brand />
        </a>

        <div className="qt-footer-mid">{t.footer.place}</div>

        <div className="qt-footer-right">
          <div className="qt-footer-socials">
            <span className="qt-footer-social-label">{t.contacts.title}:</span>
            <ChannelLinks />
          </div>
          <div className="qt-footer-copy">{t.footer.copy}</div>
        </div>
      </div>
    </footer>
  );
}
