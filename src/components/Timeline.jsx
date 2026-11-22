import { CalendarCheck, Laptop, Users, Trophy } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';

export default function Timeline() {
  const { t } = useLanguage();
  const stages = [
    { number: '01', date: t.timeline.step1Date, title: t.timeline.step1Title, desc: t.timeline.step1Desc, Icon: CalendarCheck },
    { number: '02', date: t.timeline.step2Date, title: t.timeline.step2Title, desc: t.timeline.step2Desc, Icon: Laptop },
    { number: '03', date: t.timeline.step3Date, title: t.timeline.step3Title, desc: t.timeline.step3Desc, Icon: Users },
    { number: '04', date: t.timeline.step4Date, title: t.timeline.step4Title, desc: t.timeline.step4Desc, Icon: Trophy },
  ];

  return (
    <section id="timeline" className="section-block">
      <div className="section-heading">
        <div><span className="section-kicker">{t.timeline.kicker}</span><h2>{t.timeline.title}</h2></div>
        <p>{t.timeline.subtitle}</p>
      </div>
      <div className="timeline-grid">
        {stages.map(({ number, date, title, desc, Icon }) => (
          <article className="timeline-item" key={number}>
            <span className="timeline-icon"><Icon size={17} aria-hidden="true" /></span>
            <span className="timeline-date">{date}</span>
            <h3>{title}</h3>
            <p>{desc}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
