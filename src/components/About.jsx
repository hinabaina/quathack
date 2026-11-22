import { CheckCircle2 } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { useReveal } from '../hooks/useReveal';

export default function About() {
  const { t } = useLanguage();
  const [headRef, headRevealed] = useReveal();
  const [statsRef, statsRevealed] = useReveal();
  const [gridRef, gridRevealed] = useReveal();

  return (
    <section id="about" className="qt-section" aria-labelledby="about-title">
      <div className="qt-container">
        <div
          ref={headRef}
          className={`qt-section-head qt-reveal ${headRevealed ? 'is-revealed' : ''}`}
        >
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
              className="qt-stat-card"
              key={stat.label}
              style={{ '--reveal-delay': `${idx * 60}ms` }}
            >
              <div className="qt-stat-value">{stat.value}</div>
              <div className="qt-stat-label">{stat.label}</div>
            </div>
          ))}
        </div>

        <div
          ref={gridRef}
          className={`qt-about-split qt-reveal ${gridRevealed ? 'is-revealed' : ''}`}
        >
          <div className="qt-elevated-card">
            <h3 className="qt-card-title">{t.about.stepsTitle}</h3>
            <ol className="qt-how-steps">
              {t.about.steps.map((step) => (
                <li className="qt-how-step" key={step.num}>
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

          <div className="qt-elevated-card qt-why-card">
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
