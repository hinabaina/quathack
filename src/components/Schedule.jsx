import { useEffect, useState } from 'react';
import { CalendarDays, MapPin, Zap } from 'lucide-react';
import { CONFIG } from '../config';
import { useLanguage } from '../context/LanguageContext';
import { useReveal } from '../hooks/useReveal';

// Index of the step to highlight: the last step whose bounds contain now, or -1.
function getCurrentIndex(boundsList, nowMs) {
  let current = -1;
  boundsList.forEach((bounds, idx) => {
    if (nowMs >= Date.parse(bounds.start) && nowMs <= Date.parse(bounds.end)) current = idx;
  });
  return current;
}

function getStageStatus(idx, currentIdx, bounds, nowMs) {
  if (idx === currentIdx) return 'current';
  if ((currentIdx >= 0 && idx < currentIdx) || (bounds && nowMs > Date.parse(bounds.end))) return 'past';
  return 'upcoming';
}

export default function Schedule() {
  const { t } = useLanguage();
  const [timelineRef, timelineRevealed] = useReveal();
  const [venueRef, venueRevealed] = useReveal();

  const [nowMs, setNowMs] = useState(() => Date.now());

  // Re-check the active step every minute so the highlight moves without a reload.
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  const currentIdx = getCurrentIndex(CONFIG.SCHEDULE_BOUNDS, nowMs);

  return (
    <section id="schedule" className="qt-section qt-section-tinted" aria-labelledby="schedule-title">
      <div className="qt-container">
        <div className="qt-section-head">
          <p className="qt-eyebrow">{t.schedule.eyebrow}</p>
          <h2 id="schedule-title" className="qt-h2">{t.schedule.title}</h2>
          <p className="qt-lead">{t.schedule.subtitle}</p>
        </div>

        <ol
          ref={timelineRef}
          className={`qt-timeline qt-reveal ${timelineRevealed ? 'is-revealed' : ''}`}
        >
          {t.schedule.items.map((item, idx) => {
            const status = getStageStatus(idx, currentIdx, CONFIG.SCHEDULE_BOUNDS[idx], nowMs);
            return (
              <li
                key={item.date + item.title}
                className={`qt-timeline-item is-${status}`}
                aria-current={status === 'current' ? 'step' : undefined}
                style={{ '--reveal-delay': `${idx * 70}ms` }}
              >
                <div className="qt-timeline-node" aria-hidden="true">
                  {String(idx + 1).padStart(2, '0')}
                </div>
                <div className="qt-timeline-card">
                  <div className="qt-timeline-top">
                    <span className="qt-timeline-date">{item.date}</span>
                    {status === 'current' && (
                      <span className="qt-now-badge">
                        <Zap size={12} aria-hidden="true" />
                        <span>{t.schedule.nowBadge}</span>
                      </span>
                    )}
                  </div>
                  <h3>{item.title}</h3>
                  <p>{item.desc}</p>
                </div>
              </li>
            );
          })}
        </ol>

        <div
          ref={venueRef}
          className={`qt-venue-card qt-venue-card-single qt-brick-card qt-reveal ${venueRevealed ? 'is-revealed' : ''}`}
        >
          <div className="qt-venue-body">
            <div className="qt-card-tag">{t.venue.label}</div>
            <h3>{t.venue.city}</h3>
            <p>{t.venue.desc}</p>

            <div className="qt-venue-meta">
              <div className="qt-venue-date">
                <CalendarDays size={18} aria-hidden="true" />
                <span>{t.venue.dateLine}</span>
              </div>
              <div className="qt-venue-date">
                <MapPin size={18} aria-hidden="true" />
                <span>{t.venue.addressNote}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
