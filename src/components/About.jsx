import { CheckCircle2 } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { formatCountedString, useCountUp } from '../hooks/useCountUp';
import { useReveal } from '../hooks/useReveal';

function StatValue({ value, active }) {
  const isPrize = value.includes('850');
  const isSixty = /\b60\b/.test(value);
  const target = isPrize ? 850000 : isSixty ? 60 : null;
  const counted = useCountUp(target || 0, active && target !== null, 900);

  if (target === null) {
    return <div className="qt-stat-value">{value}</div>;
  }

  return (
    <div className="qt-stat-value qt-tabular">
      <span className="qt-visually-hidden">{value}</span>
      <span aria-hidden="true">{formatCountedString(value, counted, target)}</span>
    </div>
  );
}

export default function About() {
  const { t } = useLanguage();
  const [statsRef, statsRevealed] = useReveal();
  const [splitRef, splitRevealed] = useReveal();

  return (
    <section id="about" className="qt-section" aria-labelledby="about-title">
      <div className="qt-container">
        <div className="qt-section-head">
          <p className="qt-eyebrow">{t.about.eyebrow}</p>
          <h2 id="about-title" className="qt-h2">{t.about.title}</h2>
          <p className="qt-about-prose">{t.about.p1}</p>
          <p className="qt-about-prose">{t.about.p2}</p>
        </div>

        <div
          ref={statsRef}
          className={`qt-stats-strip qt-reveal ${statsRevealed ? 'is-revealed' : ''}`}
        >
          {t.about.stats.map((stat, idx) => (
            <div
              className="qt-stat-card qt-brick-card"
              key={stat.label}
              style={{ '--reveal-delay': `${idx * 70}ms` }}
            >
              <StatValue value={stat.value} active={statsRevealed} />
              <div className="qt-stat-label">{stat.label}</div>
            </div>
          ))}
        </div>

        <div
          ref={splitRef}
          className={`qt-about-split qt-reveal ${splitRevealed ? 'is-revealed' : ''}`}
        >
          <div className="qt-elevated-card">
            <h3 className="qt-card-title">{t.about.stepsTitle}</h3>
            <ol className="qt-how-steps">
              {t.about.steps.map((step, idx) => (
                <li
                  className="qt-how-step"
                  key={step.num}
                  style={{ '--reveal-delay': `${idx * 65}ms` }}
                >
                  <span className="qt-step-badge">{step.num}</span>
                  <div className="qt-how-step-body">
                    <div className="qt-how-step-head">
                      <strong>{step.title}</strong>
                      <span className="qt-how-step-meta">{step.meta}</span>
                    </div>
                    <p>{step.desc}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>

          <div className="qt-elevated-card qt-why-card qt-brick-card">
            <h3 className="qt-card-title">{t.about.whyTitle}</h3>
            <ul className="qt-why-list">
              {t.about.whyItems.map((item) => (
                <li key={item}>
                  <CheckCircle2 size={18} className="qt-why-icon" aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}
