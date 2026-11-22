import { useEffect, useState } from 'react';
import { Calendar, ChevronRight, MapPin, Users, Zap } from 'lucide-react';
import { CONFIG } from '../config';
import { useLanguage } from '../context/LanguageContext';
import HeroEnergy from './HeroEnergy';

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
      <HeroEnergy />
      <div className="qt-hero-scrim" aria-hidden="true" />

      <div className="qt-hero-inner">
        <p className="qt-hero-eyebrow">{t.hero.eyebrow}</p>

        <div className="qt-hero-wordmark-wrap">
          <img
            src="/wordmark.png"
            alt="QUATATHON"
            className="qt-hero-wordmark"
            width="857"
            height="183"
          />
          <span className="qt-hero-year">2026</span>
        </div>

        <h1 id="hero-title" className="qt-hero-title">{t.hero.title}</h1>
        <p className="qt-hero-lead">{t.hero.lead}</p>

        <ul className="qt-hero-chips" aria-label={t.hero.eyebrow}>
          {t.hero.chips.map((chip) => (
            <li className="qt-hero-chip" key={chip.label}>
              <span className="qt-hero-chip-icon">{renderChipIcon(chip.icon)}</span>
              <span className="qt-hero-chip-text">
                <strong>{chip.label}</strong> — {chip.value}
              </span>
            </li>
          ))}
        </ul>

        <div className="qt-cd-block">
          <p className="qt-cd-label">{countdownLabel}</p>
          {cd && (
            <div className="qt-cd" role="timer" aria-live="off">
              <div><b>{cd.d}</b><span>{t.hero.cdDays}</span></div>
              <div><b>{cd.h}</b><span>{t.hero.cdHours}</span></div>
              <div><b>{cd.m}</b><span>{t.hero.cdMinutes}</span></div>
              <div><b>{cd.s}</b><span>{t.hero.cdSeconds}</span></div>
            </div>
          )}
        </div>

        <div className="qt-hero-actions">
          <a href="#register" className="qt-regbtn qt-btn-zap">
            <Zap size={19} aria-hidden="true" />
            <span>{t.hero.registerBtn}</span>
          </a>
          <a href="#about" className="qt-hero-outline">
            <span>{t.hero.aboutBtn}</span>
            <ChevronRight size={17} aria-hidden="true" />
          </a>
        </div>
      </div>
    </section>
  );
}
