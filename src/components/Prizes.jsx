import { Trophy } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { formatCountedString, useCountUp } from '../hooks/useCountUp';
import { useReveal } from '../hooks/useReveal';

export default function Prizes() {
  const { t } = useLanguage();
  const [panelRef, panelRevealed] = useReveal();
  const countedAmount = useCountUp(850000, panelRevealed, 950);
  const displayAmount = formatCountedString(t.prizes.amount, countedAmount, 850000);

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
              className="qt-prize-amount qt-tabular"
              aria-label={`${t.prizes.title}: ${t.prizes.amount}`}
            >
              <span aria-hidden="true">{displayAmount}</span>
            </h2>
            <p className="qt-prize-sub">{t.prizes.subtitle}</p>
          </div>

          <div className="qt-prize-grid">
            {t.prizes.highlights.map((item, idx) => (
              <article
                className="qt-prize-tile qt-brick-card"
                key={item.title}
                style={{ '--reveal-delay': `${idx * 80}ms` }}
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
