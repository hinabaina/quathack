import { useEffect, useRef, useState } from 'react';

let revealInitialized = false;

function isReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  );
}

function ensureRevealClass() {
  if (revealInitialized || typeof document === 'undefined') return;
  revealInitialized = true;
  if (!isReducedMotion() && typeof IntersectionObserver !== 'undefined') {
    document.documentElement.classList.add('js-reveal');
  }
}

/**
 * Observes when the attached element enters the viewport once and marks it revealed.
 * Content remains visible if IntersectionObserver is unavailable or reduced motion is enabled.
 */
export function useReveal(options = {}) {
  const { threshold = 0.02, rootMargin = '0px 0px -16px 0px' } = options;
  const ref = useRef(null);
  const [isRevealed, setIsRevealed] = useState(() => {
    if (typeof window === 'undefined') return true;
    return Boolean(isReducedMotion() || typeof IntersectionObserver === 'undefined');
  });

  useEffect(() => {
    ensureRevealClass();
    if (isRevealed) return undefined;

    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setIsRevealed(true);
      return undefined;
    }

    const rect = el.getBoundingClientRect();
    if (rect.top <= window.innerHeight && rect.bottom >= 0) {
      setIsRevealed(true);
      return undefined;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting || entry.boundingClientRect.top < window.innerHeight) {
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

/**
 * Tracks whether the referenced element is currently in/near the viewport
 * so offscreen ambient animations can pause cleanly.
 */
export function useInViewport(options = {}) {
  const { threshold = 0.01, rootMargin = '100px 0px 100px 0px' } = options;
  const ref = useRef(null);
  const [inView, setInView] = useState(true);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) {
          setInView(entry.isIntersecting);
        }
      },
      { threshold, rootMargin },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [rootMargin, threshold]);

  return [ref, inView];
}
