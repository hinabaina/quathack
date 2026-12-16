import { UserRound } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';

export default function Mentors() {
  const { t } = useLanguage();
  return (
    <section id="mentors" className="section-block mentors-section">
      <div className="section-heading">
        <div><span className="section-kicker">{t.mentors.kicker}</span><h2>{t.mentors.title}</h2></div>
      </div>
      <div className="mentor-grid">
        {[0, 1, 2, 3].map((slot) => (
          <article className="mentor-card mentor-pending" key={slot}>
            <div className="mentor-avatar"><UserRound size={20} aria-hidden="true" /></div>
            <span>{t.mentors.pending}</span>
          </article>
        ))}
      </div>
    </section>
  );
}
