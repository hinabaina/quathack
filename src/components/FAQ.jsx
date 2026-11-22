import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { useReveal } from '../hooks/useReveal';
import BrickBuddy from './BrickBuddy';

const GROUP_KEYS = ['participation', 'registration', 'online', 'final'];

export default function FAQ() {
  const { t } = useLanguage();
  const [activeGroup, setActiveGroup] = useState('all');
  const [openId, setOpenId] = useState(t.faq.items[0]?.id || 'eligibility');
  const [faqRef, faqRevealed] = useReveal();

  const tabs = [
    { key: 'all', label: t.faq.allTab },
    ...GROUP_KEYS.map((key) => ({ key, label: t.faq.groups[key] })),
  ];

  const visibleGroups = activeGroup === 'all' ? GROUP_KEYS : [activeGroup];

  const handleTabKeyDown = (event, index) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const nextIdx = event.key === 'ArrowRight'
      ? (index + 1) % tabs.length
      : (index - 1 + tabs.length) % tabs.length;
    setActiveGroup(tabs[nextIdx].key);
  };

  return (
    <section id="faq" className="qt-section qt-section-tinted" aria-labelledby="faq-title">
      <div className="qt-container">
        <div className="qt-section-head qt-faq-head">
          <p className="qt-eyebrow">{t.faq.eyebrow}</p>
          <h2 id="faq-title" className="qt-h2">{t.faq.title}</h2>
          <div className="qt-faq-buddy-wrap" aria-hidden="true">
            <BrickBuddy pose="laptop" size={88} className="qt-faq-buddy" />
          </div>
        </div>

        <div className="qt-faq-tabs" role="tablist" aria-label={t.faq.title}>
          {tabs.map((tab, idx) => {
            const isSelected = activeGroup === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                id={`faq-tab-${tab.key}`}
                aria-selected={isSelected}
                aria-controls="faq-panel"
                tabIndex={isSelected ? 0 : -1}
                className={`qt-faq-tab ${isSelected ? 'is-active' : ''}`}
                onClick={() => setActiveGroup(tab.key)}
                onKeyDown={(event) => handleTabKeyDown(event, idx)}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div
          id="faq-panel"
          ref={faqRef}
          role="tabpanel"
          aria-labelledby={`faq-tab-${activeGroup}`}
          className={`qt-faq-groups qt-reveal ${faqRevealed ? 'is-revealed' : ''}`}
        >
          <div key={activeGroup} className="qt-faq-tabpanel-inner">
            {visibleGroups.map((groupKey) => {
              const groupItems = t.faq.items.filter((item) => item.group === groupKey);
              return (
                <div className="qt-faq-group" key={groupKey}>
                  <h3 className="qt-faq-group-title">{t.faq.groups[groupKey]}</h3>
                  <div className="qt-faq-list">
                    {groupItems.map((item) => {
                      const isOpen = openId === item.id;
                      const answerId = `faq-answer-${item.id}`;
                      return (
                        <article className={`qt-faq-item ${isOpen ? 'is-open' : ''}`} key={item.id}>
                          <button
                            type="button"
                            onClick={() => setOpenId(isOpen ? null : item.id)}
                            aria-expanded={isOpen}
                            aria-controls={answerId}
                          >
                            <span>{item.q}</span>
                            <ChevronDown size={20} aria-hidden="true" />
                          </button>
                          <div
                            id={answerId}
                            className={`qt-accordion-panel ${isOpen ? 'is-open' : ''}`}
                            aria-hidden={!isOpen}
                          >
                            <div className="qt-accordion-inner">
                              <p className="qt-faq-answer">{item.a}</p>
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
