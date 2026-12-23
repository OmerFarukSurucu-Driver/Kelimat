import React, { useId } from 'react';

interface KuficLogoProps {
  /** 'intro' holds pure Electric Blue so the logo breathes, then flows Signal Red strictly
   *  along each isolated calligraphic layer (Outer -> Inner -> Center Knot) with zero bleed;
   *  'interactive' renders Electric Blue strokes + Signal Red accents and flows Signal Red
   *  outside-in along the strokes on hover;
   *  'static' renders the crisp Electric Blue + Signal Red 1:1 Square Kufic emblem. */
  variant?: 'intro' | 'interactive' | 'static';
  className?: string;
  size?: number;
  label?: string;
}

/**
 * KELİMAT — Purified 1:1 Square Vector of Custom 4-Way Square Kufic ("كلمات") Emblem
 * Zero micro-jags, 90° exact orthogonal edges, split into 3 isolated concentric layers
 * (Outer 4-Way "كلمات", Inner 4-Way Kufic Spiral, Central 4-Bar Woven Knot) so animations
 * never bleed across gaps and never leave color halos.
 */
const OUTER_STROKES_PATH =
  'M0 0H128.5V41.4H42.6V245.4H128.5V286.9H0ZM173.6 0H648.6V213.5H605.2V41.4H564.3V125.9H435.7V41.4H394V213.5H351.4V41.4H219.5V83.7H318V213.5H173.6V172.1H275.5V125.9H173.6ZM692 0H999.2V125.9H956.6V41.4H734.6V125.9H692ZM478.3 41.4V83.7H520.9V41.4ZM780.5 172.1H825.5V286.9H871.5V172.1H999.2V658.2H780.5V615.9H956.6V569.7H871.5V446.2H956.6V402.4H780.5V361H956.6V213.5H914V328.3H780.5ZM0 328.3H219.5V369.7H42.6V413.5H128.5V540.2H42.6V584.1H219.5V625.5H42.6V783.3H86V658.2H219.5V823.9H173.6V699.6H128.5V823.9H0ZM42.6 455.8V498H86V455.8ZM914 482.9V530.7H956.6V482.9ZM871.5 699.6H999.2V1000H871.5V957.8H956.6V741H871.5ZM351.4 769.7H394V957.8H435.7V873.3H564.3V957.8H605.2V769.7H648.6V957.8H780.5V914.7H682V783.3H825.5V823.9H724.5V873.3H825.5V1000H351.4ZM0 873.3H42.6V957.8H265.4V873.3H307.2V1000H0ZM478.3 914.7V957.8H520.9V914.7Z';

const OUTER_DOTS_PATH =
  'M111.9 103.6H154.4V145H111.9ZM779.6 112.4H822.2V153.8H779.6ZM836.4 112.4H878.1V153.8H836.4ZM111.9 153.8H154.4V200H111.9ZM845.6 797.6H888.1V843H845.6ZM121.9 843H164.4V884.5H121.9ZM177.8 843H220.4V884.5H177.8ZM845.6 852.6H888.1V894H845.6Z';

const INNER_STROKES_PATH =
  'M265.4 252.6H334.7V294.8H307.2V425.5H351.4V402.4H394V498H351.4V466.9H265.4ZM351.4 252.6H478.3V413.5H435.7V294.8H394V338.6H419.9V380.9H351.4ZM520.9 252.6H734.6V328.3H692V294.8H564.3V338.6H590.2V380.9H494.2V338.6H520.9ZM605.2 338.6H734.6V466.9H580.1V425.5H692V380.9H648.6V413.5H605.2ZM605.2 482.9H648.6V511.6H734.6V726.7H665.3V684.5H692V553H648.6V584.1H605.2ZM265.4 511.6H419.9V553H307.2V598.4H351.4V569.7H394V640.6H265.4ZM520.9 569.7H564.3V684.5H605.2V640.6H580.1V598.4H648.6V726.7H520.9ZM409.8 598.4H505.8V640.6H478.3V726.7H265.4V658.2H307.2V684.5H435.7V640.6H409.8Z';

const INNER_DOTS_PATH =
  'M606.8 294.8H648.6V322.7H606.8ZM308 339.4H334.7V380.9H308ZM665.3 598.4H692.8V639.8H665.3ZM351.4 656.6H393.2V684.5H351.4Z';

const CORE_KNOT_PATH =
  'M520.9 396.8H564.3V495.6H520.9ZM409 425.5H505.8V466.9H409ZM435.7 482.9H479.1V582.5H435.7ZM493.3 511.6H590.2V553H493.3Z';

/**
 * Exact edge-to-edge butt-cap centerline paths (zero overhang, zero cross-gap bleed):
 * Every stroke stays strictly inside its own isolated layer mask.
 */
const OUTER_MAIN_PATHS = [
  'M826 803.6H703.2V894H804.2V979H372.7V769',   // Bottom كـ -> ا
  'M196.5 824V678.9H107.2V803.6H21.3V349H220',  // Left   كـ -> ا
  'M173 192.8H296.7V104.8H196.5V20.7H627V214',  // Top    كـ -> ا
  'M803 172V307.6H892.7V192.8H978V637H780',     // Right  كـ -> ا
];

const OUTER_BRANCH_PATHS = [
  'M627 979V769',
  'M542.6 979V894H457V979',
  'M21.3 604.8H220',
  'M21.3 519.1H107.2V434.6H21.3',
  'M372.7 20.7V214',
  'M457 20.7V104.8H542.6V20.7',
  'M978 381.7H780',
  'M978 464.5H892.7V548.8H978',
];

const OUTER_TA_PATHS = [
  'M286.3 873V979H21.3V873',   // Bottom-left ت
  'M129 266.2H21.3V20.7H129',  // Top-left ت
  'M713.3 126V20.7H978V126',   // Top-right ت
  'M871 720.3H978V979H871',    // Bottom-right ت
];

const INNER_MAIN_PATHS = [
  'M335 273.7H286.3V446.2H372.7V498',   // Top-left spiral
  'M713.3 329V273.7H542.6V359.7H494',   // Top-right spiral
  'M665 705.6H713.3V532.3H627V482',     // Bottom-right spiral
  'M286.3 658V705.6H457V619.5H506',     // Bottom-left spiral
];

const INNER_BRANCH_PATHS = [
  'M372.7 446.2V402',
  'M351 273.7H457V414',
  'M372.7 273.7V359.7H420',
  'M542.6 359.7H591',
  'M713.3 338V446.2H580',
  'M713.3 359.7H627V414',
  'M627 532.3V585',
  'M649 705.6H542.6V569',
  'M627 705.6V619.5H580',
  'M457 619.5H409',
  'M286.3 641V532.3H420',
  'M286.3 619.5H372.7V569',
];

const CORE_KNOT_PATHS = [
  'M409 446.2H506',
  'M542.6 396.5V496',
  'M590.5 532.3H493',
  'M457.4 583V482.5',
];

export const KuficLogo: React.FC<KuficLogoProps> = React.memo(function KuficLogo({
  variant = 'interactive',
  className = '',
  size = 38,
  label = 'Kelimat Kûfî Logo',
}) {
  const uid = useId();
  const outerMaskId = `${uid}-outer`;
  const innerMaskId = `${uid}-inner`;
  const coreMaskId = `${uid}-core`;

  const isIntro = variant === 'intro';
  const isInteractive = variant === 'interactive';
  const hasBaseSizeClass = /(?:^|\s)w-/.test(className) && /(?:^|\s)h-/.test(className);

  return (
    <span
      role="img"
      aria-label={label}
      style={hasBaseSizeClass ? undefined : { width: size, height: size }}
      className={`relative inline-block shrink-0 kufic-logo ${
        isIntro ? 'kufic-logo-intro' : ''
      } ${isInteractive ? 'kufic-logo-interactive' : ''} ${className}`}
    >
      <svg
        viewBox="0 0 1000 1000"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="w-full h-full block"
      >
        {variant !== 'static' && (
          <defs>
            {/* MASK 1: Strictly isolated to Outer 4-Way "كلمات" strokes */}
            <mask id={outerMaskId} maskUnits="userSpaceOnUse" x="0" y="0" width="1000" height="1000">
              <rect x="0" y="0" width="1000" height="1000" fill="black" />
              <g stroke="white" strokeWidth="46" strokeLinecap="butt" strokeLinejoin="miter" fill="none">
                {OUTER_MAIN_PATHS.map((d, i) => (
                  <path key={`om-${i}`} d={d} pathLength={100} className="kufic-flow kufic-outer-main" />
                ))}
                {OUTER_BRANCH_PATHS.map((d, i) => (
                  <path key={`ob-${i}`} d={d} pathLength={100} className="kufic-flow kufic-outer-branch" />
                ))}
                {OUTER_TA_PATHS.map((d, i) => (
                  <path key={`ot-${i}`} d={d} pathLength={100} className="kufic-flow kufic-outer-ta" />
                ))}
              </g>
              <rect x="0" y="0" width="1000" height="1000" fill="white" className="kufic-outer-lock" />
            </mask>

            {/* MASK 2: Strictly isolated to Inner 4-Way Kufic Spiral strokes */}
            <mask id={innerMaskId} maskUnits="userSpaceOnUse" x="0" y="0" width="1000" height="1000">
              <rect x="0" y="0" width="1000" height="1000" fill="black" />
              <g stroke="white" strokeWidth="44" strokeLinecap="butt" strokeLinejoin="miter" fill="none">
                {INNER_MAIN_PATHS.map((d, i) => (
                  <path key={`im-${i}`} d={d} pathLength={100} className="kufic-flow kufic-inner-main" />
                ))}
                {INNER_BRANCH_PATHS.map((d, i) => (
                  <path key={`ib-${i}`} d={d} pathLength={100} className="kufic-flow kufic-inner-branch" />
                ))}
              </g>
              <rect x="0" y="0" width="1000" height="1000" fill="white" className="kufic-inner-lock" />
            </mask>

            {/* MASK 3: Strictly isolated to Central 4-Bar Woven Knot */}
            <mask id={coreMaskId} maskUnits="userSpaceOnUse" x="0" y="0" width="1000" height="1000">
              <rect x="0" y="0" width="1000" height="1000" fill="black" />
              <g stroke="white" strokeWidth="45" strokeLinecap="butt" strokeLinejoin="miter" fill="none">
                {CORE_KNOT_PATHS.map((d, i) => (
                  <path key={`ck-${i}`} d={d} pathLength={100} className="kufic-flow kufic-core-knot" />
                ))}
              </g>
              <rect x="0" y="0" width="1000" height="1000" fill="white" className="kufic-core-lock" />
            </mask>
          </defs>
        )}

        {/* ELECTRIC BLUE BASE LAYERS (fade cleanly out per-layer once red finishes -> ZERO purple halo!) */}
        <g className="kufic-blue-outer">
          <path d={OUTER_STROKES_PATH} fill="var(--accent)" fillRule="evenodd" />
          {isIntro && <path d={OUTER_DOTS_PATH} fill="var(--accent)" fillRule="evenodd" />}
        </g>
        <g className="kufic-blue-inner">
          <path d={INNER_STROKES_PATH} fill="var(--accent)" fillRule="evenodd" />
          {isIntro && <path d={INNER_DOTS_PATH} fill="var(--accent)" fillRule="evenodd" />}
        </g>
        {isIntro ? (
          <g className="kufic-blue-core">
            <path d={CORE_KNOT_PATH} fill="var(--accent)" fillRule="evenodd" />
          </g>
        ) : (
          <g fill="var(--signal-red)" fillRule="evenodd">
            <path d={OUTER_DOTS_PATH} />
            <path d={INNER_DOTS_PATH} />
            <path d={CORE_KNOT_PATH} />
          </g>
        )}

        {/* SIGNAL RED LAYERS — 3 strictly isolated concentric rings, ZERO cross-gap bleed */}
        {variant !== 'static' && (
          <>
            <path
              d={OUTER_STROKES_PATH}
              fill="var(--signal-red)"
              fillRule="evenodd"
              mask={`url(#${outerMaskId})`}
            />
            {isIntro && (
              <path
                d={OUTER_DOTS_PATH}
                fill="var(--signal-red)"
                fillRule="evenodd"
                className="kufic-outer-dots-fade"
              />
            )}

            <path
              d={INNER_STROKES_PATH}
              fill="var(--signal-red)"
              fillRule="evenodd"
              mask={`url(#${innerMaskId})`}
            />
            {isIntro && (
              <path
                d={INNER_DOTS_PATH}
                fill="var(--signal-red)"
                fillRule="evenodd"
                className="kufic-inner-dots-fade"
              />
            )}

            {isIntro && (
              <path
                d={CORE_KNOT_PATH}
                fill="var(--signal-red)"
                fillRule="evenodd"
                mask={`url(#${coreMaskId})`}
              />
            )}
          </>
        )}
      </svg>
    </span>
  );
});
