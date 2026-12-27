import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Calendar, LayoutDashboard, MapPin, Sparkles, Timer, Users } from 'lucide-react';
import { CONFIG } from '../config';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { useInViewport } from '../hooks/useReveal';
import { BoltMark } from './Brand';
import BrickBoltHero from './BrickBoltHero';
import BrickBuddy from './BrickBuddy';

const REG_OPEN_MS = Date.parse(CONFIG.REG_OPEN_ISO);
const REG_CLOSE_MS = Date.parse(CONFIG.REG_CLOSE_ISO);
const FEE_FREE_UNTIL_MS = Date.parse(CONFIG.FEE_FREE_UNTIL_ISO);
const SUBMISSION_DEADLINE_MS = Date.parse(CONFIG.SUBMISSION_DEADLINE_ISO);
const FINAL_DATE_MS = Date.parse(CONFIG.FINAL_DATE_ISO);

const HERO_SPARKS = [
  { x: '12%', y: '22%', s: 4, d: '0s', t: '5.4s' },
  { x: '28%', y: '68%', s: 3, d: '-1.8s', t: '6.2s' },
  { x: '44%', y: '18%', s: 5, d: '-2.6s', t: '5.8s' },
  { x: '62%', y: '78%', s: 3, d: '-0.9s', t: '6.6s' },
  { x: '78%', y: '15%', s: 4, d: '-3.1s', t: '5.2s' },
  { x: '88%', y: '56%', s: 3, d: '-4.0s', t: '6.4s' },
  { x: '19%', y: '44%', s: 3, d: '-2.2s', t: '7.0s' },
  { x: '54%', y: '42%', s: 4, d: '-1.1s', t: '5.6s' },
  { x: '71%', y: '34%', s: 3, d: '-3.6s', t: '6.1s' },
  { x: '36%', y: '84%', s: 4, d: '-0.5s', t: '5.9s' },
];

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
  const { signedIn } = useAuth();
  const [now, setNow] = useState(() => Date.now());
  const [heroRef, heroInView] = useInViewport();
  const magRef = useRef(null);
  const magRafRef = useRef(0);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => () => {
    if (magRafRef.current) cancelAnimationFrame(magRafRef.current);
  }, []);

  const handleMagneticMove = useCallback((event) => {
    if (event.pointerType !== 'mouse') return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const el = magRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const dx = ((event.clientX - rect.left) / rect.width - 0.5) * 7;
    const dy = ((event.clientY - rect.top) / rect.height - 0.5) * 5;
    if (magRafRef.current) cancelAnimationFrame(magRafRef.current);
    magRafRef.current = requestAnimationFrame(() => {
      el.style.setProperty('--mx', `${dx.toFixed(2)}px`);
      el.style.setProperty('--my', `${dy.toFixed(2)}px`);
    });
  }, []);

  const handleMagneticLeave = useCallback(() => {
    const el = magRef.current;
    if (!el) return;
    el.style.setProperty('--mx', '0px');
    el.style.setProperty('--my', '0px');
  }, []);

  let countdownTarget = null;
  let countdownLabel = t.hero.cdFinished;

  if (now < REG_OPEN_MS) {
    countdownTarget = REG_OPEN_MS;
    countdownLabel = t.hero.cdBeforeOpen;
  } else if (now < REG_CLOSE_MS) {
    countdownTarget = REG_CLOSE_MS;
    countdownLabel = t.hero.cdBeforeClose;
  } else if (now < SUBMISSION_DEADLINE_MS) {
    countdownTarget = SUBMISSION_DEADLINE_MS;
    countdownLabel = t.hero.cdBeforeSubmit;
  } else if (now < FINAL_DATE_MS) {
    countdownTarget = FINAL_DATE_MS;
    countdownLabel = t.hero.cdBeforeFinal;
  }

  const cd = countdownTarget ? splitDuration(countdownTarget - now) : null;
  // The fee badge is shown while registration is not closed; after FEE_FREE_UNTIL it switches to the paid text.
  const showFeeBadge = now <= REG_CLOSE_MS;
  const isEarlyFree = now <= FEE_FREE_UNTIL_MS;
  const feeBadgeText = isEarlyFree ? t.hero.feeEarlyBadge : t.hero.feePaidBadge;

  return (
    <section
      id="top"
      ref={heroRef}
      className={`qt-hero ${heroInView ? '' : 'is-offscreen'}`}
      aria-labelledby="hero-title"
    >
      <div className="qt-hero-bg" aria-hidden="true">
        <div className="qt-hero-grid" />
        <div className="qt-hero-scanline" />
        <div className="qt-hero-sparks">
          {HERO_SPARKS.map((spark, idx) => (
            <span
              key={idx}
              className="qt-hero-spark"
              style={{
                '--sx': spark.x,
                '--sy': spark.y,
                '--ss': `${spark.s}px`,
                '--sd': spark.d,
                '--st': spark.t,
              }}
            />
          ))}
        </div>
      </div>

      <div className="qt-container">
        <div className="qt-hero-layout">
          <div className="qt-hero-copy">
            <h1 id="hero-title">
              <span className="qt-event-name">QUATATHON</span>
              <span className="qt-event-year">2027<span className="qt-stud-plate" aria-hidden="true" /></span>
              <span className="qt-hero-title">{t.hero.title}</span>
            </h1>
            <div className="qt-hero-prize">
              <strong className="qt-hero-prize-amount">{t.hero.prizeAmount}</strong>
              <div className="qt-hero-prize-details">
                <div className="qt-hero-prize-label-row">
                  <span className="qt-hero-prize-badge">
                    <BoltMark className="qt-hero-prize-bolt" />
                    <span>{t.hero.prizeLabel}</span>
                  </span>
                  <span className="qt-hero-prize-stud" aria-hidden="true" />
                </div>
                <span className="qt-hero-prize-note">{t.hero.prizeNote}</span>
              </div>
            </div>
            <p className="qt-hero-lead">{t.hero.lead}</p>
            {showFeeBadge && (
              <p className={`qt-hero-fee-badge ${isEarlyFree ? 'is-free' : 'is-paid'}`}>
                <Sparkles size={15} aria-hidden="true" />
                <span>{feeBadgeText}</span>
              </p>
            )}
            <div className="qt-hero-actions">
              {signedIn ? (
                <Link
                  ref={magRef}
                  to="/cabinet"
                  className="qt-regbtn qt-magnetic"
                  onPointerMove={handleMagneticMove}
                  onPointerLeave={handleMagneticLeave}
                >
                  <span>{t.portal.nav.cabinet}</span>
                  <LayoutDashboard size={19} aria-hidden="true" />
                </Link>
              ) : (
                <Link
                  ref={magRef}
                  to="/login"
                  className="qt-regbtn qt-magnetic"
                  onPointerMove={handleMagneticMove}
                  onPointerLeave={handleMagneticLeave}
                >
                  <span>{t.portal.nav.login}</span>
                  <ArrowUpRight size={19} aria-hidden="true" />
                </Link>
              )}
              <Link to="/people" className="qt-hero-outline">
                <span>{t.hero.teamsBtn}</span>
                <Users size={16} aria-hidden="true" />
              </Link>
            </div>
          </div>

          <figure className="qt-bolt-figure">
            <div className="qt-bolt-photo">
              <BrickBoltHero paused={!heroInView} />
              <div className="qt-hero-buddy-wrap" aria-hidden="true">
                <BrickBuddy pose="bolt" size={112} className="qt-hero-buddy" />
              </div>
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
