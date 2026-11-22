import { useEffect, useRef, useState } from 'react';
import '../styles/brick-buddy.css';

/**
 * BrickBuddy - Friendly brick figure mascot for QUATATHON 2026.
 *
 * @param {Object} props
 * @param {'wave' | 'bolt' | 'laptop'} [props.pose='wave'] - Character pose
 * @param {number} [props.size=160] - Width in px (aspect ratio preserved 180:220)
 * @param {string} [props.title] - Accessible label (sets role="img", otherwise aria-hidden="true")
 * @param {string} [props.className=''] - Additional CSS classes
 */
export default function BrickBuddy({
  pose = 'wave',
  size = 160,
  title,
  className = '',
}) {
  const rootRef = useRef(null);
  const [isVisible, setIsVisible] = useState(
    () => typeof IntersectionObserver === 'undefined'
  );

  useEffect(() => {
    const node = rootRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        setIsVisible(Boolean(entry?.isIntersecting));
      },
      { threshold: 0.01 }
    );

    observer.observe(node);

    return () => {
      observer.disconnect();
    };
  }, []);

  const normalizedPose = ['wave', 'bolt', 'laptop'].includes(pose)
    ? pose
    : 'wave';

  const width = Math.max(1, Number(size) || 160);
  const height = Math.round((width * 220) / 180);

  const containerClasses = [
    'qt-brick-buddy',
    `qt-brick-buddy--${normalizedPose}`,
    isVisible ? 'is-visible' : 'is-paused',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <span
      ref={rootRef}
      className={containerClasses}
      style={{
        width: `${width}px`,
        height: `${height}px`,
        aspectRatio: '180 / 220',
      }}
      {...(title
        ? { role: 'img', 'aria-label': title }
        : { 'aria-hidden': 'true' })}
    >
      <svg
        className="qt-buddy-svg"
        viewBox="0 0 180 220"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        width={width}
        height={height}
      >
        {title ? <title>{title}</title> : null}

        <defs>
          {/* Brand Purple Body Gradient */}
          <linearGradient id="bb-purple-body" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#8B5CF6" />
            <stop offset="100%" stopColor="#6D28D9" />
          </linearGradient>

          {/* Dark Charcoal / Black Details Gradient */}
          <linearGradient id="bb-black-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#27272A" />
            <stop offset="100%" stopColor="#09090B" />
          </linearGradient>

          {/* Screen Display Gradient */}
          <linearGradient id="bb-screen-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#1E1B4B" />
            <stop offset="100%" stopColor="#0F172A" />
          </linearGradient>
        </defs>

        <g className="qt-buddy-character">
          {/* Ground Contact Shadow */}
          <ellipse
            cx="90"
            cy="208"
            rx="42"
            ry="6"
            fill="#000000"
            opacity="0.16"
            className="buddy-ground-shadow"
          />

          {/* Lower Body: Legs, Feet, Hips (Fixed firmly to ground) */}
          <g className="buddy-lower-body">
            {/* Pelvis Block */}
            <rect
              x="62"
              y="152"
              width="56"
              height="10"
              rx="2"
              fill="url(#bb-black-grad)"
              stroke="#3F3F46"
              strokeWidth="1.5"
            />

            {/* Left Leg */}
            <rect
              x="63"
              y="160"
              width="24"
              height="34"
              rx="2"
              fill="url(#bb-black-grad)"
              stroke="#3F3F46"
              strokeWidth="1.5"
            />
            <line
              x1="64"
              y1="178"
              x2="86"
              y2="178"
              stroke="#52525B"
              strokeWidth="1.5"
            />
            {/* Left Boot */}
            <rect
              x="60"
              y="192"
              width="27"
              height="14"
              rx="3"
              fill="url(#bb-black-grad)"
              stroke="#3F3F46"
              strokeWidth="1.5"
            />
            <line
              x1="62"
              y1="204"
              x2="85"
              y2="204"
              stroke="#71717A"
              strokeWidth="1.2"
            />
            <rect
              x="63"
              y="194"
              width="7"
              height="3"
              rx="1"
              fill="#71717A"
              opacity="0.6"
            />

            {/* Right Leg */}
            <rect
              x="93"
              y="160"
              width="24"
              height="34"
              rx="2"
              fill="url(#bb-black-grad)"
              stroke="#3F3F46"
              strokeWidth="1.5"
            />
            <line
              x1="94"
              y1="178"
              x2="116"
              y2="178"
              stroke="#52525B"
              strokeWidth="1.5"
            />
            {/* Right Boot */}
            <rect
              x="93"
              y="192"
              width="27"
              height="14"
              rx="3"
              fill="url(#bb-black-grad)"
              stroke="#3F3F46"
              strokeWidth="1.5"
            />
            <line
              x1="95"
              y1="204"
              x2="118"
              y2="204"
              stroke="#71717A"
              strokeWidth="1.2"
            />
            <rect
              x="110"
              y="194"
              width="7"
              height="3"
              rx="1"
              fill="#71717A"
              opacity="0.6"
            />
          </g>

          {/* Upper Body (Bobs gently with breathing animation) */}
          <g className="buddy-upper-body">
            {/* Belt & Buckle */}
            <rect
              x="60"
              y="144"
              width="60"
              height="9"
              rx="2"
              fill="#18181B"
              stroke="#3F3F46"
              strokeWidth="1.5"
            />
            <rect
              x="84"
              y="145"
              width="12"
              height="7"
              rx="1.5"
              fill="#38BDF8"
              stroke="#FFFFFF"
              strokeWidth="0.8"
            />
            <line
              x1="90"
              y1="146"
              x2="90"
              y2="151"
              stroke="#FFFFFF"
              strokeWidth="0.8"
            />

            {/* Torso Block */}
            <rect
              x="60"
              y="98"
              width="60"
              height="46"
              rx="4"
              fill="url(#bb-purple-body)"
              stroke="#4C1D95"
              strokeWidth="1.8"
            />
            {/* Shoulder Highlight */}
            <rect
              x="62"
              y="99"
              width="56"
              height="4"
              rx="2"
              fill="#A78BFA"
              opacity="0.7"
            />
            {/* Torso Side Bevel */}
            <path
              d="M 117,101 L 119,141 L 115,141 L 115,101 Z"
              fill="#4C1D95"
              opacity="0.4"
            />

            {/* Quatathon Lightning Emblem on Chest */}
            <path
              d="M 91,107 L 82,121 L 88,121 L 84,134 L 99,118 L 92,118 Z"
              fill="#FFFFFF"
              stroke="#38BDF8"
              strokeWidth="1.2"
              strokeLinejoin="round"
              className="buddy-chest-emblem"
            />
            <path
              d="M 90,111 L 85,120 L 89,120 L 87,128 L 95,119 L 91,119 Z"
              fill="#E0F2FE"
            />

            {/* Neck Connector */}
            <rect
              x="83"
              y="92"
              width="14"
              height="7"
              rx="1.5"
              fill="#5B21B6"
              stroke="#2E1065"
              strokeWidth="1.5"
            />

            {/* Head Stud (Single block stud on top) */}
            <rect
              x="80"
              y="44"
              width="20"
              height="9"
              rx="2.5"
              fill="#7C3AED"
              stroke="#4C1D95"
              strokeWidth="1.5"
            />
            <ellipse
              cx="90"
              cy="46"
              rx="8"
              ry="2"
              fill="#A78BFA"
              opacity="0.9"
            />

            {/* Head Main Block */}
            <rect
              x="64"
              y="52"
              width="52"
              height="42"
              rx="5"
              fill="#6D28D9"
              stroke="#3B0764"
              strokeWidth="1.8"
            />

            {/* White Face Plate */}
            <rect
              x="67"
              y="55"
              width="46"
              height="36"
              rx="4"
              fill="#FFFFFF"
              stroke="#E2E8F0"
              strokeWidth="1.5"
            />
            <path d="M 68,57 L 112,57 L 112,59 L 68,59 Z" fill="#F1F5F9" />

            {/* Eyes (Blinking Animation) */}
            <g className="buddy-eyes">
              {/* Left Eye */}
              <circle cx="78" cy="71" r="3.8" fill="#0F172A" />
              <circle cx="76.5" cy="69.5" r="1.3" fill="#FFFFFF" />
              {/* Right Eye */}
              <circle cx="102" cy="71" r="3.8" fill="#0F172A" />
              <circle cx="100.5" cy="69.5" r="1.3" fill="#FFFFFF" />
            </g>

            {/* Cheeks */}
            <ellipse
              cx="72"
              cy="78"
              rx="3.2"
              ry="2"
              fill="#DDD6FE"
              opacity="0.8"
            />
            <ellipse
              cx="108"
              cy="78"
              rx="3.2"
              ry="2"
              fill="#DDD6FE"
              opacity="0.8"
            />

            {/* Friendly Smile */}
            <path
              d="M 83,78 Q 90,85 97,78"
              fill="none"
              stroke="#0F172A"
              strokeWidth="2.2"
              strokeLinecap="round"
            />

            {/* Original Tech Headphones */}
            <path
              d="M 63,70 C 63,47 117,47 117,70"
              fill="none"
              stroke="#18181B"
              strokeWidth="4.5"
              strokeLinecap="round"
            />
            <path
              d="M 74,50 C 82,47 98,47 106,50"
              fill="none"
              stroke="#5B21B6"
              strokeWidth="2"
              strokeLinecap="round"
            />
            {/* Left Earcup */}
            <rect
              x="58"
              y="63"
              width="8"
              height="20"
              rx="3"
              fill="#18181B"
              stroke="#3F3F46"
              strokeWidth="1.2"
            />
            <rect
              x="60"
              y="67"
              width="2.5"
              height="12"
              rx="1"
              fill="#38BDF8"
              className="buddy-led"
            />
            {/* Right Earcup */}
            <rect
              x="114"
              y="63"
              width="8"
              height="20"
              rx="3"
              fill="#18181B"
              stroke="#3F3F46"
              strokeWidth="1.2"
            />
            <rect
              x="115.5"
              y="67"
              width="2.5"
              height="12"
              rx="1"
              fill="#38BDF8"
              className="buddy-led"
            />

            {/* Pose-Specific Arms, Hands & Props */}
            {normalizedPose === 'wave' && (
              <g className="buddy-pose-wave">
                {/* Left Arm (Relaxed at side) */}
                <rect
                  x="46"
                  y="100"
                  width="14"
                  height="22"
                  rx="3"
                  fill="url(#bb-purple-body)"
                  stroke="#4C1D95"
                  strokeWidth="1.5"
                />
                <rect
                  x="44"
                  y="120"
                  width="14"
                  height="20"
                  rx="3"
                  fill="url(#bb-purple-body)"
                  stroke="#4C1D95"
                  strokeWidth="1.5"
                />
                <rect
                  x="44"
                  y="138"
                  width="14"
                  height="4"
                  rx="1"
                  fill="#18181B"
                  stroke="#3F3F46"
                  strokeWidth="1"
                />
                {/* Square Left Hand */}
                <rect
                  x="43"
                  y="142"
                  width="16"
                  height="14"
                  rx="2"
                  fill="#FFFFFF"
                  stroke="#CBD5E1"
                  strokeWidth="1.5"
                />
                <rect
                  x="47"
                  y="148"
                  width="8"
                  height="8"
                  rx="1"
                  fill="#F1F5F9"
                  stroke="#94A3B8"
                  strokeWidth="1"
                />

                {/* Right Arm (Raised & Waving) */}
                <g className="buddy-waving-arm">
                  <path
                    d="M 118,102 L 134,80 L 144,88 L 126,110 Z"
                    fill="url(#bb-purple-body)"
                    stroke="#4C1D95"
                    strokeWidth="1.5"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M 134,80 L 142,56 L 154,60 L 144,88 Z"
                    fill="url(#bb-purple-body)"
                    stroke="#4C1D95"
                    strokeWidth="1.5"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M 140,56 L 142,50 L 154,54 L 152,60 Z"
                    fill="#18181B"
                    stroke="#3F3F46"
                    strokeWidth="1"
                  />
                  {/* Square Right Hand Held High */}
                  <rect
                    x="141"
                    y="34"
                    width="16"
                    height="16"
                    rx="2.5"
                    fill="#FFFFFF"
                    stroke="#CBD5E1"
                    strokeWidth="1.5"
                  />
                  <rect
                    x="145"
                    y="34"
                    width="8"
                    height="8"
                    rx="1"
                    fill="#F1F5F9"
                    stroke="#94A3B8"
                    strokeWidth="1"
                  />

                  {/* Energy Wave Lines */}
                  <g className="buddy-wave-lines">
                    <path
                      d="M 163,30 C 166,35 166,42 163,48"
                      fill="none"
                      stroke="#38BDF8"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                    />
                    <path
                      d="M 168,34 C 171,38 171,43 168,47"
                      fill="none"
                      stroke="#A78BFA"
                      strokeWidth="1.2"
                      strokeLinecap="round"
                      opacity="0.8"
                    />
                    <circle cx="160" cy="22" r="1.8" fill="#38BDF8" />
                  </g>
                </g>
              </g>
            )}

            {normalizedPose === 'bolt' && (
              <g className="buddy-pose-bolt">
                {/* Left Arm Raised */}
                <path
                  d="M 62,102 L 46,78 L 56,70 L 72,92 Z"
                  fill="url(#bb-purple-body)"
                  stroke="#4C1D95"
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                />
                <path
                  d="M 46,78 L 62,48 L 72,54 L 56,84 Z"
                  fill="url(#bb-purple-body)"
                  stroke="#4C1D95"
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                />
                <rect
                  x="62"
                  y="44"
                  width="10"
                  height="5"
                  rx="1"
                  fill="#18181B"
                  stroke="#3F3F46"
                  strokeWidth="1"
                  transform="rotate(20 67 46)"
                />
                {/* Square Left Hand */}
                <rect
                  x="58"
                  y="32"
                  width="15"
                  height="14"
                  rx="2"
                  fill="#FFFFFF"
                  stroke="#CBD5E1"
                  strokeWidth="1.5"
                  transform="rotate(15 65 39)"
                />
                <rect
                  x="62"
                  y="32"
                  width="7"
                  height="6"
                  rx="1"
                  fill="#F1F5F9"
                  stroke="#94A3B8"
                  strokeWidth="1"
                  transform="rotate(15 65 39)"
                />

                {/* Right Arm Raised */}
                <path
                  d="M 118,102 L 134,78 L 124,70 L 108,92 Z"
                  fill="url(#bb-purple-body)"
                  stroke="#4C1D95"
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                />
                <path
                  d="M 134,78 L 118,48 L 108,54 L 124,84 Z"
                  fill="url(#bb-purple-body)"
                  stroke="#4C1D95"
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                />
                <rect
                  x="108"
                  y="44"
                  width="10"
                  height="5"
                  rx="1"
                  fill="#18181B"
                  stroke="#3F3F46"
                  strokeWidth="1"
                  transform="rotate(-20 113 46)"
                />
                {/* Square Right Hand */}
                <rect
                  x="107"
                  y="32"
                  width="15"
                  height="14"
                  rx="2"
                  fill="#FFFFFF"
                  stroke="#CBD5E1"
                  strokeWidth="1.5"
                  transform="rotate(-15 114 39)"
                />
                <rect
                  x="111"
                  y="32"
                  width="7"
                  height="6"
                  rx="1"
                  fill="#F1F5F9"
                  stroke="#94A3B8"
                  strokeWidth="1"
                  transform="rotate(-15 114 39)"
                />

                {/* Big Energetic Lightning Bolt Above Head */}
                <g className="buddy-held-bolt">
                  <path
                    d="M 52,6 L 104,6 L 86,20 L 136,20 L 76,42 L 90,28 L 44,28 Z"
                    fill="#FFFFFF"
                    stroke="#38BDF8"
                    strokeWidth="2"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M 58,9 L 98,9 L 84,20 L 126,20 L 80,37 L 91,27 L 52,27 Z"
                    fill="#E0F2FE"
                  />

                  {/* Crackling Energy Sparks */}
                  <polygon
                    points="36,16 38,11 40,16 38,21"
                    fill="#38BDF8"
                    className="buddy-spark buddy-spark-1"
                  />
                  <polygon
                    points="144,12 146,7 148,12 146,17"
                    fill="#FDE047"
                    className="buddy-spark buddy-spark-2"
                  />
                  <polygon
                    points="142,34 144,30 146,34 144,38"
                    fill="#38BDF8"
                    className="buddy-spark buddy-spark-3"
                  />
                </g>
              </g>
            )}

            {normalizedPose === 'laptop' && (
              <g className="buddy-pose-laptop">
                {/* Left Arm Holding/Angled Forward */}
                <path
                  d="M 62,100 L 48,118 L 60,124 L 72,106 Z"
                  fill="url(#bb-purple-body)"
                  stroke="#4C1D95"
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                />
                <path
                  d="M 48,118 L 66,128 L 72,120 L 58,114 Z"
                  fill="url(#bb-purple-body)"
                  stroke="#4C1D95"
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                />

                {/* Right Arm Holding/Angled Forward */}
                <path
                  d="M 118,100 L 132,118 L 120,124 L 108,106 Z"
                  fill="url(#bb-purple-body)"
                  stroke="#4C1D95"
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                />
                <path
                  d="M 132,118 L 114,128 L 108,120 L 122,114 Z"
                  fill="url(#bb-purple-body)"
                  stroke="#4C1D95"
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                />

                {/* Laptop Unit */}
                <g className="buddy-laptop">
                  {/* Laptop Display (Tilted Open) */}
                  <rect
                    x="66"
                    y="100"
                    width="48"
                    height="24"
                    rx="2.5"
                    fill="#18181B"
                    stroke="#4C1D95"
                    strokeWidth="1.5"
                  />
                  <rect
                    x="68"
                    y="102"
                    width="44"
                    height="20"
                    rx="1.5"
                    fill="url(#bb-screen-grad)"
                    className="buddy-screen-glow"
                  />

                  {/* Syntax Code Lines */}
                  <rect
                    x="71"
                    y="105"
                    width="10"
                    height="2"
                    rx="0.5"
                    fill="#C084FC"
                  />
                  <rect
                    x="83"
                    y="105"
                    width="14"
                    height="2"
                    rx="0.5"
                    fill="#38BDF8"
                  />
                  <rect
                    x="74"
                    y="109"
                    width="20"
                    height="2"
                    rx="0.5"
                    fill="#F8FAFC"
                  />
                  <rect
                    x="74"
                    y="113"
                    width="12"
                    height="2"
                    rx="0.5"
                    fill="#4ADE80"
                  />
                  <rect
                    x="71"
                    y="117"
                    width="16"
                    height="2"
                    rx="0.5"
                    fill="#F472B6"
                  />

                  {/* Glowing Screen Mini Logo */}
                  <path
                    d="M 106,104 L 102,109 L 104.5,109 L 103,113 L 108,108 L 105.5,108 Z"
                    fill="#38BDF8"
                  />

                  {/* Laptop Base & Keyboard */}
                  <polygon
                    points="64,124 116,124 122,138 58,138"
                    fill="#18181B"
                    stroke="#3F3F46"
                    strokeWidth="1.2"
                  />
                  <polygon
                    points="58,138 122,138 122,141 58,141"
                    fill="#09090B"
                    stroke="#27272A"
                    strokeWidth="1"
                  />
                  {/* Keyboard Rows */}
                  <rect
                    x="66"
                    y="126"
                    width="48"
                    height="3"
                    rx="0.5"
                    fill="#4C1D95"
                    opacity="0.8"
                  />
                  <rect
                    x="65"
                    y="130"
                    width="50"
                    height="3"
                    rx="0.5"
                    fill="#6D28D9"
                    opacity="0.8"
                  />
                  {/* Trackpad */}
                  <rect
                    x="84"
                    y="134"
                    width="12"
                    height="3"
                    rx="0.5"
                    fill="#3F3F46"
                  />
                </g>

                {/* Animated Typing Square Hands */}
                <g className="buddy-hand-left">
                  <rect
                    x="68"
                    y="123"
                    width="14"
                    height="11"
                    rx="2"
                    fill="#FFFFFF"
                    stroke="#CBD5E1"
                    strokeWidth="1.2"
                  />
                  <rect
                    x="71"
                    y="127"
                    width="8"
                    height="6"
                    rx="1"
                    fill="#F1F5F9"
                  />
                </g>

                <g className="buddy-hand-right">
                  <rect
                    x="98"
                    y="123"
                    width="14"
                    height="11"
                    rx="2"
                    fill="#FFFFFF"
                    stroke="#CBD5E1"
                    strokeWidth="1.2"
                  />
                  <rect
                    x="101"
                    y="127"
                    width="8"
                    height="6"
                    rx="1"
                    fill="#F1F5F9"
                  />
                </g>
              </g>
            )}
          </g>
        </g>
      </svg>
    </span>
  );
}
