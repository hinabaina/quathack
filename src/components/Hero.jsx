import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUpRight, Calendar, MapPin, Timer, Users } from 'lucide-react';
import { CONFIG } from '../config';
import { useLanguage } from '../context/LanguageContext';
import { BoltMark } from './Brand';

const REG_OPEN_MS = Date.parse(CONFIG.REG_OPEN_ISO);
const REG_CLOSE_MS = Date.parse(CONFIG.REG_CLOSE_ISO);
const FINAL_DATE_MS = Date.parse(CONFIG.FINAL_DATE_ISO);

function splitDuration(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(totalSec / 86400);
  const h = Math.floor((totalSec % 86400) / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return {
    d: String(d),
    h: String(h).padStart(2, '0'),
    m: String(m).padStart(2, '0'),
    s: String(s).padStart(2, '0'),
  };
}

function renderChipIcon(type) {
  if (type === 'users') return <Users size={16} aria-hidden="true" />;
  if (type === 'calendar') return <Calendar size={16} aria-hidden="true" />;
  return <MapPin size={16} aria-hidden="true" />;
}

export default function Hero() {
  const { t } = useLanguage();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  let countdownTarget = null;
  let countdownLabel = t.hero.cdFinished;

  if (now < REG_OPEN_MS) {
    countdownTarget = REG_OPEN_MS;
    countdownLabel = t.hero.cdBeforeOpen;
  } else if (now < REG_CLOSE_MS) {
    countdownTarget = REG_CLOSE_MS;
    countdownLabel = t.hero.cdBeforeClose;
  } else if (now < FINAL_DATE_MS) {
    countdownTarget = FINAL_DATE_MS;
    countdownLabel = t.hero.cdBeforeFinal;
  }

  const cd = countdownTarget ? splitDuration(countdownTarget - now) : null;

  return (
    <section id="top" className="qt-hero" aria-labelledby="hero-title">
      <div className="qt-container">
        <div className="qt-hero-layout">
          <div className="qt-hero-copy">
            <h1 id="hero-title">
              <span className="qt-event-name">QUATATHON</span>
              <span className="qt-event-year">2026<span className="qt-stud-plate" aria-hidden="true" /></span>
              <span className="qt-hero-title">{t.hero.title}</span>
            </h1>
            <p className="qt-hero-lead">{t.hero.lead}</p>
            <div className="qt-hero-actions">
              <a href="#register" className="qt-regbtn">
                <span>{t.hero.registerBtn}</span>
                <ArrowUpRight size={19} aria-hidden="true" />
              </a>
              <a href="#about" className="qt-hero-outline">
                <span>{t.hero.aboutBtn}</span>
                <ArrowDown size={16} aria-hidden="true" />
              </a>
            </div>
          </div>
          <figure className="qt-bolt-figure">
            <div className="qt-bolt-photo">
              <img
                src="/quatathon-brick-bolt.webp"
                srcSet="/quatathon-brick-bolt-520.webp 520w, /quatathon-brick-bolt.webp 960w"
                sizes="(max-width: 739px) calc(100vw - 36px), (max-width: 1440px) 43vw, 580px"
                alt="" width="960" height="960" fetchPriority="high"
              />
            </div>
            <figcaption><BoltMark /><span>{t.hero.eyebrow}</span></figcaption>
          </figure>
          <div className="qt-cd-block">
            <p className="qt-cd-label"><Timer size={19} aria-hidden="true" />{countdownLabel}</p>
            {cd && (
              <div className="qt-cd" role="timer" aria-live="off">
                <div><b>{cd.d}</b><span>{t.hero.cdDays}</span></div>
                <div><b>{cd.h}</b><span>{t.hero.cdHours}</span></div>
                <div><b>{cd.m}</b><span>{t.hero.cdMinutes}</span></div>
                <div><b>{cd.s}</b><span>{t.hero.cdSeconds}</span></div>
              </div>
            )}
          </div>
        </div>
        <ul className="qt-hero-facts" aria-label={t.hero.eyebrow}>
          {t.hero.chips.map((chip) => (
            <li key={chip.label}>
              {renderChipIcon(chip.icon)}
              <div><strong>{chip.label}</strong><p>{chip.value}</p></div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
