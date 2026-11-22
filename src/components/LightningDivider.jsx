import { useId } from 'react';
import { useReveal } from '../hooks/useReveal';

export default function LightningDivider({ variant = 'default' }) {
  const [ref, isRevealed] = useReveal({ threshold: 0.15, rootMargin: '0px 0px -20px 0px' });
  const gradId = useId();

  return (
    <div
      ref={ref}
      className={`qt-divider ${isRevealed ? 'is-revealed' : ''} ${variant === 'tinted' ? 'qt-divider-tinted' : ''}`}
      aria-hidden="true"
    >
      <svg
        className="qt-divider-svg"
        viewBox="0 0 1200 36"
        preserveAspectRatio="none"
        fill="none"
      >
        <defs>
          <linearGradient id={gradId} x1="0%" y1="50%" x2="100%" y2="50%">
            <stop offset="0%" stopColor="#7C3AED" stopOpacity="0" />
            <stop offset="35%" stopColor="#A78BFA" stopOpacity="0.65" />
            <stop offset="50%" stopColor="#F5C451" stopOpacity="0.95" />
            <stop offset="65%" stopColor="#A78BFA" stopOpacity="0.65" />
            <stop offset="100%" stopColor="#7C3AED" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path
          className="qt-divider-path"
          d="M 0 18 L 548 18 L 566 10 L 582 26 L 600 6 L 618 30 L 634 12 L 652 18 L 1200 18"
          stroke={`url(#${gradId})`}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}
