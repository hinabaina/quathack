import { Fragment, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { fill } from '../i18n/community';
import { levelRanges } from '../lib/cases';

const INLINE = /(\*\*[^*]+\*\*|\[[^\]]+\]\(https:\/\/[^)\s]+\))/g;

/** Plain text with two marks used in the case data: **bold** and [label](https://…). No HTML is read. */
function Rich({ text }) {
  return String(text).split(INLINE).map((part, index) => {
    if (part.startsWith('**')) return <strong key={index}>{part.slice(2, -2)}</strong>;
    const link = /^\[([^\]]+)\]\((https:\/\/[^)\s]+)\)$/.exec(part);
    if (link) {
      return <a key={index} href={link[2]} target="_blank" rel="noopener noreferrer" className="qt-inline-link">{link[1]}</a>;
    }
    return <Fragment key={index}>{part}</Fragment>;
  });
}

function Block({ block }) {
  switch (block.t) {
    case 'h':
      return <h3><Rich text={block.x} /></h3>;
    case 'ul':
      return <ul>{block.x.map((item) => <li key={item}><Rich text={item} /></li>)}</ul>;
    case 'note':
      return <p className="qt-case-note"><Rich text={block.x} /></p>;
    case 'dialog':
      return (
        <ol className="qt-case-dialog">
          {block.x.map(([who, message], index) => (
            <li key={index} className={who === block.x[0][0] ? 'is-guest' : 'is-bot'}>
              <span className="qt-case-dialog-who">{who}</span>
              {message}
            </li>
          ))}
        </ol>
      );
    case 'table':
      return (
        <div className="qt-portal-table-wrap">
          <table className="qt-portal-table">
            <thead>
              <tr>{block.head.map((cell) => <th key={cell} scope="col">{cell}</th>)}</tr>
            </thead>
            <tbody>
              {block.rows.map((row, index) => (
                <tr key={index}>
                  {row.map((cell, column) => (
                    <td key={column} data-label={block.head[column]} className={cell ? undefined : 'is-empty'}><Rich text={cell} /></td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    default:
      return <p><Rich text={block.x} /></p>;
  }
}

// Anchors carry the case- prefix: #about and #criteria have their own styles on the landing page.
export function CaseSection({ section }) {
  return (
    <section id={`case-${section.id}`} className="qt-elevated-card qt-case-section" aria-labelledby={`case-${section.id}-title`}>
      <h2 id={`case-${section.id}-title`} className="qt-portal-h2">{section.title}</h2>
      <div className="qt-case-text">
        {section.blocks.map((block, index) => <Block key={index} block={block} />)}
      </div>
    </section>
  );
}

/** The four levels of a criterion with their point ranges; `active` marks the level of the current score. */
export function CriterionLevels({ item, ct, active = -1 }) {
  const ranges = levelRanges(item.max ?? item.points);
  return (
    <ol className="qt-case-levels">
      {item.levels.map((level, index) => (
        <li key={level} className={index === active ? 'is-active' : undefined}>
          <span><strong>{ct.levels[index]}</strong>{ranges[index].join('–')}</span>
          <p>{level}</p>
        </li>
      ))}
    </ol>
  );
}

export function CaseCriteria({ text, ct }) {
  const total = text.criteria.reduce((sum, item) => sum + (item.bonus ? 0 : item.points), 0);
  const [open, setOpen] = useState(() => new Set([text.criteria[0].id]));
  const allOpen = open.size === text.criteria.length;
  const toggle = (id) => setOpen((prev) => {
    const next = new Set(prev);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  return (
    <section id="case-criteria" className="qt-elevated-card qt-case-section" aria-labelledby="case-criteria-title">
      <div className="qt-card-head-row">
        <h2 id="case-criteria-title" className="qt-portal-h2">{ct.criteria}</h2>
        <span className="qt-tag">{fill(ct.criteriaTotal, { n: total })}</span>
      </div>
      <div className="qt-case-text" lang={ct.code}>
        <h3>{ct.commonTitle}</h3>
        <ul>{ct.commonRules.map((rule) => <li key={rule}>{rule}</li>)}</ul>
      </div>
      <button type="button" className="qt-btn-ghost-sm qt-case-toggle" onClick={() => setOpen(new Set(allOpen ? [] : text.criteria.map((item) => item.id)))}>
        {allOpen ? ct.collapseAll : ct.expandAll}
      </button>
      <ol className="qt-case-criteria">
        {text.criteria.map((item) => {
          const isOpen = open.has(item.id);
          return (
            <li key={item.id}>
              <span className="qt-case-points" aria-label={fill(ct.points, { n: item.points })}>{item.bonus ? '+' : ''}{item.points}</span>
              <div>
                <h3>{item.name}</h3>
                <p>{item.note}</p>
                <div className="qt-case-bar" aria-hidden="true"><span style={{ width: `${(item.points / total) * 100}%` }} /></div>
                <button type="button" className="qt-case-more" aria-expanded={isOpen} aria-controls={`criterion-${item.id}`} onClick={() => toggle(item.id)}>
                  {ct.howScored}
                  <ChevronDown size={17} aria-hidden="true" />
                </button>
                <div id={`criterion-${item.id}`} hidden={!isOpen}>
                  <h4>{ct.checks}</h4>
                  <ul>{item.checks.map((check) => <li key={check}>{check}</li>)}</ul>
                  <h4>{ct.levelsTitle}</h4>
                  <CriterionLevels item={item} ct={ct} />
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      {text.criteriaNote && <p className="qt-case-note">{text.criteriaNote}</p>}
    </section>
  );
}

export function CaseDeliverables({ text, ct }) {
  return (
    <section id="case-deliverables" className="qt-elevated-card qt-case-section" aria-labelledby="case-deliverables-title">
      <h2 id="case-deliverables-title" className="qt-portal-h2">{ct.deliverables}</h2>
      <p className="qt-small-muted">{ct.deliverablesDesc}</p>
      <div className="qt-case-deliverables">
        {text.deliverables.map((item) => (
          <div key={item.kind} className="qt-subpanel">
            <span className="qt-tag">{ct.kinds[item.kind]}</span>
            <h3>{item.title}</h3>
            <ul>{item.points.map((point) => <li key={point}>{point}</li>)}</ul>
          </div>
        ))}
      </div>
      {text.selfcheck?.length > 0 && (
        <div className="qt-case-text">
          <h3>{ct.selfcheck}</h3>
          <ul className="qt-case-selfcheck">{text.selfcheck.map((item) => <li key={item}>{item}</li>)}</ul>
        </div>
      )}
    </section>
  );
}
