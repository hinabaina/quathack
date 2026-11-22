import { useState } from 'react';
import { ArrowUpRight, CalendarDays, Navigation, Zap } from 'lucide-react';
import { CONFIG } from '../config';
import { useLanguage } from '../context/LanguageContext';
import { useReveal } from '../hooks/useReveal';

const CAMPUS_IMAGE = '/venue-nis-aktobe.jpg';
const CAMPUS_IMAGE_SRCSET = '/venue-nis-aktobe-800.jpg 800w, /venue-nis-aktobe.jpg 1280w';

function getStageStatus(bounds, nowMs) {
  if (!bounds) return 'upcoming';
  const startMs = Date.parse(bounds.start);
  const endMs = Date.parse(bounds.end);
  if (nowMs >= startMs && nowMs <= endMs) return 'current';
  if (nowMs > endMs) return 'past';
  return 'upcoming';
}

export default function Schedule() {
  const { t } = useLanguage();
  const [headRef, headRevealed] = useReveal();
  const [timelineRef, timelineRevealed] = useReveal();
  const [venueRef, venueRevealed] = useReveal();

  const [nowMs] = useState(() => Date.now());

  return (
    <section id="schedule" className="qt-section qt-section-tinted" aria-labelledby="schedule-title">
      <div className="qt-container">
        <div
          ref={headRef}
          className={`qt-section-head qt-reveal ${headRevealed ? 'is-revealed' : ''}`}
        >
          <p className="qt-eyebrow">{t.schedule.eyebrow}</p>
          <h2 id="schedule-title" className="qt-h2">{t.schedule.title}</h2>
          <p className="qt-lead">{t.schedule.subtitle}</p>
        </div>

        <ol
          ref={timelineRef}
          className={`qt-timeline qt-reveal ${timelineRevealed ? 'is-revealed' : ''}`}
        >
          {t.schedule.items.map((item, idx) => {
            const status = getStageStatus(CONFIG.SCHEDULE_BOUNDS[idx], nowMs);
            return (
              <li
                key={item.date + item.title}
                className={`qt-timeline-item is-${status}`}
                style={{ '--reveal-delay': `${idx * 70}ms` }}
              >
                <div className="qt-timeline-node" aria-hidden="true">
                  <Zap size={13} />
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
          className={`qt-venue-card qt-reveal ${venueRevealed ? 'is-revealed' : ''}`}
        >
          <div className="qt-venue-photo">
            <img
              src={CAMPUS_IMAGE}
              srcSet={CAMPUS_IMAGE_SRCSET}
              sizes="(max-width: 1120px) calc(100vw - 32px), 512px"
              alt={t.venue.photoAlt}
              loading="lazy"
              decoding="async"
              width="1280"
              height="720"
            />
          </div>

          <div className="qt-venue-body">
            <div className="qt-card-tag">{t.venue.label}</div>
            <h3>{t.venue.school}</h3>
            <p>{t.venue.desc}</p>

            <div className="qt-venue-date">
              <CalendarDays size={18} aria-hidden="true" />
              <span>{t.venue.dateLine}</span>
            </div>

            <div className="qt-venue-actions">
              <a
                href={CONFIG.VENUE_2GIS_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="qt-btn-primary"
              >
                <Navigation size={15} aria-hidden="true" />
                <span>{t.venue.open2gis}</span>
                <ArrowUpRight size={15} aria-hidden="true" />
              </a>

              <a
                href={CONFIG.VENUE_YANDEX_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="qt-btn-secondary"
              >
                <span>{t.venue.openYandex}</span>
                <ArrowUpRight size={15} aria-hidden="true" />
              </a>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
