import React from 'react';

interface KuficLogoProps {
  /** 'intro' runs the full Electric Blue -> Signal Red calligraphic sweep once;
   *  'interactive' stays Electric Blue (with Signal Red dots) and sweeps Signal Red across on hover;
   *  'static' renders the crisp static Square Kufic emblem. */
  variant?: 'intro' | 'interactive' | 'static';
  className?: string;
  size?: number;
  label?: string;
}

/**
 * KELİMAT — Authentic 13×13 Square Kufic (Kûfî Murabba' / كوفي مربع) Emblem for "كلمات"
 * Strictly 1-unit stroke width, 1-unit gaps, 90° miter corners, continuous zero-jump paths:
 *   - كـ (Kaf):       (12.5, 0.5) -> (8.5, 0.5) -> (8.5, 3.5) -> (12.5, 3.5) -> (12.5, 7.5) -> (6.5, 7.5)
 *   - لـ (Lam):       (6.5, 7.5)  -> (6.5, 0.5)
 *   - مـ (Mim arch):  (4.5, 7.5)  -> (4.5, 5.5) -> (2.5, 5.5) -> (2.5, 7.5)
 *   - ا  (Base+Alif): (6.5, 7.5)  -> (0.5, 7.5) -> (0.5, 0.5)
 *   - ت  (Ta plinth): (12.5, 9.5) -> (12.5, 12.5) -> (0.5, 12.5) -> (0.5, 9.5)
 *   - Dots of ت:      (7, 10) and (5, 10)
 */
const SEG_KAF = 'M 12.5 0.5 H 8.5 V 3.5 H 12.5 V 7.5 H 6.5';
const SEG_LAM = 'M 6.5 7.5 V 0.5';
const SEG_MIM_ARCH = 'M 4.5 7.5 V 5.5 H 2.5 V 7.5';
const SEG_BASE_ALIF = 'M 6.5 7.5 H 0.5 V 0.5';
const SEG_TA = 'M 12.5 9.5 V 12.5 H 0.5 V 9.5';

export const KuficLogo: React.FC<KuficLogoProps> = React.memo(function KuficLogo({
  variant = 'interactive',
  className = '',
  size = 36,
  label = 'Kelimat Kûfî Logo',
}) {
  const isIntro = variant === 'intro';
  const isInteractive = variant === 'interactive';

  return (
    <svg
      width={size}
      height={size}
      viewBox="-0.75 -0.75 14.5 14.5"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label={label}
      className={`kufic-logo ${isIntro ? 'kufic-logo-intro' : ''} ${
        isInteractive ? 'kufic-logo-interactive' : ''
      } ${className}`}
    >
      {/* BASE LAYER — Electric Blue Square Kufic "كلمات" */}
      <g
        stroke="var(--accent)"
        strokeWidth="1"
        strokeLinecap="square"
        strokeLinejoin="miter"
      >
        <path d={SEG_KAF} />
        <path d={SEG_LAM} />
        <path d={SEG_MIM_ARCH} />
        <path d={SEG_BASE_ALIF} />
        <path d={SEG_TA} />
      </g>
      <g fill="var(--accent)">
        <rect x="7" y="10" width="1" height="1" />
        <rect x="5" y="10" width="1" height="1" />
      </g>

      {/* OVERLAY LAYER — Signal Red traversing start (ك) -> end (ت) */}
      {variant !== 'static' && (
        <>
          <g
            stroke="var(--signal-red)"
            strokeWidth="1.04"
            strokeLinecap="square"
            strokeLinejoin="miter"
          >
            <path d={SEG_KAF} pathLength={100} className="kufic-sweep kufic-seg-kaf" />
            <path d={SEG_LAM} pathLength={100} className="kufic-sweep kufic-seg-lam" />
            <path d={SEG_MIM_ARCH} pathLength={100} className="kufic-sweep kufic-seg-mim" />
            <path d={SEG_BASE_ALIF} pathLength={100} className="kufic-sweep kufic-seg-alif" />
            <path d={SEG_TA} pathLength={100} className="kufic-sweep kufic-seg-ta" />
          </g>
          <g fill="var(--signal-red)">
            <rect x="7" y="10" width="1" height="1" className="kufic-dot kufic-dot-1" />
            <rect x="5" y="10" width="1" height="1" className="kufic-dot kufic-dot-2" />
          </g>
        </>
      )}
    </svg>
  );
});
