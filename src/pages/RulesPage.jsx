import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft, ChevronDown, Download, FileText, Printer } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { PDF_FILES, RULE_LANGS, getOrganizerContacts, rulesContent } from '../i18n/rules';
import '../styles/rules.css';

function Clause({ clause }) {
  return (
    <div className="qt-rules-clause">
      <p className="qt-rules-clause-text">
        <span className="qt-rules-clause-num">{clause.num}.</span> {clause.text}
      </p>
      {clause.bullets && (
        <ul className="qt-rules-bullets">
          {clause.bullets.map((bullet) => (
            <li key={bullet}>{bullet}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Criterion cards continue the clause numbering of their section, so their numbers never repeat a clause number.
function CriteriaRubric({ rubric, ui, sectionNumber, firstIndex }) {
  const [openIds, setOpenIds] = useState(() => new Set());
  const allOpen = openIds.size === rubric.items.length;

  const toggle = (id) => {
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    setOpenIds(allOpen ? new Set() : new Set(rubric.items.map((item) => item.id)));
  };

  return (
    <>
      <p className="qt-rules-rubric-intro">{rubric.intro}</p>
      <div className="qt-rules-table-wrap">
        <table className="qt-rules-table">
          <thead>
            <tr>
              <th scope="col">{ui.criterionCol}</th>
              <th scope="col">{ui.summaryCol}</th>
              <th scope="col" className="qt-rules-col-weight">{ui.weightCol}</th>
            </tr>
          </thead>
          <tbody>
            {rubric.items.map((item) => (
              <tr key={item.id}>
                <th scope="row">
                  <a href={`#rules-crit-${item.id}`}>{item.name}</a>
                </th>
                <td>{item.focus}</td>
                <td className="qt-rules-col-weight">
                  <strong>{item.weight}</strong> {ui.pointsUnit}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={2}>{ui.totalLabel}</td>
              <td className="qt-rules-col-weight">
                {rubric.totalPoints} {ui.pointsUnit}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="qt-rules-rubric-toolbar">
        <button type="button" className="qt-rules-toggle-all" onClick={toggleAll} aria-expanded={allOpen}>
          {allOpen ? ui.collapseAll : ui.expandAll}
        </button>
      </div>

      <div className="qt-rules-criteria-stack">
        {rubric.items.map((item, index) => {
          const isOpen = openIds.has(item.id);
          const panelId = `rules-crit-panel-${item.id}`;
          return (
            <article key={item.id} id={`rules-crit-${item.id}`} className="qt-rules-criterion">
              <div className="qt-rules-crit-head">
                <div className="qt-rules-crit-title-group">
                  <span className="qt-rules-crit-index">
                    {sectionNumber}.{firstIndex + index}
                  </span>
                  <h3 className="qt-rules-crit-name">{item.name}</h3>
                </div>
                <div className="qt-rules-crit-actions">
                  <span className="qt-rules-crit-badge">
                    {item.weight} {ui.pointsUnit} · {item.weight}%
                  </span>
                  <button
                    type="button"
                    className="qt-rules-crit-toggle"
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    onClick={() => toggle(item.id)}
                  >
                    {isOpen ? ui.hideDetails : ui.showDetails}
                    <ChevronDown size={15} aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div id={panelId} className="qt-rules-crit-panel" hidden={!isOpen}>
                <div className="qt-rules-crit-sub">
                  <h4>{ui.assessLabel}</h4>
                  <ul>
                    {item.assess.map((point) => (
                      <li key={point}>{point}</li>
                    ))}
                  </ul>
                </div>

                <div className="qt-rules-crit-sub">
                  <h4>{ui.scaleLabel}</h4>
                  <div className="qt-rules-table-wrap">
                    <table className="qt-rules-table qt-rules-scale-table">
                      <thead>
                        <tr>
                          <th scope="col">{ui.levelCol}</th>
                          <th scope="col">{ui.percentCol}</th>
                          <th scope="col">{ui.pointsCol}</th>
                          <th scope="col">{ui.descCol}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {item.levels.map((level) => (
                          <tr key={level.level}>
                            <th scope="row">{level.level}</th>
                            <td>{level.share}</td>
                            <td className="qt-rules-lvl-pts">{level.points}</td>
                            <td>{level.desc}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="qt-rules-examples">
                  <div className="qt-rules-example is-strong">
                    <h4>{ui.strongLabel}</h4>
                    <p>{item.strong}</p>
                  </div>
                  <div className="qt-rules-example is-weak">
                    <h4>{ui.weakLabel}</h4>
                    <p>{item.weak}</p>
                  </div>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </>
  );
}

function ContactsBlock({ language, ui }) {
  const { organizers, contacts, channels } = getOrganizerContacts(language);
  return (
    <div className="qt-rules-contacts">
      <div className="qt-rules-contacts-sub">
        <h3>{ui.contactsDirectHeading}</h3>
        <div className="qt-rules-contact-cards">
          {contacts.map((person) => (
            <div key={person.email} className="qt-rules-contact-card">
              <span className="qt-rules-contact-name">{person.name}</span>
              <span>
                {ui.emailLabel}: <a href={`mailto:${person.email}`}>{person.email}</a>
              </span>
              <span>
                {ui.phoneLabel}: <a href={person.phoneHref}>{person.phoneDisplay}</a>
              </span>
            </div>
          ))}
        </div>
      </div>
      <div className="qt-rules-contacts-split">
        <div className="qt-rules-info-box qt-rules-contacts-sub">
          <h3>{ui.contactsOrgHeading}</h3>
          <ul>
            {organizers.map((org) => (
              <li key={org.role}>
                <strong>{org.name}</strong> — {org.role}
              </li>
            ))}
          </ul>
        </div>
        <div className="qt-rules-info-box qt-rules-contacts-sub">
          <h3>{ui.channelsHeading}</h3>
          <ul>
            <li>
              {ui.instagramLabel}:{' '}
              <a href={channels.instagramUrl} target="_blank" rel="noopener noreferrer">
                {channels.instagramHandle}
              </a>
            </li>
            <li>
              {ui.telegramLabel}:{' '}
              <a href={channels.telegramUrl} target="_blank" rel="noopener noreferrer">
                {channels.telegramUrl}
              </a>
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}

export default function RulesPage() {
  const { language } = useLanguage();
  useDocumentTitle('rules');
  const { hash } = useLocation();
  const doc = rulesContent[language] || rulesContent.ru;
  const { meta, ui } = doc;

  // The global scroll handler runs before this lazily loaded page renders, so deep links like /rules#section-6 are handled here.
  useEffect(() => {
    if (!hash) return;
    document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView();
  }, [hash]);

  return (
    <div className="qt-rules-page">
      <header className="qt-rules-hero">
        <div className="qt-container qt-rules-hero-inner">
          <Link to="/" className="qt-rules-back">
            <ArrowLeft size={16} aria-hidden="true" />
            {ui.backHome}
          </Link>
          <div className="qt-rules-kicker-row">
            <span className="qt-rules-brand-pill">{meta.brand}</span>
            <span className="qt-rules-kicker">{meta.kicker}</span>
          </div>
          <h1 className="qt-rules-h1">{meta.title}</h1>
          <p className="qt-rules-lead">{meta.subtitle}</p>
          <div className="qt-rules-meta-bar">
            <span className="qt-rules-meta-item">
              <strong>{meta.versionLabel}:</strong> {meta.version}
            </span>
            <span className="qt-rules-meta-item">
              <strong>{meta.dateLabel}:</strong> {meta.effectiveDate}
            </span>
            <span className="qt-rules-meta-item">{meta.timezoneNote}</span>
          </div>

          <div className="qt-rules-downloads">
            <div className="qt-rules-downloads-copy">
              <h2>
                <FileText size={17} aria-hidden="true" />
                {ui.downloadTitle}
              </h2>
              <p>{ui.downloadSubtitle}</p>
            </div>
            <div className="qt-rules-downloads-actions">
              {RULE_LANGS.map((lang) => (
                <a
                  key={lang}
                  href={PDF_FILES[lang]}
                  download
                  type="application/pdf"
                  hrefLang={rulesContent[lang].htmlLang}
                  className={`qt-rules-btn${lang === language ? ' is-current' : ''}`}
                >
                  <Download size={15} aria-hidden="true" />
                  {ui.downloadButtons[lang]}
                </a>
              ))}
              <button type="button" className="qt-rules-btn qt-rules-btn-ghost" onClick={() => window.print()}>
                <Printer size={15} aria-hidden="true" />
                {ui.printPage}
              </button>
            </div>
          </div>
        </div>
      </header>

      <div className="qt-container qt-rules-layout">
        <nav className="qt-rules-toc-wrap" aria-label={ui.tocTitle}>
          <h2 className="qt-rules-toc-title">{ui.tocTitle}</h2>
          <ol className="qt-rules-toc-list">
            {doc.sections.map((section) => (
              <li key={section.id}>
                <a href={`#${section.id}`} className="qt-rules-toc-link">
                  <span className="qt-rules-toc-num">{section.number}.</span>
                  <span>{section.title}</span>
                </a>
              </li>
            ))}
          </ol>
        </nav>

        <div className="qt-rules-body">
          {doc.sections.map((section) => (
            <section key={section.id} id={section.id} className="qt-rules-section" aria-labelledby={`${section.id}-title`}>
              <div className="qt-rules-sec-head">
                <span className="qt-rules-sec-num" aria-hidden="true">
                  {section.number}
                </span>
                <h2 id={`${section.id}-title`} className="qt-rules-sec-title">
                  {section.title}
                </h2>
              </div>
              <div className="qt-rules-clauses">
                {section.clauses.map((clause) => (
                  <Clause key={clause.num} clause={clause} />
                ))}
              </div>
              {section.criteriaRubric && (
                <CriteriaRubric
                  rubric={section.criteriaRubric}
                  ui={ui}
                  sectionNumber={section.number}
                  firstIndex={section.clauses.length + 1}
                />
              )}
              {section.hasContactsBlock && <ContactsBlock language={language} ui={ui} />}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
