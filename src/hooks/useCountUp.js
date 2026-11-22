import { useEffect, useState } from 'react';

function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  );
}

/**
 * Counts up from 0 to `target` once when `active` becomes true.
 * Returns the final target immediately when reduced motion is enabled.
 */
export function useCountUp(target, active, durationMs = 900) {
  const [value, setValue] = useState(() => (prefersReducedMotion() ? target : 0));

  useEffect(() => {
    if (!active) return undefined;
    if (prefersReducedMotion() || typeof requestAnimationFrame === 'undefined') {
      return undefined;
    }

    let rafId = 0;
    const start = performance.now();

    const tick = (now) => {
      const progress = Math.min(1, (now - start) / durationMs);
      const eased = 1 - (1 - progress) ** 3;
      setValue(Math.round(target * eased));
      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [active, durationMs, target]);

  return prefersReducedMotion() ? target : value;
}

/**
 * Formats an animated integer inside a localized stat string such as
 * "850\u00A0000\u00A0₸" or "до 60", preserving prefix/suffix and spacing.
 */
export function formatCountedString(template, current, target) {
  const match = template.match(/[\d\u00A0\s]+/);
  if (!match) return template;
  const rawToken = match[0].trim();
  const formatted = current
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '\u00A0');
  if (current === target) return template;
  return template.replace(rawToken, formatted);
}
