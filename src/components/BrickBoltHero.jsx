/**
 * Brick-built lightning emblem in Purple / Black / White SVG + CSS.
 * Assembles brick-by-brick on mount and runs a GPU-composited energy pulse when visible.
 */
const BRICKS = [
  // Row 1 (top right shoulder)
  { x: 224, y: 46, w: 96, h: 34, studs: 3, tone: 'mid', i: 0 },
  // Row 2
  { x: 192, y: 80, w: 96, h: 34, studs: 3, tone: 'bright', i: 1 },
  // Row 3
  { x: 160, y: 114, w: 96, h: 34, studs: 3, tone: 'white', i: 2 },
  // Row 4
  { x: 128, y: 148, w: 96, h: 34, studs: 3, tone: 'bright', i: 3 },
  // Row 5 (wide center crossbar)
  { x: 96, y: 182, w: 128, h: 34, studs: 4, tone: 'white', i: 4 },
  { x: 224, y: 182, w: 112, h: 34, studs: 3, tone: 'mid', i: 5 },
  // Row 6 (lower diagonal)
  { x: 196, y: 216, w: 112, h: 34, studs: 3, tone: 'bright', i: 6 },
  // Row 7
  { x: 168, y: 250, w: 96, h: 34, studs: 3, tone: 'white', i: 7 },
  // Row 8
  { x: 140, y: 284, w: 88, h: 34, studs: 2, tone: 'mid', i: 8 },
  // Row 9 (tip)
  { x: 112, y: 318, w: 68, h: 34, studs: 2, tone: 'deep', i: 9 },
  { x: 96, y: 352, w: 46, h: 30, studs: 1, tone: 'bright', i: 10 },
];

const TONE_FILLS = {
  deep: { body: '#4C1D95', top: '#6D28D9', stud: '#7C3AED', stroke: '#1E1038' },
  mid: { body: '#6D28D9', top: '#8B5CF6', stud: '#A78BFA', stroke: '#1B1130' },
  bright: { body: '#7C3AED', top: '#A78BFA', stud: '#C4B5FD', stroke: '#1F1238' },
  white: { body: '#EDE9FE', top: '#FFFFFF', stud: '#DDD6FE', stroke: '#3B1E6D' },
};

const BASE_STUDS = [];
for (let row = 0; row < 5; row += 1) {
  for (let col = 0; col < 5; col += 1) {
    BASE_STUDS.push({ cx: 68 + col * 76, cy: 68 + row * 76 });
  }
}

export default function BrickBoltHero({ paused = false }) {
  return (
    <div className={`qt-brick-bolt-stage ${paused ? 'is-paused' : ''}`} aria-hidden="true">
      <div className="qt-brick-bolt-aura" />
      <svg
        className="qt-brick-bolt-svg"
        viewBox="0 0 440 440"
        width="440"
        height="440"
        fill="none"
      >
        {/* Dark tech baseplate with subtle studs */}
        <rect
          x="16"
          y="16"
          width="408"
          height="408"
          rx="18"
          fill="#100E18"
          stroke="#2E2646"
          strokeWidth="2"
        />
        <g opacity="0.55">
          {BASE_STUDS.map((s) => (
            <circle
              key={`${s.cx}-${s.cy}`}
              cx={s.cx}
              cy={s.cy}
              r="7"
              fill="#191528"
              stroke="#2C2346"
              strokeWidth="1.5"
            />
          ))}
        </g>

        {/* Circuit accent traces */}
        <path
          d="M44 104 H102 L124 82 M396 336 H334 L310 360 M48 342 H88 M344 92 H392"
          stroke="#4C1D95"
          strokeWidth="2"
          strokeLinecap="round"
          opacity="0.6"
        />

        {/* Occasional electric strike arc */}
        <path
          className="qt-bolt-strike-arc"
          d="M278 44 L224 128 L256 144 L172 248 L210 264 L118 386"
          stroke="#E9D5FF"
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Brick-built lightning assembly */}
        <g className="qt-brick-bolt-group">
          {BRICKS.map((brick) => {
            const palette = TONE_FILLS[brick.tone];
            const studSpacing = brick.w / (brick.studs + 0.4);
            const studStart = brick.x + (brick.w - studSpacing * (brick.studs - 1)) / 2;
            const studs = Array.from({ length: brick.studs }, (_, idx) => studStart + idx * studSpacing);

            return (
              <g
                key={brick.i}
                className="qt-brick-piece"
                style={{ '--brick-i': brick.i }}
              >
                {/* Raised brick studs */}
                {studs.map((sx, sIdx) => (
                  <g key={sIdx}>
                    <rect
                      x={sx - 8}
                      y={brick.y - 6}
                      width="16"
                      height="7"
                      rx="2.5"
                      fill={palette.stud}
                      stroke={palette.stroke}
                      strokeWidth="1.5"
                    />
                    <line
                      x1={sx - 5}
                      y1={brick.y - 4.5}
                      x2={sx + 5}
                      y2={brick.y - 4.5}
                      stroke="#FFFFFF"
                      strokeOpacity="0.45"
                      strokeWidth="1.2"
                      strokeLinecap="round"
                    />
                  </g>
                ))}

                {/* Main brick block */}
                <rect
                  x={brick.x}
                  y={brick.y}
                  width={brick.w}
                  height={brick.h}
                  rx="4"
                  fill={palette.body}
                  stroke={palette.stroke}
                  strokeWidth="2"
                />
                {/* Top specular bevel */}
                <rect
                  x={brick.x + 2}
                  y={brick.y + 2}
                  width={brick.w - 4}
                  height="7"
                  rx="2"
                  fill={palette.top}
                  opacity="0.85"
                />
                {/* Front circular brick pips */}
                {studs.map((sx, sIdx) => (
                  <circle
                    key={`p-${sIdx}`}
                    cx={sx}
                    cy={brick.y + brick.h * 0.56}
                    r="3.2"
                    fill="#FFFFFF"
                    opacity={brick.tone === 'white' ? 0.55 : 0.22}
                  />
                ))}
              </g>
            );
          })}
        </g>

        {/* Animated SVG stroke energy pulse */}
        <path
          className="qt-bolt-energy-stroke"
          d="M276 46 L132 198 H254 L112 380"
          stroke="#FFFFFF"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}
