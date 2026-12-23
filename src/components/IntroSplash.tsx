import React, { useEffect, useState } from 'react';
import { useI18n } from '../i18n/I18nContext';
import { KuficLogo } from './KuficLogo';

interface IntroSplashProps {
  onDone: () => void;
}

/**
 * Full-screen Swiss Square Kufic intro splash:
 * Renders the monumental Electric Blue Square Kufic "كلمات" emblem while
 * Signal Red sweeps continuously across every stroke (ك -> ل -> م -> ا -> ت),
 * transforming the entire emblem into Signal Red before revealing Kelimat.
 */
export const IntroSplash: React.FC<IntroSplashProps> = ({ onDone }) => {
  const { lang, t } = useI18n();
  const [fading, setFading] = useState(false);

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const fadeDelay = prefersReduced ? 750 : 5150;
    const doneDelay = prefersReduced ? 1100 : 5750;

    const t1 = window.setTimeout(() => setFading(true), fadeDelay);
    const t2 = window.setTimeout(() => onDone(), doneDelay);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
        setFading(true);
        window.setTimeout(onDone, 180);
      }
    };
    window.addEventListener('keydown', onKey);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener('keydown', onKey);
    };
  }, [onDone]);

  const handleSkip = () => {
    if (fading) return;
    setFading(true);
    window.setTimeout(onDone, 200);
  };

  return (
    <div
      onClick={handleSkip}
      role="presentation"
      className={`fixed inset-0 z-[100] bg-[var(--bg-app)] text-[var(--text-primary)] flex flex-col items-center justify-center select-none cursor-pointer transition-opacity duration-500 ${
        fading ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      {/* Top Swiss dual-color accent line */}
      <div className="fixed top-0 left-0 right-0 h-[3px] flex">
        <div className="w-[84%] bg-[var(--accent)]" />
        <div className="w-[16%] bg-[var(--signal-red)]" />
      </div>

      {/* Center Monumental Square Kufic Frame */}
      <div className="flex flex-col items-center gap-7 [@media(max-height:520px)]:gap-3 px-6">
        <div className="p-7 sm:p-10 [@media(max-height:520px)]:p-4 bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
          <KuficLogo
            variant="intro"
            size={220}
            className="w-44 h-44 sm:w-56 sm:h-56 [@media(max-height:520px)]:w-28 [@media(max-height:520px)]:h-28"
            label={t('introLogoLabel')}
          />
        </div>

        <div className="intro-wordmark-animate flex flex-col items-center gap-2 [@media(max-height:520px)]:gap-1">
          <div
            className={
              lang === 'ar'
                ? 'font-arabic text-4xl sm:text-5xl [@media(max-height:520px)]:text-3xl font-bold text-[var(--text-primary)] leading-none'
                : 'font-display text-2xl sm:text-3xl [@media(max-height:520px)]:text-xl font-bold tracking-[0.22em] text-[var(--text-primary)] pl-[0.22em]'
            }
          >
            {t('brandWordmark')}
          </div>
          <div className="w-12 h-[2px] bg-[var(--signal-red)]" />
        </div>
      </div>

      {/* Quiet bottom skip hint */}
      <div className="fixed bottom-6 [@media(max-height:520px)]:bottom-2.5 font-mono-swiss text-[10px] uppercase tracking-[0.2em] text-[var(--text-muted)]">
        {t('introSkipHint')}
      </div>
    </div>
  );
};
