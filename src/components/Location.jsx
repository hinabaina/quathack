import { CalendarDays, MapPin } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';

export default function Location() {
  const { t } = useLanguage();

  return (
    <section id="venue" className="qt-section qt-section-tinted">
      <div className="qt-container">
        <div className="qt-venue-card qt-venue-card-single">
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
