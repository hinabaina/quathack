import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, Download, FileText, Scale } from 'lucide-react';
import { CONFIG } from '../config';
import { useLanguage } from '../context/LanguageContext';
import { useReveal } from '../hooks/useReveal';

export default function Criteria() {
  const { t } = useLanguage();
  const [openMap, setOpenMap] = useState({ functionality: true });
  const [cardsRef, cardsRevealed] = useReveal();

  const items = t.criteria.items;
  const allExpanded = items.every((item) => Boolean(openMap[item.id]));

  const toggleItem = (id) => {
    setOpenMap((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleAll = () => {
    if (allExpanded) {
      setOpenMap({});
    } else {
      const next = {};
      items.forEach((item) => {
        next[item.id] = true;
      });
      setOpenMap(next);
    }
  };

  return (
    <section id="criteria" className="qt-section" aria-labelledby="criteria-title">
      <div className="qt-container">
        <div className="qt-section-head">
          <p className="qt-eyebrow">{t.criteria.eyebrow}</p>
          <h2 id="criteria-title" className="qt-h2">{t.criteria.title}</h2>
          <p className="qt-lead">{t.criteria.subtitle}</p>
        </div>

        <div className="qt-criteria-toolbar">
          <button
            type="button"
            className="qt-btn-secondary qt-criteria-toggle"
            onClick={toggleAll}
            aria-pressed={allExpanded}
          >
            {allExpanded ? t.criteria.collapseAll : t.criteria.expandAll}
          </button>
          <div className="qt-criteria-docs">
            <Link to={CONFIG.REGULATIONS_URL} className="qt-btn-secondary">
              <FileText size={16} aria-hidden="true" />
              <span>{t.criteria.rulesLink}</span>
            </Link>
            <a
              href={CONFIG.REGULATIONS_PDF_URL}
              download
              className="qt-btn-primary"
            >
              <Download size={16} aria-hidden="true" />
              <span>{t.criteria.downloadPdfBtn}</span>
            </a>
          </div>
        </div>

        <div
          ref={cardsRef}
          className={`qt-criteria-cards qt-reveal ${cardsRevealed ? 'is-revealed' : ''}`}
        >
          {items.map((item, idx) => {
            const isOpen = Boolean(openMap[item.id]);
            const panelId = `crit-panel-${item.id}`;
            return (
              <article
                className={`qt-criterion-card ${isOpen ? 'is-open' : ''}`}
                key={item.id}
                style={{ '--reveal-delay': `${idx * 60}ms` }}
              >
                <div className="qt-criterion-summary">
                  <div className="qt-criterion-top">
                    <h3 className="qt-criterion-name">{item.name}</h3>
                    <span className="qt-criterion-score">
                      {item.points} {t.criteria.pointsUnit} · {item.percent}%
                    </span>
                  </div>

                  <div className="qt-bar-track" aria-hidden="true">
                    <div
                      className="qt-bar-fill"
                      style={{ '--bar-scale': item.percent / 100 }}
                    />
                  </div>
                </div>

                <button
                  type="button"
                  className="qt-criterion-trigger"
                  onClick={() => toggleItem(item.id)}
                  aria-expanded={isOpen}
                  aria-controls={panelId}
                >
                  <span>{t.criteria.labels.assess}</span>
                  <ChevronDown size={18} aria-hidden="true" />
                </button>

                <div
                  id={panelId}
                  className={`qt-accordion-panel ${isOpen ? 'is-open' : ''}`}
                  aria-hidden={!isOpen}
                >
                  <div className="qt-accordion-inner">
                    <div className="qt-criterion-details">
                      <div className="qt-criterion-assess">
                        <h4>{t.criteria.labels.assess}</h4>
                        <ul>
                          {item.assess.map((point) => (
                            <li key={point}>{point}</li>
                          ))}
                        </ul>
                      </div>

                      <div className="qt-criterion-examples">
                        <div className="qt-example-box is-strong">
                          <h4>{t.criteria.labels.strong}</h4>
                          <p>{item.strong}</p>
                        </div>
                        <div className="qt-example-box is-weak">
                          <h4>{t.criteria.labels.weak}</h4>
                          <p>{item.weak}</p>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>

        <div className="qt-rules-box">
          <Scale size={20} className="qt-rules-icon" aria-hidden="true" />
          <div>
            <h3>{t.criteria.tieBreakerTitle}</h3>
            <p>{t.criteria.tieBreaker}</p>
          </div>
        </div>
      </div>
    </section>
  );
}
