import { BrainCircuit, Building2, Lightbulb } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';

export default function Tracks() {
  const { t } = useLanguage();
  const tracks = [
    { icon: BrainCircuit, title: t.tracks.track1Title, subtitle: t.tracks.track1Sub, desc: t.tracks.track1Desc },
    { icon: Building2, title: t.tracks.track2Title, subtitle: t.tracks.track2Sub, desc: t.tracks.track2Desc },
    { icon: Lightbulb, title: t.tracks.track3Title, subtitle: t.tracks.track3Sub, desc: t.tracks.track3Desc },
  ];

  return (
    <section id="tracks" className="section-block section-tinted">
      <div className="section-heading">
        <div><span className="section-kicker">{t.tracks.kicker}</span><h2>{t.tracks.title}</h2></div>
        <p>{t.tracks.subtitle}</p>
      </div>
      <div className="track-grid">
        {tracks.map(({ icon: Icon, title, subtitle, desc }, index) => (
          <article className="track-card" key={title}>
            <div className="track-card-top">
              <span className="track-icon"><Icon size={19} aria-hidden="true" /></span>
              <span className="track-index">{String(index + 1).padStart(2, '0')}</span>
            </div>
            <h3>{title}</h3>
            <h4>{subtitle}</h4>
            <p>{desc}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
