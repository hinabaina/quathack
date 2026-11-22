import { useLanguage } from '../context/LanguageContext';

function CaseCard({ data, labels, variant, image }) {
  return (
    <article className={`qt-elevated-card qt-case-card ${variant}`}>
      {image && (
        <img className="qt-case-photo" src={image} alt="" loading="lazy" decoding="async" width="960" height="480" />
      )}
      <div className="qt-case-head">
        <div className="qt-card-tag">{data.tag}</div>
        <span className={`qt-case-status ${variant === 'qt-case-card-secondary' ? 'is-upcoming' : ''}`}>
          {data.status}
        </span>
      </div>

      <h3 className="qt-card-title">{data.title}</h3>

      <div className="qt-case-blocks">
        <div className="qt-case-block">
          <h4>{labels.task}</h4>
          <p>{data.task}</p>
        </div>
        <div className="qt-case-block">
          <h4>{labels.result}</h4>
          <p>{data.result}</p>
        </div>
        <div className="qt-case-block">
          <h4>{labels.evaluation}</h4>
          <p>{data.evaluation}</p>
        </div>
      </div>

      <div className="qt-tags">
        {data.tags.map((tag) => (
          <span key={tag} className="qt-tag">{tag}</span>
        ))}
      </div>
    </article>
  );
}

export default function Cases() {
  const { t } = useLanguage();

  return (
    <section id="cases" className="qt-section qt-section-tinted" aria-labelledby="cases-title">
      <div className="qt-container">
        <div className="qt-section-head">
          <p className="qt-eyebrow">{t.cases.eyebrow}</p>
          <h2 id="cases-title" className="qt-h2">{t.cases.title}</h2>
          <p className="qt-lead">{t.cases.subtitle}</p>
        </div>

        <div className="qt-two-col">
          <CaseCard
            data={t.cases.case1}
            labels={t.cases.labels}
            image="/quatathon-crop-fields.webp"
            variant="qt-case-card-primary"
          />
          <CaseCard
            data={t.cases.case2}
            labels={t.cases.labels}
            variant="qt-case-card-secondary"
          />
        </div>
      </div>
    </section>
  );
}
