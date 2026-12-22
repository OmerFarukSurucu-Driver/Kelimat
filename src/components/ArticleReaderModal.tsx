import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, Loader2, X } from 'lucide-react';
import { fetchArticleForReader, type ArticleReaderResponse } from '../services/aiPressService';
import type { PressContext } from '../types/kelimat';
import { buildMarkedSourceUrl, highlightArabicSentence, stripHarakat } from '../utils/arabic';
import { useI18n } from '../i18n/I18nContext';

interface ArticleReaderModalProps {
  ctx: PressContext;
  word: string;
  forms: string;
  onClose: () => void;
}

export default function ArticleReaderModal({
  ctx,
  word,
  forms,
  onClose,
}: ArticleReaderModalProps) {
  const { t } = useI18n();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [article, setArticle] = useState<ArticleReaderResponse | null>(null);
  const firstMatchRef = useRef<HTMLParagraphElement | null>(null);

  const markedExternalUrl = useMemo(
    () => buildMarkedSourceUrl(ctx.url || '', ctx.sentence, word, forms),
    [ctx.url, ctx.sentence, word, forms]
  );

  // Capture Escape so closing Reader doesn't also close the Detail Card underneath
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    if (!ctx.url) {
      setError(t('readerNoUrl'));
      setLoading(false);
      return;
    }
    fetchArticleForReader(ctx.url)
      .then((res) => {
        if (!active) return;
        setArticle(res);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : t('readerLoadErr'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [ctx.url, t]);

  const parsedParagraphs = useMemo(() => {
    if (!article?.paragraphs) return [];
    const normCtx = stripHarakat(ctx.sentence || '').slice(0, 45);
    return article.paragraphs.map((para) => {
      const segments = highlightArabicSentence(para, word, forms);
      const matchCount = segments.filter((s) => s.match).length;
      const isSavedContextPara = Boolean(
        normCtx && normCtx.length >= 16 && stripHarakat(para).includes(normCtx)
      );
      return { para, segments, matchCount, isSavedContextPara };
    });
  }, [article, ctx.sentence, word, forms]);

  const totalMatches = useMemo(
    () => parsedParagraphs.reduce((acc, p) => acc + p.matchCount, 0),
    [parsedParagraphs]
  );

  const firstFocusIndex = useMemo(() => {
    const exactIdx = parsedParagraphs.findIndex((p) => p.isSavedContextPara);
    if (exactIdx !== -1) return exactIdx;
    return parsedParagraphs.findIndex((p) => p.matchCount > 0);
  }, [parsedParagraphs]);

  useEffect(() => {
    if (!loading && firstFocusIndex !== -1 && firstMatchRef.current) {
      const timer = setTimeout(() => {
        firstMatchRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 100);
      return () => clearTimeout(timer);
    }
  }, [loading, firstFocusIndex]);

  const scrollToMatch = () => {
    firstMatchRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  return (
    <div
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
      className="fixed inset-0 z-50 bg-black/75 flex items-end md:items-center justify-center md:p-6 overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-[var(--bg-app)] border-t-2 md:border-2 border-[var(--border-strong)] w-full md:max-w-3xl max-h-[94vh] flex flex-col overflow-hidden"
      >
        <div className="h-[3px] w-full flex shrink-0">
          <div className="w-2/3 bg-[var(--accent)]" />
          <div className="w-1/3 bg-[var(--signal-red)]" />
        </div>

        <div className="px-4 sm:px-6 py-3.5 border-b-2 border-[var(--border-strong)] bg-[var(--bg-surface)] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="font-mono-swiss text-[11px] font-bold uppercase tracking-wider px-2 py-0.5 bg-[var(--accent)] text-white">
              {article?.source || ctx.source || t('readerFallbackSource')}
            </span>
            <span
              dir="rtl"
              className="font-arabic text-base font-bold px-2 py-0.5 border border-[var(--border-strong)] bg-[var(--bg-app)] text-[var(--text-primary)]"
            >
              {word}
            </span>
            {!loading && totalMatches > 0 && (
              <span className="font-mono-swiss text-[11px] font-semibold px-1.5 py-0.5 bg-[var(--signal-red)] text-white">
                {t('readerMatches', { count: totalMatches })}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {!loading && firstFocusIndex !== -1 && (
              <button
                type="button"
                onClick={scrollToMatch}
                className="px-2.5 h-8 text-[11px] font-mono-swiss uppercase font-semibold border border-[var(--accent)] text-[var(--accent-text)] hover:bg-[var(--accent)] hover:text-white transition-colors"
              >
                {t('readerGoToMatch')}
              </button>
            )}
            <a
              href={markedExternalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 h-8 text-[11px] font-mono-swiss uppercase font-semibold border border-[var(--border-strong)] bg-[var(--bg-app)] hover:bg-[var(--bg-ink)] hover:text-[var(--text-on-ink)] inline-flex items-center gap-1 transition-colors"
              title={t('readerOpenExternalTitle')}
            >
              {t('readerOpenExternal')}
              <ExternalLink className="w-3 h-3" aria-hidden="true" />
            </a>
            <button
              type="button"
              onClick={onClose}
              className="h-8 w-8 flex items-center justify-center border border-[var(--border-strong)] bg-[var(--bg-ink)] text-[var(--text-on-ink)] hover:opacity-85"
              title={t('readerClose')}
              aria-label={t('readerClose')}
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="p-5 sm:p-8 overflow-y-auto flex-1 space-y-5 bg-[var(--bg-app)]">
          {loading ? (
            <div className="py-16 flex flex-col items-center justify-center gap-3 font-mono-swiss text-xs uppercase tracking-widest text-[var(--text-secondary)]">
              <Loader2 className="w-5 h-5 animate-spin text-[var(--accent-text)]" />
              {t('readerLoading')}
            </div>
          ) : error || parsedParagraphs.length === 0 ? (
            <div className="space-y-4">
              <div className="p-4 border-s-4 border-[var(--signal-red)] bg-[var(--bg-surface)] text-xs text-[var(--text-primary)] leading-relaxed">
                {error || t('readerFallbackErr')}
              </div>
              <div className="p-4 border-2 border-[var(--accent)] bg-[var(--accent-soft)] space-y-2">
                <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[var(--accent-text)] font-semibold">
                  {t('readerSavedSentence')}
                </div>
                <p dir="rtl" className="font-arabic text-xl text-[var(--text-primary)] leading-[2]">
                  {highlightArabicSentence(ctx.sentence, word, forms).map((seg, i) =>
                    seg.match ? (
                      <mark key={i} className="bg-[var(--accent)] text-white px-1 font-semibold">
                        {seg.text}
                      </mark>
                    ) : (
                      <span key={i}>{seg.text}</span>
                    )
                  )}
                </p>
              </div>
              <a
                href={markedExternalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-mono-swiss font-semibold uppercase tracking-wider"
              >
                {t('detailOpenMarkedExt')}
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              </a>
            </div>
          ) : (
            <>
              {article?.title && (
                <h2
                  dir="rtl"
                  className="font-arabic text-2xl sm:text-3xl font-bold text-[var(--text-primary)] leading-[1.6] pb-4 border-b border-[var(--border-subtle)]"
                >
                  {highlightArabicSentence(article.title, word, forms).map((seg, i) =>
                    seg.match ? (
                      <mark key={i} className="bg-[var(--signal-red)] text-white px-1">
                        {seg.text}
                      </mark>
                    ) : (
                      <span key={i}>{seg.text}</span>
                    )
                  )}
                </h2>
              )}

              <div className="space-y-4">
                {parsedParagraphs.map((item, idx) => {
                  const isFocus = idx === firstFocusIndex;
                  const highlightedBlock = item.isSavedContextPara || item.matchCount > 0;
                  return (
                    <p
                      key={idx}
                      dir="rtl"
                      ref={isFocus ? firstMatchRef : null}
                      className={`font-arabic text-xl leading-[2.05] text-[var(--text-primary)] transition-colors ${
                        item.isSavedContextPara
                          ? 'p-4 border-r-4 border-[var(--accent)] bg-[var(--accent-soft)]'
                          : highlightedBlock
                          ? 'p-3 border-r-4 border-[var(--signal-red)] bg-[var(--bg-surface)]'
                          : ''
                      }`}
                    >
                      {item.segments.map((seg, sIdx) =>
                        seg.match ? (
                          <mark
                            key={sIdx}
                            className="bg-[var(--accent)] text-white px-1.5 py-0.5 font-semibold"
                          >
                            {seg.text}
                          </mark>
                        ) : (
                          <span key={sIdx}>{seg.text}</span>
                        )
                      )}
                    </p>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
