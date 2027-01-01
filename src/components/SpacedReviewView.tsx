import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  Bell,
  BellOff,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Eye,
  Image as ImageIcon,
  Newspaper,
  RotateCcw,
  Volume2,
} from 'lucide-react';
import { TYPE_TAGS } from '../constants/kelimat';
import type { DueStats, SRSRating, WordEntry } from '../types/kelimat';
import { highlightArabicSentence, maskArabicSentence, parseMeanings } from '../utils/arabic';
import { getEntrySenses, isPredominantlyArabic } from '../utils/normalizeEntry';
import {
  SRS_LEARN_AHEAD_MS,
  calculateNextSRS,
  formatRelativeTime,
  getPreviewIntervals,
  normalizeSRS,
} from '../utils/srs';
import { useI18n } from '../i18n/I18nContext';
import { AudioPlayer, BlobImage } from './MediaWidgets';

interface SpacedReviewViewProps {
  entries: WordEntry[];
  dueStats: DueStats;
  dailyNewLimit: number;
  onChangeDailyNewLimit: (limit: number) => void;
  reminderEnabled: boolean;
  onToggleReminder: () => Promise<void> | void;
  onUpdateEntry: (entry: WordEntry) => Promise<void>;
  onOpenLightbox: (media: Blob | string) => void;
  onOpenDetailCard?: (entryId: string) => void;
}

interface UndoRecord {
  previousEntry: WordEntry;
  wasGraduatedOut: boolean;
}

type CardBucket = 'new' | 'learning' | 'review';

function getCardBucket(entry: WordEntry): CardBucket {
  const s = normalizeSRS(entry.srs).status;
  if (s === 'new') return 'new';
  if (s === 'learning' || s === 'relearning') return 'learning';
  return 'review';
}

/**
 * Kelimat Priority Card Selector:
 * 1. Intraday learning / relearning cards whose timer has elapsed (nextReview <= now), earliest first.
 * 2. Graduated review cards due now (oldest overdue first).
 * 3. New cards remaining in today's session.
 * 4. Learn-Ahead (20 min window): if only learning cards remain waiting <= 20 min,
 *    allow immediate review so the session finishes cleanly without dead waits.
 */
function pickNextReviewCard(
  cards: WordEntry[],
  now: number,
  isCustomCram: boolean
): { card: WordEntry; isLearnAhead: boolean } | null {
  if (cards.length === 0) return null;

  const learningDueNow: WordEntry[] = [];
  const learningAhead: WordEntry[] = [];
  const reviewsDue: WordEntry[] = [];
  const newCards: WordEntry[] = [];

  for (const c of cards) {
    const srs = normalizeSRS(c.srs);
    if (srs.status === 'learning' || srs.status === 'relearning') {
      if (srs.nextReview <= now) {
        learningDueNow.push(c);
      } else if (srs.nextReview <= now + SRS_LEARN_AHEAD_MS) {
        learningAhead.push(c);
      }
    } else if (srs.status === 'review') {
      if (isCustomCram || srs.nextReview <= now) {
        reviewsDue.push(c);
      }
    } else {
      newCards.push(c);
    }
  }

  if (learningDueNow.length > 0) {
    learningDueNow.sort((a, b) => normalizeSRS(a.srs).nextReview - normalizeSRS(b.srs).nextReview);
    return { card: learningDueNow[0], isLearnAhead: false };
  }

  if (reviewsDue.length > 0) {
    reviewsDue.sort((a, b) => normalizeSRS(a.srs).nextReview - normalizeSRS(b.srs).nextReview);
    return { card: reviewsDue[0], isLearnAhead: false };
  }

  if (newCards.length > 0) {
    return { card: newCards[0], isLearnAhead: false };
  }

  if (learningAhead.length > 0) {
    learningAhead.sort((a, b) => normalizeSRS(a.srs).nextReview - normalizeSRS(b.srs).nextReview);
    return { card: learningAhead[0], isLearnAhead: true };
  }

  return null;
}

const DAILY_LIMIT_VALUES = [10, 20, 30, 50, 0] as const;

export default function SpacedReviewView({
  entries,
  dueStats,
  dailyNewLimit,
  onChangeDailyNewLimit,
  reminderEnabled,
  onToggleReminder,
  onUpdateEntry,
  onOpenLightbox,
  onOpenDetailCard,
}: SpacedReviewViewProps) {
  const { t, tTag, lang } = useI18n();
  const [scope, setScope] = useState<'due' | 'tag' | 'last7'>('due');
  const [scopeTag, setScopeTag] = useState('Fiil');
  const [direction, setDirection] = useState<'ar-tr' | 'tr-ar'>('ar-tr');

  const availableTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const e of entries) {
      for (const t of e.typeTags || []) {
        counts.set(t, (counts.get(t) || 0) + 1);
      }
    }
    const ordered = new Set<string>([...TYPE_TAGS, ...Array.from(counts.keys())]);
    return Array.from(ordered)
      .filter((t) => (counts.get(t) || 0) > 0)
      .map((tag) => ({ tag, count: counts.get(tag) || 0 }));
  }, [entries]);

  useEffect(() => {
    if (availableTags.length > 0 && !availableTags.some((t) => t.tag === scopeTag)) {
      setScopeTag(availableTags[0].tag);
    }
  }, [availableTags, scopeTag]);

  // Active spaced-repetition study session state
  const [sessionCards, setSessionCards] = useState<WordEntry[] | null>(null);
  const [sessionIsCustomCram, setSessionIsCustomCram] = useState(false);
  const [flipped, setFlipped] = useState(false);
  const [showClozeHint, setShowClozeHint] = useState(false);
  const [showAnsAudio, setShowAnsAudio] = useState(false);
  const [showAnsImage, setShowAnsImage] = useState(false);
  const [showAnsContexts, setShowAnsContexts] = useState(false);
  const [activeSenseIdx, setActiveSenseIdx] = useState(0);
  const [sessionDoneCount, setSessionDoneCount] = useState(0);
  const [undoStack, setUndoStack] = useState<UndoRecord[]>([]);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [ratingBusy, setRatingBusy] = useState(false);

  // Tick every 5 seconds during an active session so 1dk/10dk learning cards mature right on time!
  useEffect(() => {
    if (!sessionCards) return;
    const id = window.setInterval(() => setNowTick(Date.now()), 5000);
    return () => window.clearInterval(id);
  }, [sessionCards]);

  const startSession = () => {
    const now = Date.now();
    const sevenDaysAgo = now - 7 * 24 * 60 * 60 * 1000;
    const isCustom = scope !== 'due';

    let pool: WordEntry[] = [];
    if (scope === 'due') {
      const learningList: WordEntry[] = [];
      const reviewList: WordEntry[] = [];
      const newList: WordEntry[] = [];

      for (const e of entries) {
        const srs = normalizeSRS(e.srs);
        if (srs.status === 'learning' || srs.status === 'relearning') {
          if (srs.nextReview <= now + SRS_LEARN_AHEAD_MS) {
            learningList.push({ ...e, srs });
          }
        } else if (srs.status === 'review') {
          if (srs.nextReview <= now) {
            reviewList.push({ ...e, srs });
          }
        } else {
          newList.push({ ...e, srs });
        }
      }

      learningList.sort((a, b) => a.srs.nextReview - b.srs.nextReview);
      reviewList.sort((a, b) => a.srs.nextReview - b.srs.nextReview);
      // Newest added cards first so user's freshly created & enriched entries appear immediately
      newList.sort((a, b) => b.createdAt - a.createdAt);
      const allowedNew = newList.slice(0, dueStats.newCount);

      pool = [...learningList, ...reviewList, ...allowedNew];
    } else if (scope === 'tag') {
      pool = entries
        .filter((e) => (e.typeTags || []).includes(scopeTag))
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((e) => ({ ...e, srs: normalizeSRS(e.srs) }));
    } else if (scope === 'last7') {
      pool = entries
        .filter((e) => e.createdAt >= sevenDaysAgo)
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((e) => ({ ...e, srs: normalizeSRS(e.srs) }));
    }

    setNowTick(now);
    setSessionIsCustomCram(isCustom);
    setSessionCards(pool);
    setFlipped(false);
    setShowClozeHint(false);
    setSessionDoneCount(0);
    setUndoStack([]);
  };

  const activePick = useMemo(
    () => (sessionCards ? pickNextReviewCard(sessionCards, nowTick, sessionIsCustomCram) : null),
    [sessionCards, nowTick, sessionIsCustomCram]
  );

  // Always calibrate the active review card with the latest live entry from `entries`
  // (keeping the active session's SRS state) so edits, images, audio, contexts & synonyms stay 100% in sync!
  const currentCard = useMemo(() => {
    const picked = activePick?.card ?? null;
    if (!picked) return null;
    const live = entries.find((e) => e.id === picked.id);
    if (!live) return picked;
    return {
      ...live,
      srs: picked.srs,
    };
  }, [activePick, entries]);
  const isLearnAhead = activePick?.isLearnAhead ?? false;

  // Always collapse answer media/context drawers & reset sense index on new card or flip
  useEffect(() => {
    setShowAnsAudio(false);
    setShowAnsImage(false);
    setShowAnsContexts(false);
    setActiveSenseIdx(0);
  }, [currentCard?.id, flipped]);

  // 3-bucket live remaining counters (New / Learning / Review)
  const sessionBucketCounts = useMemo(() => {
    let newRem = 0;
    let learningRem = 0;
    let reviewRem = 0;
    if (sessionCards) {
      for (const c of sessionCards) {
        const b = getCardBucket(c);
        if (b === 'new') newRem++;
        else if (b === 'learning') learningRem++;
        else reviewRem++;
      }
    }
    return { newRem, learningRem, reviewRem };
  }, [sessionCards]);

  const handleRate = useCallback(
    async (rating: SRSRating) => {
      if (!currentCard || ratingBusy) return;
      setRatingBusy(true);
      const now = Date.now();
      const prevSnapshot: WordEntry = {
        ...currentCard,
        srs: normalizeSRS(currentCard.srs),
      };
      const { srs: nextSRS } = calculateNextSRS(prevSnapshot.srs, rating, now, lang);
      const updated: WordEntry = { ...currentCard, srs: nextSRS };

      // Does this card stay in the active session (intraday learning/relearning) or graduate out?
      const staysInSession =
        (nextSRS.status === 'learning' || nextSRS.status === 'relearning') &&
        nextSRS.nextReview <= now + SRS_LEARN_AHEAD_MS;

      setFlipped(false);
      setShowClozeHint(false);
      setNowTick(now);
      setUndoStack((prev) => [...prev.slice(-19), { previousEntry: prevSnapshot, wasGraduatedOut: !staysInSession }]);

      setSessionCards((prev) => {
        if (!prev) return prev;
        if (staysInSession) {
          // Update in place and move to the back so other cards appear first while its timer ticks
          return [...prev.filter((c) => c.id !== updated.id), updated];
        }
        return prev.filter((c) => c.id !== updated.id);
      });

      if (!staysInSession) {
        setSessionDoneCount((c) => c + 1);
      }

      try {
        await onUpdateEntry(updated);
      } finally {
        setRatingBusy(false);
      }
    },
    [currentCard, ratingBusy, onUpdateEntry, lang]
  );

  const handleUndo = useCallback(async () => {
    if (undoStack.length === 0 || ratingBusy) return;
    const last = undoStack[undoStack.length - 1];
    setRatingBusy(true);
    setUndoStack((prev) => prev.slice(0, -1));
    setFlipped(false);
    setShowClozeHint(false);
    setNowTick(Date.now());

    setSessionCards((prev) => {
      if (!prev) return prev;
      const without = prev.filter((c) => c.id !== last.previousEntry.id);
      return [last.previousEntry, ...without];
    });
    if (last.wasGraduatedOut) {
      setSessionDoneCount((c) => Math.max(0, c - 1));
    }

    try {
      await onUpdateEntry(last.previousEntry);
    } finally {
      setRatingBusy(false);
    }
  }, [undoStack, ratingBusy, onUpdateEntry]);

  useEffect(() => {
    if (sessionCards === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        handleUndo();
        return;
      }

      if (!currentCard) return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (!flipped) setFlipped(true);
      } else if (flipped) {
        if (e.key === '1') handleRate('again');
        else if (e.key === '2') handleRate('hard');
        else if (e.key === '3') handleRate('good');
        else if (e.key === '4') handleRate('easy');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sessionCards, currentCard, flipped, handleRate, handleUndo]);

  const notifSupported = typeof window !== 'undefined' && 'Notification' in window;

  if (sessionCards === null) {
    return (
      <div className="max-w-2xl mx-auto">
        <div className="pb-4 mb-5 sm:pb-6 sm:mb-8 border-b border-[var(--border-strong)]">
          <h1 className="font-display text-2xl sm:text-[28px] font-bold tracking-[-0.025em] leading-tight text-[var(--text-primary)]">
            {t('reviewTitle')}
          </h1>
        </div>

        <div className="border-t-2 border-t-[var(--border-strong)] border-x border-b border-x-[var(--border-subtle)] border-b-[var(--border-subtle)] bg-[var(--bg-elevated)]">
          <div className="grid grid-cols-3 divide-x divide-[var(--border-subtle)] rtl:divide-x-reverse border-b border-[var(--border-subtle)]">
            <div className="p-3 sm:p-5 text-center">
              <div className="text-[11px] sm:text-xs font-medium text-[var(--text-secondary)]">
                {t('reviewNewToday')}
              </div>
              <div className="font-display text-2xl sm:text-4xl font-bold tracking-tight text-[var(--accent-text)] mt-1">
                {String(dueStats.newCount).padStart(2, '0')}
              </div>
              {dueStats.totalNewCount > dueStats.newCount && (
                <div className="font-mono-swiss text-[10px] text-[var(--text-muted)] mt-1">
                  {t('reviewTotalNew', { count: dueStats.totalNewCount })}
                </div>
              )}
            </div>
            <div className="p-3 sm:p-5 text-center">
              <div className="text-[11px] sm:text-xs font-medium text-[var(--text-secondary)]">
                {t('reviewLearning')}
              </div>
              <div className="font-display text-2xl sm:text-4xl font-bold tracking-tight text-[var(--signal-red)] mt-1">
                {String(dueStats.learningCount).padStart(2, '0')}
              </div>
              <div className="font-mono-swiss text-[10px] text-[var(--text-muted)] mt-1">
                {t('reviewLearningSteps')}
              </div>
            </div>
            <div className="p-3 sm:p-5 text-center">
              <div className="text-[11px] sm:text-xs font-medium text-[var(--text-secondary)]">
                {t('reviewDue')}
              </div>
              <div className="font-display text-2xl sm:text-4xl font-bold tracking-tight text-[var(--text-primary)] mt-1">
                {String(dueStats.reviewCount).padStart(2, '0')}
              </div>
              {dueStats.totalDue === 0 && dueStats.nextDueAt && (
                <div className="font-mono-swiss text-[10px] text-[var(--text-muted)] mt-1">
                  {t('reviewNextCard', { time: formatRelativeTime(dueStats.nextDueAt, lang) })}
                </div>
              )}
            </div>
          </div>

          <div className="p-4 sm:p-6 space-y-5 sm:space-y-6">
            <div>
              <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[var(--text-secondary)] mb-2">
                {t('reviewScope')}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {(
                  [
                    { id: 'due', label: t('reviewScopeDue', { count: dueStats.totalDue }) },
                    { id: 'tag', label: t('reviewScopeTag') },
                    { id: 'last7', label: t('reviewScopeLast7') },
                  ] as const
                ).map((opt) => (
                  <button
                    type="button"
                    key={opt.id}
                    onClick={() => setScope(opt.id)}
                    className={`px-3 py-2.5 text-xs font-medium border text-start transition-colors ${
                      scope === opt.id
                        ? 'bg-[var(--bg-ink)] text-[var(--text-on-ink)] border-[var(--border-strong)]'
                        : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {scope === 'tag' && (
                <div className="mt-3">
                  <select
                    value={scopeTag}
                    onChange={(e) => setScopeTag(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-[var(--border-strong)] bg-[var(--bg-elevated)] focus:outline-none"
                  >
                    {availableTags.map(({ tag, count }) => (
                      <option key={tag} value={tag}>
                        {t('reviewTagOption', { tag: tTag(tag), count })}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[var(--text-secondary)] mb-2">
                  {t('reviewDirection')}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setDirection('ar-tr')}
                    className={`px-2.5 py-2.5 text-xs font-medium border flex items-center justify-center gap-1.5 ${
                      direction === 'ar-tr'
                        ? 'bg-[var(--bg-ink)] text-[var(--text-on-ink)] border-[var(--border-strong)]'
                        : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    {t('reviewDirArToUi')} <ArrowRightLeft className="w-3 h-3" aria-hidden="true" />{' '}
                    {t('reviewDirUiToAr')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setDirection('tr-ar')}
                    className={`px-2.5 py-2.5 text-xs font-medium border flex items-center justify-center gap-1.5 ${
                      direction === 'tr-ar'
                        ? 'bg-[var(--bg-ink)] text-[var(--text-on-ink)] border-[var(--border-strong)]'
                        : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    {t('reviewDirUiToAr')} <ArrowRightLeft className="w-3 h-3" aria-hidden="true" />{' '}
                    {t('reviewDirArToUi')}
                  </button>
                </div>
              </div>

              <div>
                <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[var(--text-secondary)] mb-2">
                  {t('reviewDailyLimit')}
                </div>
                <select
                  value={dailyNewLimit}
                  onChange={(e) => onChangeDailyNewLimit(Number(e.target.value))}
                  aria-label={t('reviewDailyLimit')}
                  className="w-full px-3 py-2.5 text-xs font-medium border border-[var(--border-subtle)] hover:border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                >
                  {DAILY_LIMIT_VALUES.map((val) => (
                    <option key={val} value={val}>
                      {val === 0 ? t('reviewUnlimited') : t('reviewPerDay', { count: val })}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <button
              type="button"
              onClick={startSession}
              className="w-full py-3 bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-semibold uppercase tracking-widest transition-colors"
            >
              {t('reviewStartSession')}
            </button>

            {/* Quiet, Opt-in Study Reminder Control */}
            <div className="pt-4 border-t border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs font-medium text-[var(--text-primary)] flex items-center gap-1.5">
                {reminderEnabled ? (
                  <Bell className="w-3.5 h-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                ) : (
                  <BellOff className="w-3.5 h-3.5 text-[var(--text-muted)]" aria-hidden="true" />
                )}
                {t('reviewQuietInvite')}
              </div>
              {notifSupported && (
                <button
                  type="button"
                  onClick={onToggleReminder}
                  className={`px-3 py-1.5 text-[11px] font-mono-swiss uppercase border transition-colors shrink-0 ${
                    reminderEnabled
                      ? 'bg-[var(--accent)] text-white border-[var(--accent)]'
                      : 'bg-[var(--bg-app)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {reminderEnabled ? t('reviewNotifOn') : t('reviewNotifOff')}
                </button>
              )}
            </div>

            <div className="text-center font-mono-swiss text-[11px] text-[var(--text-secondary)]">
              {t('reviewShortcuts')}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!currentCard) {
    return (
      <div className="max-w-xl mx-auto border border-[var(--border-strong)] p-10 text-center bg-[var(--bg-elevated)]">
        <div className="font-mono-swiss text-xs uppercase tracking-widest text-[var(--accent-text)] mb-2 font-semibold">
          {t('reviewSessionDone')}
        </div>
        <h3 className="text-xl font-bold mb-2">
          {sessionDoneCount > 0
            ? t('reviewDoneSummary', { count: sessionDoneCount })
            : t('reviewEmptyPool')}
        </h3>
        <p className="text-xs text-[var(--text-secondary)] mb-6">
          {dueStats.nextDueAt
            ? t('reviewScheduledNext', { time: formatRelativeTime(dueStats.nextDueAt, lang) })
            : t('reviewScheduledGeneric')}
        </p>
        <div className="flex items-center justify-center gap-2">
          {undoStack.length > 0 && (
            <button
              type="button"
              onClick={handleUndo}
              className="px-4 py-2.5 border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs font-semibold uppercase tracking-wider inline-flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              {t('reviewUndoLast')}
            </button>
          )}
          <button
            type="button"
            onClick={() => setSessionCards(null)}
            className="px-5 py-2.5 bg-[var(--bg-ink)] text-[var(--text-on-ink)] text-xs font-semibold uppercase tracking-wider"
          >
            {t('reviewBackToMenu')}
          </button>
        </div>
      </div>
    );
  }

  const cardSrs = normalizeSRS(currentCard.srs);
  const currentBucket = getCardBucket(currentCard);
  const intervals = getPreviewIntervals(cardSrs, nowTick, lang);
  const cardSenses = getEntrySenses(currentCard);
  const isMultiSense = cardSenses.length >= 2;
  const safeSenseIdx = Math.min(activeSenseIdx, Math.max(0, cardSenses.length - 1));
  const activeSense = cardSenses[safeSenseIdx] || cardSenses[0];

  const activeWord = activeSense?.vocalizedWord || currentCard.word;
  const activeNuance = activeSense?.nuance || (!isMultiSense ? currentCard.nuance : '') || '';
  const activeMorph = {
    root: activeSense?.morphology?.root || currentCard.morphology?.root || '',
    forms: activeSense?.morphology?.forms || (!isMultiSense ? currentCard.morphology?.forms || '' : ''),
    preposition:
      activeSense?.morphology?.preposition ||
      (!isMultiSense ? currentCard.morphology?.preposition || '' : ''),
  };
  const activePrepUsages =
    activeSense?.prepositionUsages && activeSense.prepositionUsages.length > 0
      ? activeSense.prepositionUsages
      : !isMultiSense
      ? currentCard.prepositionUsages || []
      : [];
  const activeSynonyms =
    activeSense?.synonyms && activeSense.synonyms.length > 0
      ? activeSense.synonyms
      : !isMultiSense
      ? currentCard.synonyms || []
      : [];
  const activeAntonyms =
    activeSense?.antonyms && activeSense.antonyms.length > 0
      ? activeSense.antonyms
      : !isMultiSense
      ? currentCard.antonyms || []
      : [];
  const hasMorphOrLex = Boolean(
    activeMorph.root ||
      activeMorph.forms ||
      (activeMorph.preposition && activePrepUsages.length === 0) ||
      activeSynonyms.length > 0 ||
      activeAntonyms.length > 0
  );

  const hasAudio = Boolean(currentCard.audioBlob || currentCard.audioUrl);
  const hasImage = Boolean(currentCard.imageBlob || currentCard.imageUrl);
  const allUniqueContexts = (() => {
    const seen = new Set<string>();
    const combined = [
      ...(currentCard.contexts || []),
      ...cardSenses.flatMap((s) => s.contexts || []),
    ];
    return combined.filter((ctx) => {
      const key = (ctx.sentence || '').trim();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  })();
  const answerContexts =
    isMultiSense && activeSense?.contexts && activeSense.contexts.length > 0
      ? activeSense.contexts
      : allUniqueContexts;
  const firstCtx = allUniqueContexts[0];
  const hasAnyAttachment = hasAudio || hasImage || answerContexts.length > 0;
  const learnAheadMins = isLearnAhead
    ? Math.max(1, Math.ceil((cardSrs.nextReview - nowTick) / 60_000))
    : 0;

  return (
    <div className="max-w-2xl mx-auto">
      {/* 3-Color Live Queue Header + Undo */}
      <div className="flex items-center justify-between mb-4 font-mono-swiss text-xs gap-2">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setSessionCards(null)}
            className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] uppercase"
          >
            {t('reviewFinish')}
          </button>
          {undoStack.length > 0 && (
            <button
              type="button"
              onClick={handleUndo}
              disabled={ratingBusy}
              className="text-[var(--text-secondary)] hover:text-[var(--accent-text)] inline-flex items-center gap-1 uppercase disabled:opacity-40"
              title={t('reviewUndoTitle')}
            >
              <RotateCcw className="w-3 h-3" aria-hidden="true" />
              {t('reviewUndo')}
            </button>
          )}
        </div>

        {/* 3-bucket counters: Blue (New) • Red (Learning) • Ink (Review) */}
        <div className="flex items-center gap-3">
          <span
            title={t('reviewBucketNewTitle')}
            className={`font-semibold text-[var(--accent-text)] ${
              currentBucket === 'new' ? 'underline underline-offset-4 decoration-2' : 'opacity-75'
            }`}
          >
            {sessionBucketCounts.newRem}
          </span>
          <span
            title={t('reviewBucketLearningTitle')}
            className={`font-semibold text-[var(--signal-red)] ${
              currentBucket === 'learning' ? 'underline underline-offset-4 decoration-2' : 'opacity-75'
            }`}
          >
            {sessionBucketCounts.learningRem}
          </span>
          <span
            title={t('reviewBucketReviewTitle')}
            className={`font-semibold text-[var(--text-primary)] ${
              currentBucket === 'review' ? 'underline underline-offset-4 decoration-2' : 'opacity-75'
            }`}
          >
            {sessionBucketCounts.reviewRem}
          </span>
          <span className="text-[var(--text-muted)]">|</span>
          <span className="text-[var(--text-secondary)]">
            {t('reviewDoneCount', { count: sessionDoneCount })}
          </span>
        </div>
      </div>

      <div className="border-t-2 border-t-[var(--accent)] border-x border-b border-x-[var(--border-subtle)] border-b-[var(--border-subtle)] bg-[var(--bg-elevated)]">
        <div className="p-5 sm:p-12 [@media(max-height:520px)]:py-4 [@media(max-height:520px)]:px-6 text-center border-b border-[var(--border-subtle)]">
          <div className="flex flex-wrap items-center justify-center gap-1.5 mb-5 sm:mb-6 [@media(max-height:520px)]:mb-2.5">
            {isLearnAhead && (
              <span className="inline-flex items-center gap-1 font-mono-swiss text-[10px] uppercase px-2 py-0.5 border border-[var(--signal-red)] text-[var(--signal-red)]">
                <Clock className="w-3 h-3" aria-hidden="true" />
                {t('reviewLearnAhead', { mins: learnAheadMins })}
              </span>
            )}
            {(currentCard.typeTags || []).map((tag) => (
              <span
                key={tag}
                className="text-xs px-2.5 py-0.5 border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-secondary)]"
              >
                {tTag(tag)}
              </span>
            ))}
          </div>

          {direction === 'ar-tr' ? (
            <div dir="rtl" className="font-arabic text-3xl sm:text-6xl [@media(max-height:520px)]:text-4xl font-bold text-[var(--text-primary)] mb-4 [@media(max-height:520px)]:mb-2 break-words leading-[1.55]">
              {currentCard.word}
            </div>
          ) : (
            (() => {
              const senses = parseMeanings(currentCard.meaning);
              if (senses.length > 1) {
                return (
                  <ol className="max-w-lg mx-auto text-start divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)] bg-[var(--bg-app)] mb-4 [@media(max-height:520px)]:mb-2">
                    {senses.map((s, idx) => (
                      <li key={idx} className="px-3 py-2 flex items-baseline gap-2.5">
                        <span className="font-mono-swiss text-[10px] font-semibold text-[var(--accent-text)] shrink-0">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <span
                          dir="auto"
                          className={`flex-1 font-bold text-[var(--text-primary)] break-words ${
                            isPredominantlyArabic(s)
                              ? 'font-arabic text-xl sm:text-2xl leading-relaxed'
                              : 'font-display text-base sm:text-xl'
                          }`}
                        >
                          {s}
                        </span>
                      </li>
                    ))}
                  </ol>
                );
              }
              const single = senses[0] || currentCard.meaning;
              return (
                <div
                  dir="auto"
                  className={`font-bold text-[var(--text-primary)] mb-4 [@media(max-height:520px)]:mb-2 break-words ${
                    isPredominantlyArabic(single)
                      ? 'font-arabic text-2xl sm:text-4xl leading-relaxed'
                      : 'font-display text-xl sm:text-3xl [@media(max-height:520px)]:text-xl'
                  }`}
                >
                  {single}
                </div>
              );
            })()
          )}

          {!flipped && direction === 'ar-tr' && hasAudio && (
            <div className="mt-3">
              <AudioPlayer blob={currentCard.audioBlob} src={currentCard.audioUrl} />
            </div>
          )}

          {!flipped && firstCtx && (
            <div className="mt-6">
              {!showClozeHint ? (
                <button
                  type="button"
                  onClick={() => setShowClozeHint(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono-swiss uppercase border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                  {t('reviewShowHint')}
                </button>
              ) : (
                <div className="mt-4 p-4 bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-right">
                  <div className="font-mono-swiss text-[10px] text-[var(--text-secondary)] mb-1 text-start uppercase">
                    {t('reviewHintPrefix')} • {firstCtx.source.replace(/\s*\(YZ\)\s*/g, '').trim()}
                  </div>
                  <p dir="rtl" className="font-arabic text-xl text-[var(--text-primary)]">
                    {maskArabicSentence(
                      firstCtx.sentence,
                      currentCard.word,
                      currentCard.morphology?.forms || ''
                    )}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        {flipped ? (
          <div>
            <div className="p-4 sm:p-8 bg-[var(--bg-surface)]/50 space-y-5">
              {/* Multi-Sense (Ecnâs) Switcher inside Flipped Answer */}
              {isMultiSense && (
                <div className="flex items-center gap-1.5 pb-3 border-b border-[var(--border-subtle)]">
                  <button
                    type="button"
                    disabled={safeSenseIdx === 0}
                    onClick={() => setActiveSenseIdx((i) => Math.max(0, i - 1))}
                    className="h-8 w-8 flex items-center justify-center border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--accent)] disabled:opacity-35 shrink-0 transition-colors"
                    aria-label={t('detailPrevSense')}
                    title={t('detailPrevSense')}
                  >
                    <ChevronLeft className="w-3.5 h-3.5 rtl:rotate-180" />
                  </button>
                  <div className="flex-1 flex items-center gap-1.5 overflow-x-auto min-w-0 touch-pan-x">
                    {cardSenses.map((s, idx) => {
                      const active = idx === safeSenseIdx;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => setActiveSenseIdx(idx)}
                          className={`h-8 px-2.5 text-xs font-medium border shrink-0 inline-flex items-center gap-1.5 transition-colors ${
                            active
                              ? 'border-[var(--accent)] bg-[var(--accent)] text-white font-semibold'
                              : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
                          }`}
                        >
                          <span className="font-mono-swiss text-[10px] font-bold">
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          <span dir="rtl" className="font-arabic text-sm leading-none max-w-[90px] truncate">
                            {s.vocalizedWord || currentCard.word}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <span className="font-mono-swiss text-[10px] font-semibold text-[var(--text-secondary)] px-1 shrink-0">
                    {safeSenseIdx + 1}/{cardSenses.length}
                  </span>
                  <button
                    type="button"
                    disabled={safeSenseIdx >= cardSenses.length - 1}
                    onClick={() => setActiveSenseIdx((i) => Math.min(cardSenses.length - 1, i + 1))}
                    className="h-8 w-8 flex items-center justify-center border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--accent)] disabled:opacity-35 shrink-0 transition-colors"
                    aria-label={t('detailNextSense')}
                    title={t('detailNextSense')}
                  >
                    <ChevronRight className="w-3.5 h-3.5 rtl:rotate-180" />
                  </button>
                </div>
              )}

              <div className="text-center">
                {isMultiSense && activeSense?.vocalizedWord && (
                  <div
                    dir="rtl"
                    className="font-arabic text-2xl sm:text-3xl font-bold text-[var(--accent-text)] mb-1.5 leading-relaxed"
                  >
                    {activeSense.vocalizedWord}
                  </div>
                )}
                {direction === 'ar-tr' ? (
                  (() => {
                    const displayMeaning = activeSense?.meaning || currentCard.meaning;
                    return (
                      <div
                        dir="auto"
                        className={`font-bold text-[var(--text-primary)] break-words ${
                          isPredominantlyArabic(displayMeaning)
                            ? 'font-arabic text-xl sm:text-2xl leading-relaxed'
                            : 'text-lg sm:text-xl'
                        }`}
                      >
                        {displayMeaning}
                      </div>
                    );
                  })()
                ) : (
                  <div dir="rtl" className="font-arabic text-3xl sm:text-4xl font-bold text-[var(--text-primary)] break-words leading-[1.55]">
                    {activeWord}
                  </div>
                )}
                {activeNuance && (
                  <p
                    dir="auto"
                    className={`mt-2 text-[var(--text-secondary)] max-w-lg mx-auto leading-relaxed ${
                      isPredominantlyArabic(activeNuance) ? 'font-arabic-ui text-sm' : 'text-xs'
                    }`}
                  >
                    {activeNuance}
                  </p>
                )}
              </div>

              {hasMorphOrLex && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-[var(--border-subtle)] text-xs">
                  <div className="space-y-1">
                    {activeMorph.root && (
                      <div>
                        <span className="font-mono-swiss text-[10px] text-[var(--text-secondary)]">
                          {t('reviewRootLabel')}{' '}
                        </span>
                        <span dir="rtl" className="font-arabic text-base">
                          {activeMorph.root}
                        </span>
                      </div>
                    )}
                    {activeMorph.forms && (
                      <div>
                        <span className="font-mono-swiss text-[10px] text-[var(--text-secondary)]">
                          {t('reviewFormsLabel')}{' '}
                        </span>
                        <span dir="rtl" className="font-arabic text-base">
                          {activeMorph.forms}
                        </span>
                      </div>
                    )}
                    {activeMorph.preposition && activePrepUsages.length === 0 && (
                      <div>
                        <span className="font-mono-swiss text-[10px] text-[var(--text-secondary)]">
                          {t('reviewPrepLabel')}{' '}
                        </span>
                        <span dir="rtl" className="font-arabic text-base font-bold text-[var(--accent-text)]">
                          {activeMorph.preposition}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="sm:text-end space-y-1">
                    {activeSynonyms.length > 0 && (
                      <div>
                        <span className="font-mono-swiss text-[10px] text-[var(--text-secondary)]">
                          ≈ المرادف:{' '}
                        </span>
                        <span dir="rtl" className="font-arabic text-base">
                          {activeSynonyms.join('، ')}
                        </span>
                      </div>
                    )}
                    {activeAntonyms.length > 0 && (
                      <div>
                        <span className="font-mono-swiss text-[10px] text-[var(--text-secondary)]">
                          ≠ الضد:{' '}
                        </span>
                        <span dir="rtl" className="font-arabic text-base text-[var(--text-secondary)]">
                          {activeAntonyms.join('، ')}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {activePrepUsages.length > 0 && (
                <div className="pt-3 border-t border-[var(--border-subtle)] space-y-1.5">
                  <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[var(--accent-text)] font-semibold">
                    {t('reviewPrepMeanings')}
                  </div>
                  <div className="divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                    {activePrepUsages.map((u, idx) => (
                      <div key={idx} className="px-3 py-1.5 flex items-baseline justify-between gap-3">
                        <span
                          dir="auto"
                          className={`text-[var(--text-primary)] flex-1 ${
                            isPredominantlyArabic(u.meaning || '') ? 'font-arabic-ui text-sm' : 'text-xs'
                          }`}
                        >
                          {u.meaning}
                        </span>
                        <span
                          dir="rtl"
                          className="font-arabic text-base font-bold text-[var(--accent-text)] shrink-0"
                        >
                          {u.preposition}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {(hasAnyAttachment || onOpenDetailCard) && (
                <div className="pt-3 border-t border-[var(--border-subtle)] space-y-3">
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {hasAudio && (
                      <button
                        type="button"
                        aria-expanded={showAnsAudio}
                        onClick={() => setShowAnsAudio((v) => !v)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono-swiss uppercase border transition-colors ${
                          showAnsAudio
                            ? 'bg-[var(--bg-ink)] text-[var(--text-on-ink)] border-[var(--bg-ink)]'
                            : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-strong)] hover:border-[var(--accent)] hover:text-[var(--accent-text)]'
                        }`}
                      >
                        <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                        {t('reviewToggleAudio')}
                      </button>
                    )}
                    {hasImage && (
                      <button
                        type="button"
                        aria-expanded={showAnsImage}
                        onClick={() => setShowAnsImage((v) => !v)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono-swiss uppercase border transition-colors ${
                          showAnsImage
                            ? 'bg-[var(--bg-ink)] text-[var(--text-on-ink)] border-[var(--bg-ink)]'
                            : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-strong)] hover:border-[var(--accent)] hover:text-[var(--accent-text)]'
                        }`}
                      >
                        <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
                        {t('reviewToggleImage')}
                      </button>
                    )}
                    {answerContexts.length > 0 && (
                      <button
                        type="button"
                        aria-expanded={showAnsContexts}
                        onClick={() => setShowAnsContexts((v) => !v)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono-swiss uppercase border transition-colors ${
                          showAnsContexts
                            ? 'bg-[var(--bg-ink)] text-[var(--text-on-ink)] border-[var(--bg-ink)]'
                            : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-strong)] hover:border-[var(--accent)] hover:text-[var(--accent-text)]'
                        }`}
                      >
                        <Newspaper className="w-3.5 h-3.5" aria-hidden="true" />
                        {t('reviewToggleContexts', { count: answerContexts.length })}
                      </button>
                    )}
                    {onOpenDetailCard && (
                      <button
                        type="button"
                        onClick={() => onOpenDetailCard(currentCard.id)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono-swiss uppercase border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] transition-colors"
                      >
                        <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        {t('reviewOpenCard')}
                      </button>
                    )}
                  </div>

                  {showAnsAudio && hasAudio && (
                    <div className="flex justify-center pt-1">
                      <AudioPlayer blob={currentCard.audioBlob} src={currentCard.audioUrl} />
                    </div>
                  )}

                  {showAnsImage && hasImage && (
                    <div className="flex flex-col items-center gap-1.5 pt-1">
                      <BlobImage
                        blob={currentCard.imageBlob}
                        src={currentCard.imageUrl}
                        alt={currentCard.meaning}
                        onClick={() => onOpenLightbox((currentCard.imageBlob || currentCard.imageUrl)!)}
                        className="h-44 max-w-xs object-cover border border-[var(--border-strong)] cursor-zoom-in"
                      />
                      {currentCard.imageCredit && (
                        <span className="font-mono-swiss text-[10px] text-[var(--text-muted)]">
                          {currentCard.imageCredit}
                        </span>
                      )}
                    </div>
                  )}

                  {showAnsContexts && answerContexts.length > 0 && (
                    <div className="space-y-2.5 pt-1">
                      {answerContexts.map((ctx) => {
                        const segs = highlightArabicSentence(
                          ctx.sentence,
                          activeWord,
                          activeMorph.forms || ''
                        );
                        return (
                          <div
                            key={ctx.id}
                            className="bg-[var(--bg-elevated)] p-3 border border-[var(--border-subtle)]"
                          >
                            <div className="font-mono-swiss text-[10px] text-[var(--text-secondary)] mb-1">
                              {ctx.source.replace(/\s*\(YZ\)\s*/g, '').trim()}{' '}
                              {ctx.category ? `• ${ctx.category}` : ''}
                            </div>
                            {isPredominantlyArabic(ctx.sentence) ? (
                              <p dir="rtl" className="font-arabic text-lg text-[var(--text-primary)]">
                                {segs.map((s, i) =>
                                  s.match ? (
                                    <mark
                                      key={i}
                                      className="bg-[var(--accent)]/15 border-b border-[var(--accent)] px-0.5"
                                    >
                                      {s.text}
                                    </mark>
                                  ) : (
                                    <span key={i}>{s.text}</span>
                                  )
                                )}
                              </p>
                            ) : (
                              <p className="text-xs text-[var(--text-primary)] leading-relaxed">
                                {ctx.sentence}
                              </p>
                            )}
                            {ctx.note && (
                              <p
                                dir="auto"
                                className={`mt-1.5 text-[var(--text-secondary)] border-t border-[var(--border-subtle)] pt-1.5 ${
                                  isPredominantlyArabic(ctx.note) ? 'font-arabic-ui text-xs' : 'text-[11px]'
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
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 border-t-2 border-[var(--border-strong)]">
              <button
                type="button"
                disabled={ratingBusy}
                onClick={() => handleRate('again')}
                className="py-4 [@media(max-height:520px)]:py-2.5 px-2 min-h-[62px] [@media(max-height:520px)]:min-h-[48px] border-e border-b sm:border-b-0 border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--signal-red)] hover:text-white disabled:opacity-50 transition-colors group text-center"
              >
                <div className="font-mono-swiss text-[11px] text-[var(--signal-red)] group-hover:text-white font-semibold">
                  {intervals.again}
                </div>
                <div className="text-xs font-bold uppercase mt-0.5">{t('reviewRateAgain')}</div>
              </button>
              <button
                type="button"
                disabled={ratingBusy}
                onClick={() => handleRate('hard')}
                className="py-4 [@media(max-height:520px)]:py-2.5 px-2 min-h-[62px] [@media(max-height:520px)]:min-h-[48px] border-b sm:border-b-0 sm:border-e border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-ink)] hover:text-[var(--text-on-ink)] disabled:opacity-50 transition-colors group text-center"
              >
                <div className="font-mono-swiss text-[11px] text-[var(--text-secondary)] group-hover:text-[var(--text-on-ink)] font-semibold">
                  {intervals.hard}
                </div>
                <div className="text-xs font-bold uppercase mt-0.5">{t('reviewRateHard')}</div>
              </button>
              <button
                type="button"
                disabled={ratingBusy}
                onClick={() => handleRate('good')}
                className="py-4 [@media(max-height:520px)]:py-2.5 px-2 min-h-[62px] [@media(max-height:520px)]:min-h-[48px] border-e border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--accent)] hover:text-white disabled:opacity-50 transition-colors group text-center"
              >
                <div className="font-mono-swiss text-[11px] text-[var(--accent-text)] group-hover:text-white font-semibold">
                  {intervals.good}
                </div>
                <div className="text-xs font-bold uppercase mt-0.5">{t('reviewRateGood')}</div>
              </button>
              <button
                type="button"
                disabled={ratingBusy}
                onClick={() => handleRate('easy')}
                className="py-4 [@media(max-height:520px)]:py-2.5 px-2 min-h-[62px] [@media(max-height:520px)]:min-h-[48px] bg-[var(--bg-elevated)] hover:bg-[var(--accent)] hover:text-white disabled:opacity-50 transition-colors group text-center"
              >
                <div className="font-mono-swiss text-[11px] text-[var(--accent-text)] group-hover:text-white font-semibold">
                  {intervals.easy}
                </div>
                <div className="text-xs font-bold uppercase mt-0.5">{t('reviewRateEasy')}</div>
              </button>
            </div>
          </div>
        ) : (
          <div className="p-4 [@media(max-height:520px)]:p-3 bg-[var(--bg-surface)]">
            <button
              type="button"
              onClick={() => setFlipped(true)}
              className="w-full py-3.5 [@media(max-height:520px)]:py-2.5 min-h-[48px] [@media(max-height:520px)]:min-h-[42px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-semibold uppercase tracking-widest transition-colors"
            >
              {t('reviewShowAnswer')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
