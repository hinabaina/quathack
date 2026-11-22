import { useEffect, useRef, useState } from 'react';

let revealInitialized = false;

function ensureRevealClass() {
  if (revealInitialized || typeof document === 'undefined') return;
  revealInitialized = true;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (!reduced && typeof IntersectionObserver !== 'undefined') {
    document.documentElement.classList.add('js-reveal');
  }
}

/**
 * Observes when the attached element enters the viewport once and marks it revealed.
 * Content remains visible if IntersectionObserver is unavailable or reduced motion is enabled.
 */
export function useReveal(options = {}) {
  const { threshold = 0.08, rootMargin = '0px 0px -40px 0px' } = options;
  const ref = useRef(null);
  const [isRevealed, setIsRevealed] = useState(() => {
    if (typeof window === 'undefined') return true;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    return Boolean(reduced || typeof IntersectionObserver === 'undefined');
  });

  useEffect(() => {
    ensureRevealClass();
    if (isRevealed) return undefined;

    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setIsRevealed(true);
      return undefined;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setIsRevealed(true);
            observer.disconnect();
            break;
          }
        }
      },
      { threshold, rootMargin },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [isRevealed, rootMargin, threshold]);

  return [ref, isRevealed];
}
