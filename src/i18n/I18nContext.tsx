import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  LANG_OPTIONS,
  UI_LANG_STORAGE_KEY,
  translateKey,
  translateTag as translateTagHelper,
  type TranslationKey,
  type UILang,
} from './translations';

interface I18nContextValue {
  lang: UILang;
  isRTL: boolean;
  setLang: (next: UILang) => void;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
  tTag: (tag: string) => string;
}

function getInitialLang(): UILang {
  try {
    const saved = localStorage.getItem(UI_LANG_STORAGE_KEY);
    if (saved === 'tr' || saved === 'en' || saved === 'ar') return saved;
  } catch {
    // ignore storage errors
  }
  return 'tr';
}

const I18nContext = createContext<I18nContextValue>({
  lang: 'tr',
  isRTL: false,
  setLang: () => {},
  t: (key, vars) => translateKey('tr', key, vars),
  tTag: (tag) => translateTagHelper(tag, 'tr'),
});

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<UILang>(() => getInitialLang());

  const setLang = useCallback((next: UILang) => {
    setLangState(next);
    try {
      localStorage.setItem(UI_LANG_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [lang]);

  const t = useCallback(
    (key: TranslationKey, vars?: Record<string, string | number>) => translateKey(lang, key, vars),
    [lang]
  );

  const tTag = useCallback((tag: string) => translateTagHelper(tag, lang), [lang]);

  const value = useMemo<I18nContextValue>(
    () => ({
      lang,
      isRTL: lang === 'ar',
      setLang,
      t,
      tTag,
    }),
    [lang, setLang, t, tTag]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
};

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}

interface LanguageSwitcherProps {
  compact?: boolean;
  className?: string;
}

export const LanguageSwitcher: React.FC<LanguageSwitcherProps> = React.memo(
  function LanguageSwitcher({ compact = true, className = '' }) {
    const { lang, setLang, t } = useI18n();

    return (
      <div
        role="group"
        aria-label={t('languageLabel')}
        dir="ltr"
        className={`inline-flex items-center border border-[var(--border-subtle)] divide-x divide-[var(--border-subtle)] bg-[var(--bg-app)] shrink-0 ${className}`}
      >
        {LANG_OPTIONS.map((opt) => {
          const active = lang === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => setLang(opt.id)}
              aria-pressed={active}
              title={opt.native}
              className={`${
                compact ? 'h-9 px-1.5 sm:px-2 text-[11px]' : 'h-9 px-3 text-xs'
              } font-mono-swiss font-semibold transition-colors ${
                opt.id === 'ar' ? 'font-arabic-ui tracking-normal' : 'tracking-wider'
              } ${
                active
                  ? 'bg-[var(--accent)] text-white'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'
              }`}
            >
              {compact ? opt.short : opt.native}
            </button>
          );
        })}
      </div>
    );
  }
);
