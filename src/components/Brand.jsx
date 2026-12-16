export function BoltMark({ className }) {
  return (
    <svg className={className} width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M13 2h8l-7.2 8H21L5 23l4.6-10H3z" />
    </svg>
  );
}

// The QUATATHON avatar: violet burst with a white bolt on black.
export function LogoMark({ className }) {
  return (
    <svg className={className} viewBox="-12 -12 124 124" aria-hidden="true">
      <rect x="-12" y="-12" width="124" height="124" rx="26" fill="#000" />
      <g fill="#8B22F5" stroke="#8B22F5" strokeWidth="4" strokeLinejoin="round">
        <path d="M1 21L8 8L41.1 35.5L31 46Z" />
        <path d="M40 7L55 14L54 26L42.9 34.6Z" />
        <path d="M76 6L100 5L100 10L67 37L63.2 39.2Z" />
        <path d="M4.5 58L10 45L30 44L33.7 54.7Z" />
        <path d="M99 79L92 92L58.9 64.5L69 54Z" />
        <path d="M60 93L45 86L46 74L57.1 65.4Z" />
        <path d="M24 94L0 95L0 90L33 63L36.8 60.8Z" />
        <path d="M95.5 42L90 55L70 56L66.3 45.3Z" />
      </g>
      <path d="M73 11L37 55L53 53L27 89L63 45L47 47Z" fill="#fff" stroke="#000" strokeWidth="5" paintOrder="stroke" />
    </svg>
  );
}

export default function Brand() {
  return <span className="qt-wordmark"><span className="qt-brand-mark"><LogoMark /></span>QUATATHON</span>;
}
