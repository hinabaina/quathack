import { Trophy } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { useReveal } from '../hooks/useReveal';

export default function Prizes() {
  const { t } = useLanguage();
  const [panelRef, panelRevealed] = useReveal();

  return (
    <section id="prizes" className="qt-section qt-section-tinted" aria-labelledby="prizes-title">
      <div className="qt-container">
        <div
          ref={panelRef}
          className={`qt-prize-panel qt-reveal ${panelRevealed ? 'is-revealed' : ''}`}
        >
          <div className="qt-prize-top">
            <span className="qt-prize-kicker">
              <Trophy size={15} aria-hidden="true" />
              <span>{t.prizes.kicker}</span>
            </span>
            <h2
              id="prizes-title"
              className="qt-prize-amount"
              aria-label={`${t.prizes.title}: ${t.prizes.amount}`}
            >
              {t.prizes.amount}
            </h2>
            <p className="qt-prize-sub">{t.prizes.subtitle}</p>
          </div>

          <div className="qt-prize-grid">
            {t.prizes.highlights.map((item, idx) => (
              <article
                className="qt-prize-tile"
                key={item.title}
                style={{ '--reveal-delay': `${idx * 65}ms` }}
              >
                <h3>{item.title}</h3>
                <p>{item.text}</p>
              </article>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
