import { useEffect, useState } from 'react';
import { Timer } from 'lucide-react';
import { CONFIG } from '../config';
import { fill, formatDateTime } from '../i18n/community';

const HOUR_MS = 3_600_000;

/** Current time of the server: offsetMs is server time minus device time. */
function useServerNow(offsetMs = 0) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return nowMs + offsetMs;
}

function Digits({ leftMs, units }) {
  const left = Math.max(0, Math.floor(leftMs / 1000));
  const parts = [
    [Math.floor(left / 86400), units.days],
    [Math.floor(left / 3600) % 24, units.hours],
    [Math.floor(left / 60) % 60, units.minutes],
    [left % 60, units.seconds],
  ];
  return parts.map(([value, unit]) => (
    <span key={unit}>
      <strong>{String(value).padStart(2, '0')}</strong>
      {unit}
    </span>
  ));
}

/** Large countdown on the page that waits for the cases. */
export function Countdown({ targetMs, offsetMs, units }) {
  const nowMs = useServerNow(offsetMs);
  return <div className="qt-case-countdown" role="timer" aria-live="off"><Digits leftMs={targetMs - nowMs} units={units} /></div>;
}

/** Time left to submit a project. The last day is highlighted, the last hour even more. */
export function DeadlineCountdown({ ct, language, deadlineIso, offsetMs, submitted = false }) {
  const nowMs = useServerNow(offsetMs);
  const iso = deadlineIso || CONFIG.SUBMISSION_DEADLINE_ISO;
  const leftMs = Date.parse(iso) - nowMs;
  const level = leftMs <= 0 ? 'over' : leftMs <= HOUR_MS ? 'last' : leftMs <= 24 * HOUR_MS ? 'soon' : 'calm';
  const label = level === 'over' ? ct.timer.over : submitted ? ct.timer.submitted : ct.timer.left;
  return (
    <div className="qt-deadline-timer" data-level={level}>
      <Timer size={22} aria-hidden="true" />
      <p>
        <strong>{label}</strong>
        <span>{fill(ct.timer.date, { date: formatDateTime(iso, language) })}</span>
      </p>
      {level !== 'over' && <div className="qt-deadline-digits" role="timer" aria-live="off"><Digits leftMs={leftMs} units={ct.units} /></div>}
    </div>
  );
}
