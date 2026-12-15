import { CalendarDays, Layers, Users } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';

export default function EventOverview() {
  const { t } = useLanguage();
  return (
    <section className="section-block event-overview">
      <div className="section-heading">
        <div><span className="section-kicker">{t.event.kicker}</span><h2>{t.event.title}</h2></div>
        <p>{t.event.description}</p>
      </div>
      <div className="event-facts">
        <article><Users size={18} /><div><strong>13–18</strong><span>{t.event.grades}</span></div></article>
        <article><Users size={18} /><div><strong>2–4</strong><span>{t.event.team}</span></div></article>
        <article><Layers size={18} /><div><strong>2</strong><span>{t.event.cases}</span></div></article>
      </div>
      <div className="event-date-line"><CalendarDays size={16} /><span>{t.event.date}</span></div>
    </section>
  );
}
