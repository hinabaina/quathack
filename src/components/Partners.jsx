import { Handshake, School, Sprout } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';

export default function Partners() {
  const { t } = useLanguage();

  const renderIcon = (index) => {
    if (index === 0) return <Sprout size={24} aria-hidden="true" />;
    if (index === 1) return <School size={24} aria-hidden="true" />;
    if (index === 2) return <img src="/logo-64.png" alt="QUATATHON" width="24" height="24" />;
    return <Handshake size={24} aria-hidden="true" />;
  };

  return (
    <section id="partners" className="qt-section">
      <div className="qt-container">
        <h2 className="qt-h2">{t.partners.title}</h2>

        <div className="qt-partners-grid">
          {t.partners.items.map((item, idx) => {
            const cardBody = (
              <>
                <span className="qt-partner-tier">{item.tier}</span>
                <span className="qt-partner-icon">{renderIcon(idx)}</span>
                <h3>{item.name}</h3>
                <p>{item.desc}</p>
              </>
            );

            if (item.isCta) {
              return (
                <a
                  key={item.name}
                  href="#contacts"
                  className="qt-partner-card qt-partner-cta"
                >
                  {cardBody}
                </a>
              );
            }

            return (
              <article key={item.name} className="qt-partner-card">
                {cardBody}
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
