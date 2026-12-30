import React, { useState } from 'react';
import {
  BookOpen,
  Edit3,
  ExternalLink,
  Link2,
  Loader2,
  Newspaper,
  RefreshCw,
  Share2,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { enrichWordWithAI, hasArticleReaderBackend } from '../services/aiPressService';
import type { PressContext, PressSource, WordEntry } from '../types/kelimat';
import {
  buildMarkedSourceUrl,
  generateId,
  highlightArabicSentence,
  isRealArticleUrl,
  parseMeanings,
  stripHarakat,
} from '../utils/arabic';
import { isPredominantlyArabic } from '../utils/normalizeEntry';
import { getSRSStatusLabel } from '../utils/srs';
import { useI18n } from '../i18n/I18nContext';
import ArticleReaderModal from './ArticleReaderModal';
import { AudioPlayer, BlobImage } from './MediaWidgets';

interface DetailIndexCardModalProps {
  entry: WordEntry;
  pressSources: PressSource[];
  findEntryByArabic: (arabicText: string) => WordEntry | null;
  onJumpToEntry: (id: string) => void;
  onViewInGraph?: () => void;
  onClose: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onUpdateEntry: (entry: WordEntry) => Promise<void>;
  onOpenLightbox: (media: Blob | string) => void;
  showToast: (msg: string) => void;
}

export default function DetailIndexCardModal({
  entry,
  pressSources,
  findEntryByArabic,
  onJumpToEntry,
  onViewInGraph,
  onClose,
  onEdit,
  onDelete,
  onUpdateEntry,
  onOpenLightbox,
  showToast,
}: DetailIndexCardModalProps) {
  const { t, tTag, lang } = useI18n();
  const [showAddCtx, setShowAddCtx] = useState(false);
  const [ctxSentence, setCtxSentence] = useState('');
  const [ctxSource, setCtxSource] = useState("Şarku'l-Evsat");
  const [ctxNote, setCtxNote] = useState('');
  const [ctxUrl, setCtxUrl] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiInfo, setAiInfo] = useState('');
  const [aiIsWarning, setAiIsWarning] = useState(false);
  const [readerCtx, setReaderCtx] = useState<PressContext | null>(null);

  const handleAutoEnrichDetail = async (onlyContexts = false) => {
    if (aiBusy) return;
    setAiBusy(true);
    setAiInfo('');
    setAiIsWarning(false);
    try {
      const selectedCardTags = entry.typeTags || [];

      const res = await enrichWordWithAI({
        word: entry.word,
        meaning: entry.meaning,
        forms: onlyContexts ? entry.morphology?.forms || '' : '',
        typeTags: selectedCardTags,
        preferredTags: selectedCardTags,
        domains: pressSources.map((s) => s.domain),
        onlyContexts,
        forceRefresh: true,
        uiLang: 'ar',
      });

      const isFullAI = res.mode === 'gemini-grounded';
      const existingKeys = new Set(
        (entry.contexts || []).map((c) => stripHarakat(c.sentence).slice(0, 36))
      );
      const freshContexts: PressContext[] = (res.data.contexts || [])
        .filter((c) => !existingKeys.has(stripHarakat(c.sentence).slice(0, 36)))
        .map((c) => ({
          id: generateId(),
          sentence: c.sentence,
          source: c.source || 'Arap Basını',
          category: c.category || '',
          date: c.date || '',
          url: c.url || '',
          note: c.note || '',
        }));

      const incomingWord = !onlyContexts && res.data.canonicalWord ? res.data.canonicalWord.trim() : '';
      const entryIsMultiWord = entry.word.trim().split(/\s+/).length >= 2;
      const canonicalWord =
        incomingWord && (!entryIsMultiWord || incomingWord.split(/\s+/).length >= 2)
          ? incomingWord
          : entry.word;

      const updatedEntry: WordEntry = {
        ...entry,
        word: canonicalWord,
        wordPlain: stripHarakat(canonicalWord),
        contexts: [...freshContexts, ...(entry.contexts || [])],
        ...(onlyContexts
          ? {}
          : isFullAI
          ? {
              // Full Gemini tashih: refresh Arabic definition(s), tags, root, forms, prepositions, synonyms, antonyms
              meaning: res.data.meaning || entry.meaning || '',
              typeTags: Array.isArray(res.data.typeTags) ? res.data.typeTags : entry.typeTags || [],
              domainTags: [],
              nuance: res.data.nuance !== undefined ? res.data.nuance || '' : entry.nuance || '',
              morphology: {
                root: res.data.morphology?.root ?? '',
                forms: res.data.morphology?.forms ?? '',
                preposition: res.data.morphology?.preposition ?? '',
              },
              prepositionUsages: Array.isArray(res.data.prepositionUsages)
                ? res.data.prepositionUsages
                : [],
              synonyms: Array.isArray(res.data.synonyms) ? res.data.synonyms : [],
              antonyms: Array.isArray(res.data.antonyms) ? res.data.antonyms : [],
            }
          : {
              typeTags:
                entry.typeTags && entry.typeTags.length > 0
                  ? entry.typeTags
                  : Array.isArray(res.data.typeTags)
                  ? res.data.typeTags
                  : [],
              domainTags: [],
              nuance: entry.nuance || res.data.nuance || '',
              morphology: {
                root: res.data.morphology?.root || entry.morphology?.root || '',
                forms: res.data.morphology?.forms || entry.morphology?.forms || '',
                preposition:
                  res.data.morphology?.preposition || entry.morphology?.preposition || '',
              },
              prepositionUsages:
                res.data.prepositionUsages && res.data.prepositionUsages.length > 0
                  ? res.data.prepositionUsages
                  : entry.prepositionUsages || [],
              synonyms:
                entry.synonyms && entry.synonyms.length > 0
                  ? entry.synonyms
                  : res.data.synonyms || [],
              antonyms:
                entry.antonyms && entry.antonyms.length > 0
                  ? entry.antonyms
                  : res.data.antonyms || [],
            }),
      };

      await onUpdateEntry(updatedEntry);
      const fellBackWithoutAI = res.mode !== 'gemini-grounded';
      if (res.warning) {
        setAiInfo(res.warning);
        setAiIsWarning(fellBackWithoutAI || freshContexts.length === 0);
      }

      if (freshContexts.length > 0) {
        showToast(
          !onlyContexts
            ? t('detailToastFreshAndUpdated', { count: freshContexts.length })
            : t('detailToastFreshContexts', { count: freshContexts.length })
        );
      } else if (fellBackWithoutAI) {
        showToast(res.warning || t('detailToastNeedKey'));
      } else {
        showToast(!onlyContexts ? t('detailToastUpdatedNoNew') : t('detailToastNoNewContexts'));
      }
    } catch (err: unknown) {
      setAiInfo(err instanceof Error ? err.message : t('detailToastScanFailed'));
      setAiIsWarning(true);
      showToast(t('detailToastScanFailed'));
    } finally {
      setAiBusy(false);
    }
  };

  const handleAddContext = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ctxSentence.trim()) return;
    const now = new Date();
    const dateStr = `${String(now.getDate()).padStart(2, '0')}.${String(
      now.getMonth() + 1
    ).padStart(2, '0')}.${now.getFullYear()}`;

    const newCtx: PressContext = {
      id: generateId(),
      sentence: ctxSentence.trim(),
      source: ctxSource.trim() || 'Basın',
      category: '',
      date: dateStr,
      url: ctxUrl.trim(),
      note: ctxNote.trim(),
    };

    await onUpdateEntry({
      ...entry,
      contexts: [newCtx, ...(entry.contexts || [])],
    });

    setCtxSentence('');
    setCtxNote('');
    setCtxUrl('');
    setShowAddCtx(false);
    showToast(t('detailToastContextAdded'));
  };

  const handleDeleteContext = async (ctxId: string) => {
    await onUpdateEntry({
      ...entry,
      contexts: (entry.contexts || []).filter((c) => c.id !== ctxId),
    });
    showToast(t('detailToastContextDeleted'));
  };

  const allTags = entry.typeTags || [];

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-40 bg-black/55 flex items-end md:items-center justify-center md:p-6 [@media(max-height:520px)]:p-0 overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-[var(--bg-elevated)] border-t md:border [@media(max-height:520px)]:border-x-0 border-[var(--border-strong)] w-full md:max-w-3xl max-h-[92dvh] md:max-h-[90dvh] [@media(max-height:520px)]:max-h-[100dvh] flex flex-col overflow-hidden"
      >
        {/* Top Swiss Structural Bar */}
        <div className="h-[3px] w-full flex shrink-0">
          <div className="w-[84%] bg-[var(--accent)]" />
          <div className="w-[16%] bg-[var(--signal-red)]" />
        </div>

        {/* SLIM PINNED ACTION TOOLBAR (keeps full vertical space in landscape) */}
        <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] shrink-0 px-safe">
          <div className="px-4 sm:px-7 py-2.5 sm:py-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 sm:gap-2 font-mono-swiss text-[11px] text-[var(--text-muted)]">
              <span>{entry.dateKey}</span>
              <span>/</span>
              <span>
                {t('detailReviewStatusPrefix')}: {getSRSStatusLabel(entry.srs?.status, lang)}
              </span>
            </div>

            <div className="flex items-center gap-1.5 ms-auto">
              <button
                type="button"
                onClick={() => handleAutoEnrichDetail(false)}
                disabled={aiBusy}
                className="px-2.5 sm:px-3 h-8 bg-[var(--accent)] hover:bg-[var(--accent-hover)] disabled:opacity-60 text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
                title={t('detailAnalyzeTitle')}
              >
                {aiBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span className="hidden sm:inline">{t('detailAnalyze')}</span>
              </button>
              {onViewInGraph && (
                <button
                  type="button"
                  onClick={onViewInGraph}
                  className="px-2.5 h-8 flex items-center justify-center gap-1.5 border border-[var(--border-subtle)] bg-[var(--bg-app)] hover:border-[var(--accent)] hover:text-[var(--accent-text)] text-[var(--text-primary)] text-xs font-medium transition-colors"
                  title={t('detailViewInGraphTitle')}
                  aria-label={t('detailViewInGraphTitle')}
                >
                  <Share2 className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                  <span className="hidden sm:inline">{t('detailViewInGraph')}</span>
                </button>
              )}
              <button
                type="button"
                onClick={onEdit}
                className="px-2.5 sm:px-3 h-8 flex items-center justify-center gap-1.5 border border-[var(--border-subtle)] bg-[var(--bg-app)] hover:border-[var(--border-strong)] text-[var(--text-primary)] text-xs font-medium transition-colors"
                title={t('detailEditTitle')}
                aria-label={t('detailEditTitle')}
              >
                <Edit3 className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                <span className="hidden sm:inline">{t('detailEdit')}</span>
              </button>
              <button
                type="button"
                onClick={onDelete}
                className="h-8 w-8 flex items-center justify-center border border-[var(--border-subtle)] hover:border-[var(--signal-red)] hover:text-[var(--signal-red)] text-[var(--text-secondary)] transition-colors"
                title={t('detailDeleteTitle')}
                aria-label={t('detailDeleteTitle')}
              >
                <Trash2 className="w-4 h-4" strokeWidth={1.6} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={onClose}
                className="h-8 w-8 flex items-center justify-center bg-[var(--bg-ink)] text-[var(--text-on-ink)] hover:opacity-85 ms-0.5 sm:ms-1 transition-opacity"
                title={t('detailCloseTitle')}
                aria-label={t('detailCloseTitle')}
              >
                <X className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        {/* SCROLLABLE BODY (includes monumental headword plate so landscape viewports scroll smoothly) */}
        <div className="overflow-y-auto overscroll-contain pb-safe px-safe flex-1 divide-y divide-[var(--border-strong)]">
          {/* CELL 1: MONUMENTAL LEXICON HEADER PLATE */}
          <div className="px-4 sm:px-7 py-4 sm:py-5 [@media(max-height:520px)]:py-3 bg-[var(--bg-elevated)] flex flex-col gap-3">
            <div className="flex flex-wrap items-end justify-between gap-3 sm:gap-4">
              <div className="flex flex-wrap items-center gap-1.5">
                {(entry.audioBlob || entry.audioUrl) && (
                  <AudioPlayer blob={entry.audioBlob} src={entry.audioUrl} />
                )}
                {allTags.map((tag) => (
                  <span
                    key={tag}
                    className="text-xs px-2.5 py-0.5 border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-primary)] font-medium"
                  >
                    {tTag(tag)}
                  </span>
                ))}
              </div>
              <h2
                dir="rtl"
                className="font-arabic text-3xl sm:text-[44px] [@media(max-height:520px)]:text-3xl font-bold text-[var(--text-primary)] ms-auto leading-[1.55] break-words max-w-full"
              >
                {entry.word}
              </h2>
            </div>

            {aiInfo && (
              <div
                className={`p-3 border-s-[3px] text-xs text-[var(--text-primary)] ${
                  aiIsWarning
                    ? 'border-[var(--signal-red)] bg-[var(--signal-red-soft)]'
                    : 'border-[var(--accent)] bg-[var(--bg-app)]'
                }`}
              >
                {aiInfo}
              </div>
            )}
          </div>
          {/* CELL 2: MIDDLE 2-COLUMN CELL */}
          <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x rtl:md:divide-x-reverse divide-[var(--border-subtle)]">
            {/* Meaning, Nuance, Morphology */}
            <div className="p-5 sm:p-6 space-y-4">
              <div>
                <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[var(--text-secondary)] mb-1.5">
                  {t('detailMeaningLabel')}
                </div>
                {(() => {
                  const meaningList = parseMeanings(entry.meaning);
                  if (meaningList.length > 1) {
                    return (
                      <ol className="divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)] bg-[var(--bg-app)]">
                        {meaningList.map((m, idx) => {
                          const isAr = isPredominantlyArabic(m);
                          return (
                            <li
                              key={idx}
                              className="px-3 py-2 flex items-baseline gap-2.5"
                            >
                              <span className="font-mono-swiss text-[10px] font-semibold text-[var(--accent-text)] shrink-0">
                                {String(idx + 1).padStart(2, '0')}
                              </span>
                              <span
                                dir="auto"
                                className={`flex-1 font-semibold text-[var(--text-primary)] ${
                                  isAr ? 'font-arabic text-lg leading-relaxed' : 'text-[15px] leading-snug'
                                }`}
                              >
                                {m}
                              </span>
                            </li>
                          );
                        })}
                      </ol>
                    );
                  }
                  const singleText = meaningList[0] || entry.meaning;
                  const isAr = isPredominantlyArabic(singleText);
                  return (
                    <div
                      dir="auto"
                      className={`font-semibold text-[var(--text-primary)] ${
                        isAr ? 'font-arabic text-xl leading-relaxed' : 'text-base'
                      }`}
                    >
                      {singleText}
                    </div>
                  );
                })()}
                {entry.nuance && (
                  <p
                    dir="auto"
                    className={`mt-2 text-[var(--text-secondary)] leading-relaxed ${
                      isPredominantlyArabic(entry.nuance) ? 'font-arabic-ui text-sm' : 'text-xs'
                    }`}
                  >
                    {entry.nuance}
                  </p>
                )}
              </div>

              {(entry.morphology?.root ||
                entry.morphology?.forms ||
                entry.morphology?.preposition) && (
                <div className="pt-3 border-t border-[var(--border-subtle)] grid grid-cols-2 gap-3 text-xs">
                  {entry.morphology?.root && (
                    <div>
                      <span className="font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)] block">
                        {t('formRootLabel')}
                      </span>
                      <span dir="rtl" className="font-arabic text-base font-medium">
                        {entry.morphology.root}
                      </span>
                    </div>
                  )}
                  {entry.morphology?.preposition && (
                    <div>
                      <span className="font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)] block">
                        {t('formPrepLabel')}
                      </span>
                      <span
                        dir="rtl"
                        className="font-arabic text-base font-medium text-[var(--accent-text)]"
                      >
                        {entry.morphology.preposition}
                      </span>
                    </div>
                  )}
                  {entry.morphology?.forms && (
                    <div className="col-span-2">
                      <span className="font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)] block">
                        {t('formFormsLabel')}
                      </span>
                      <span dir="rtl" className="font-arabic text-base font-medium">
                        {entry.morphology.forms}
                      </span>
                    </div>
                  )}
                </div>
              )}

              {entry.prepositionUsages && entry.prepositionUsages.length > 0 && (
                <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2">
                  <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[var(--accent-text)] font-semibold">
                    {t('detailPrepUsagesHeading')}
                  </div>
                  <div className="divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)]">
                    {entry.prepositionUsages.map((u, idx) => (
                      <div
                        key={idx}
                        className="px-3 py-2 bg-[var(--bg-surface)] flex items-baseline justify-between gap-3"
                      >
                        <span
                          dir="auto"
                          className={`text-[var(--text-primary)] leading-snug flex-1 ${
                            isPredominantlyArabic(u.meaning || '') ? 'font-arabic-ui text-sm' : 'text-xs'
                          }`}
                        >
                          {u.meaning || '—'}
                        </span>
                        <span
                          dir="rtl"
                          className="font-arabic text-base font-bold text-[var(--accent-text)] shrink-0 px-2 py-0.5 bg-[var(--bg-elevated)] border border-[var(--border-subtle)]"
                        >
                          {u.preposition}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Synonyms, Antonyms & Photo */}
            <div className="p-5 sm:p-6 space-y-4 bg-[var(--bg-surface)]/40">
              <div>
                <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[var(--text-secondary)] mb-2">
                  {t('detailSynonymsHeading')}
                </div>
                {entry.synonyms && entry.synonyms.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5 justify-end" dir="rtl">
                    {entry.synonyms.map((syn, idx) => {
                      const linked = findEntryByArabic(syn);
                      if (linked && linked.id !== entry.id) {
                        return (
                          <button
                            type="button"
                            key={idx}
                            onClick={() => onJumpToEntry(linked.id)}
                            className="font-arabic text-base px-2.5 py-0.5 bg-[var(--bg-ink)] text-[var(--text-on-ink)] border border-[var(--border-strong)] hover:bg-[var(--accent)] hover:text-white hover:border-[var(--accent)] transition-colors inline-flex items-center gap-1.5"
                            title={t('detailJumpToCard')}
                          >
                            <span>{syn}</span>
                            <Link2 className="w-3 h-3" aria-hidden="true" />
                          </button>
                        );
                      }
                      return (
                        <span
                          key={idx}
                          className="font-arabic text-base px-2.5 py-0.5 bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                        >
                          {syn}
                        </span>
                      );
                    })}
                  </div>
                ) : (
                  <span className="font-mono-swiss text-xs text-[var(--text-secondary)]">—</span>
                )}
              </div>

              <div>
                <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[var(--text-secondary)] mb-2">
                  {t('detailAntonymsHeading')}
                </div>
                {entry.antonyms && entry.antonyms.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5 justify-end" dir="rtl">
                    {entry.antonyms.map((ant, idx) => {
                      const linked = findEntryByArabic(ant);
                      if (linked && linked.id !== entry.id) {
                        return (
                          <button
                            type="button"
                            key={idx}
                            onClick={() => onJumpToEntry(linked.id)}
                            className="font-arabic text-base px-2.5 py-0.5 bg-[var(--bg-ink)] text-[var(--text-on-ink)] border border-[var(--border-strong)] hover:bg-[var(--accent)] hover:text-white hover:border-[var(--accent)] transition-colors inline-flex items-center gap-1.5"
                            title={t('detailJumpToCard')}
                          >
                            <span>{ant}</span>
                            <Link2 className="w-3 h-3" aria-hidden="true" />
                          </button>
                        );
                      }
                      return (
                        <span
                          key={idx}
                          className="font-arabic text-base px-2.5 py-0.5 bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-secondary)]"
                        >
                          {ant}
                        </span>
                      );
                    })}
                  </div>
                ) : (
                  <span className="font-mono-swiss text-xs text-[var(--text-secondary)]">—</span>
                )}
              </div>

              {(entry.imageBlob || entry.imageUrl) && (
                <div className="pt-3 border-t border-[var(--border-subtle)]">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                      {t('detailVisualRef')}
                    </span>
                    <span className="font-mono-swiss text-[10px] text-[var(--text-muted)]">
                      {t('detailClickZoom')}
                    </span>
                  </div>
                  <figure className="border border-[var(--border-strong)] bg-[var(--bg-elevated)] overflow-hidden group">
                    <div className="relative overflow-hidden bg-[var(--bg-surface)]">
                      <BlobImage
                        blob={entry.imageBlob}
                        src={entry.imageUrl}
                        alt={entry.meaning}
                        onClick={() => onOpenLightbox((entry.imageBlob || entry.imageUrl)!)}
                        className="w-full h-48 object-cover cursor-zoom-in transition-transform duration-300 group-hover:scale-[1.02]"
                      />
                    </div>
                    <figcaption className="px-3 py-1.5 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2 font-mono-swiss text-[10px] text-[var(--text-muted)]">
                      <span className="truncate">
                        {entry.imageBlob
                          ? t('detailPersonalPhoto')
                          : entry.imageCredit || t('detailOpenLicensePhoto')}
                      </span>
                      <span className="text-[var(--accent-text)] shrink-0">FIG.</span>
                    </figcaption>
                  </figure>
                </div>
              )}
            </div>
          </div>

          {/* CELL 3: HYBRID PRESS & MAGAZINE CONTEXTS */}
          <div className="p-5 sm:p-6 bg-[var(--bg-elevated)]">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div className="font-mono-swiss text-xs font-semibold uppercase tracking-widest text-[var(--text-primary)] flex items-center gap-2">
                <Newspaper className="w-4 h-4 text-[var(--accent-text)]" aria-hidden="true" />
                {t('detailContextsHeading', { count: (entry.contexts || []).length })}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleAutoEnrichDetail(true)}
                  disabled={aiBusy}
                  className="px-2.5 py-1.5 text-xs font-mono-swiss uppercase bg-[var(--accent)] hover:bg-[var(--accent-hover)] disabled:opacity-60 text-white inline-flex items-center gap-1.5 transition-colors"
                >
                  {aiBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  {t('detailFetchPress')}
                </button>
                <button
                  type="button"
                  onClick={() => setShowAddCtx((v) => !v)}
                  className="px-2.5 py-1.5 text-xs font-mono-swiss uppercase border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-ink)] hover:text-[var(--text-on-ink)] transition-colors"
                >
                  {showAddCtx ? t('detailCloseAddCtx') : t('detailAddManualCtx')}
                </button>
              </div>
            </div>

            {showAddCtx && (
              <form
                onSubmit={handleAddContext}
                className="mb-6 p-4 border border-[var(--border-strong)] bg-[var(--bg-surface)] space-y-3"
              >
                <div>
                  <label className="block font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)] mb-1">
                    {t('detailManualSentenceLabel')}
                  </label>
                  <textarea
                    required
                    rows={2}
                    dir="rtl"
                    value={ctxSentence}
                    onChange={(e) => setCtxSentence(e.target.value)}
                    placeholder={t('detailManualSentencePlaceholder')}
                    className="w-full p-2.5 font-arabic text-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)] mb-1">
                      {t('detailManualSourceLabel')}
                    </label>
                    <input
                      type="text"
                      list="press-source-suggestions"
                      value={ctxSource}
                      onChange={(e) => setCtxSource(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none"
                    />
                    <datalist id="press-source-suggestions">
                      {pressSources.map((s) => (
                        <option key={s.id} value={s.name} />
                      ))}
                    </datalist>
                  </div>
                  <div>
                    <label className="block font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)] mb-1">
                      {t('detailManualUrlLabel')}
                    </label>
                    <input
                      type="url"
                      dir="ltr"
                      value={ctxUrl}
                      onChange={(e) => setCtxUrl(e.target.value)}
                      placeholder="https://..."
                      className="w-full px-2.5 py-1.5 text-xs bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none"
                    />
                  </div>
                </div>
                <div>
                  <label className="block font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)] mb-1">
                    {t('detailManualNoteLabel')}
                  </label>
                  <input
                    type="text"
                    value={ctxNote}
                    onChange={(e) => setCtxNote(e.target.value)}
                    placeholder={t('detailManualNotePlaceholder')}
                    className="w-full px-2.5 py-1.5 text-xs bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    className="px-4 py-1.5 text-xs font-semibold uppercase tracking-wider bg-[var(--bg-ink)] text-[var(--text-on-ink)] hover:bg-[var(--accent)] hover:text-white transition-colors"
                  >
                    {t('detailSaveContext')}
                  </button>
                </div>
              </form>
            )}

            {!entry.contexts || entry.contexts.length === 0 ? (
              <div className="py-6 text-center border border-[var(--border-subtle)] font-mono-swiss text-xs text-[var(--text-secondary)]">
                {t('detailNoContexts')}
              </div>
            ) : (
              <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
                {entry.contexts.map((ctx) => {
                  const segments = highlightArabicSentence(
                    ctx.sentence,
                    entry.word,
                    entry.morphology?.forms || ''
                  );
                  const cleanSourceName = ctx.source.replace(/\s*\(YZ\)\s*/g, '').trim();
                  const hasSourceLink = isRealArticleUrl(ctx.url);
                  const markedUrl = hasSourceLink
                    ? buildMarkedSourceUrl(
                        ctx.url!,
                        ctx.sentence,
                        entry.word,
                        entry.morphology?.forms || ''
                      )
                    : '';
                  return (
                    <div key={ctx.id} className="py-4 group">
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <div className="flex flex-wrap items-center gap-2 font-mono-swiss text-[11px] text-[var(--text-secondary)]">
                          {ctx.category && (
                            <span className="px-1.5 py-0.5 border border-[var(--border-subtle)] text-[var(--text-primary)] uppercase text-[10px]">
                              {ctx.category}
                            </span>
                          )}
                          {hasSourceLink ? (
                            <a
                              href={markedUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 px-2 py-0.5 bg-[var(--accent)]/10 border border-[var(--accent)]/40 hover:bg-[var(--accent)] hover:text-white hover:border-[var(--accent)] text-[var(--accent-text)] font-semibold transition-colors"
                              title={t('detailOpenMarkedTitle')}
                            >
                              <span>{cleanSourceName || t('detailSourceLink')}</span>
                              <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                            </a>
                          ) : (
                            <span className="font-semibold text-[var(--text-primary)]">
                              {cleanSourceName}
                            </span>
                          )}
                          {ctx.source.includes('(YZ)') || /^Fusha\s/i.test(ctx.source) ? (
                            <span className="px-1.5 py-0.5 border border-[var(--accent)] text-[var(--accent-text)] uppercase text-[10px] font-semibold">
                              FUSHA
                            </span>
                          ) : !hasSourceLink &&
                            /(Kitab|Edebiyat|Hikâye|Hikaye|Hitabet|İktisat|Hukuk|Roman|Eser|Literature|Book)/i.test(
                              ctx.source
                            ) ? (
                            <span className="px-1.5 py-0.5 border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] uppercase text-[10px] font-semibold">
                              {t('detailBadgeBook')}
                            </span>
                          ) : null}
                          {ctx.date && <span>• {ctx.date}</span>}
                          {hasSourceLink && hasArticleReaderBackend() && (
                            <button
                              type="button"
                              onClick={() => setReaderCtx(ctx)}
                              className="px-1.5 py-0.5 border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-[10px] font-mono-swiss uppercase tracking-wider inline-flex items-center gap-1 transition-colors"
                              title={t('detailReadMarkedTitle')}
                            >
                              <BookOpen className="w-3 h-3" aria-hidden="true" />
                              {t('detailReadMarked')}
                            </button>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteContext(ctx.id)}
                          className="opacity-75 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 text-[var(--text-secondary)] hover:text-[var(--signal-red)] p-1.5 transition-opacity shrink-0"
                          title={t('detailDeleteContextTitle')}
                          aria-label={t('detailDeleteContextTitle')}
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>

                      {isPredominantlyArabic(ctx.sentence) ? (
                        <p dir="rtl" className="font-arabic text-xl text-[var(--text-primary)] leading-loose">
                          {segments.map((seg, i) =>
                            seg.match ? (
                              <mark
                                key={i}
                                className="bg-[var(--accent)]/15 text-[var(--text-primary)] border-b-2 border-[var(--accent)] px-1"
                              >
                                {seg.text}
                              </mark>
                            ) : (
                              <span key={i}>{seg.text}</span>
                            )
                          )}
                        </p>
                      ) : (
                        <p className="text-sm text-[var(--text-primary)] leading-relaxed bg-[var(--bg-surface)] p-3 border-s-2 border-[var(--accent)]">
                          {ctx.sentence}
                        </p>
                      )}

                      {ctx.note && (
                        <p
                          dir="auto"
                          className={`mt-2 text-[var(--text-secondary)] border-s-2 border-[var(--border-subtle)] ps-3 ${
                            isPredominantlyArabic(ctx.note) ? 'font-arabic-ui text-sm' : 'text-xs'
                          }`}
                        >
                          {ctx.note}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {readerCtx && (
        <ArticleReaderModal
          ctx={readerCtx}
          word={entry.word}
          forms={entry.morphology?.forms || ''}
          onClose={() => setReaderCtx(null)}
        />
      )}
    </div>
  );
}
