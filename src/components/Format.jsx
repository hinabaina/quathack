import { useLanguage } from '../context/LanguageContext';

export default function Format() {
  const { t } = useLanguage();

  return (
    <section id="format" className="qt-section qt-section-tinted">
      <div className="qt-container">
        <h2 className="qt-h2">{t.format.title}</h2>

        <div className="qt-two-col">
          <article className="qt-elevated-card">
            <div className="qt-card-tag">{t.format.stage1Tag}</div>
            <h3 className="qt-card-title">{t.format.stage1Title}</h3>
            <p className="qt-card-meta">{t.format.stage1Meta}</p>

            <ul className="qt-bullet-list">
              {t.format.stage1Items.map((item) => (
                <li key={item}>
                  <span className="qt-bullet-dot" aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>

            <a href="#criteria" className="qt-card-link">
              {t.format.stage1Link}
            </a>
          </article>

          <article className="qt-elevated-card">
            <div className="qt-card-tag">{t.format.stage2Tag}</div>
            <h3 className="qt-card-title">{t.format.stage2Title}</h3>
            <p className="qt-card-meta">{t.format.stage2Meta}</p>

            <ul className="qt-schedule-list">
              {t.format.schedule.map((row) => (
                <li key={row.date + row.text}>
                  <span className="qt-schedule-date">{row.date}</span>
                  <span>{row.text}</span>
                </li>
              ))}
            </ul>

            <a href="#venue" className="qt-card-link">
              {t.format.stage2Link}
            </a>
          </article>
        </div>
      </div>
    </section>
  );
}
