import { useInViewport } from '../hooks/useReveal';
import { BoltMark } from './Brand';

export default function LightningDivider() {
  const [ref, inView] = useInViewport();
  return (
    <div
      ref={ref}
      className={`qt-divider ${inView ? '' : 'is-offscreen'}`}
      aria-hidden="true"
    >
      <BoltMark className="qt-divider-bolt" />
    </div>
  );
}
