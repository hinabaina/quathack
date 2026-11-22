export function BoltMark({ className }) {
  return (
    <svg className={className} width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M13 2h8l-7.2 8H21L5 23l4.6-10H3z" />
    </svg>
  );
}

export default function Brand() {
  return <span className="qt-wordmark"><span className="qt-brand-mark"><BoltMark /></span>QUATATHON</span>;
}
