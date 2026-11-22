import { ArrowUpRight, CalendarDays, Navigation } from 'lucide-react';
import { CONFIG } from '../config';
import { useLanguage } from '../context/LanguageContext';

const CAMPUS_IMAGE = '/venue-nis-aktobe.jpg';
const CAMPUS_IMAGE_SRCSET = '/venue-nis-aktobe-800.jpg 800w, /venue-nis-aktobe.jpg 1280w';

export default function Location() {
  const { t } = useLanguage();

  return (
    <section id="venue" className="qt-section qt-section-tinted">
      <div className="qt-container">
        <h2 className="qt-h2">{t.venue.title}</h2>
        <p className="qt-lead">{t.venue.subtitle}</p>

        <div className="qt-venue-card">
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
                {t.venue.open2gis}
                <ArrowUpRight size={15} aria-hidden="true" />
              </a>

              <a
                href={CONFIG.VENUE_YANDEX_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="qt-btn-secondary"
              >
                {t.venue.openYandex}
                <ArrowUpRight size={15} aria-hidden="true" />
              </a>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
