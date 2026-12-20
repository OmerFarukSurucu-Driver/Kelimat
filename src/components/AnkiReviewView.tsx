import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRightLeft, Eye } from 'lucide-react';
import { TYPE_TAGS } from '../constants/kelimat';
import type { DueStats, SRSRating, WordEntry } from '../types/kelimat';
import { highlightArabicSentence, maskArabicSentence } from '../utils/arabic';
import { isPredominantlyArabic } from '../utils/normalizeEntry';
import { calculateNextSRS, createInitialSRS, getPreviewIntervals } from '../utils/srs';
import { AudioPlayer, BlobImage } from './MediaWidgets';

interface AnkiReviewViewProps {
  entries: WordEntry[];
  dueStats: DueStats;
  onUpdateEntry: (entry: WordEntry) => Promise<void>;
  onOpenLightbox: (media: Blob | string) => void;
}

export default function AnkiReviewView({
  entries,
  dueStats,
  onUpdateEntry,
  onOpenLightbox,
}: AnkiReviewViewProps) {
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

  const [sessionQueue, setSessionQueue] = useState<WordEntry[] | null>(null);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [showClozeHint, setShowClozeHint] = useState(false);
  const [sessionDoneCount, setSessionDoneCount] = useState(0);

  const startSession = () => {
    const now = Date.now();
    const sevenDaysAgo = now - 7 * 24 * 60 * 60 * 1000;

    let pool: WordEntry[] = [];
    if (scope === 'due') {
      pool = entries.filter((e) => {
        const srs = e.srs || createInitialSRS();
        return srs.status === 'new' || srs.nextReview <= now;
      });
    } else if (scope === 'tag') {
      pool = entries.filter((e) => (e.typeTags || []).includes(scopeTag));
    } else if (scope === 'last7') {
      pool = entries.filter((e) => e.createdAt >= sevenDaysAgo);
    }

    setSessionQueue(pool);
    setCurrentIdx(0);
    setFlipped(false);
    setShowClozeHint(false);
    setSessionDoneCount(0);
  };

  const currentCard = sessionQueue && sessionQueue[currentIdx] ? sessionQueue[currentIdx] : null;

  const handleRate = useCallback(
    async (rating: SRSRating) => {
      if (!currentCard) return;
      const { srs: nextSRS } = calculateNextSRS(currentCard.srs || createInitialSRS(), rating);
      const updated: WordEntry = { ...currentCard, srs: nextSRS };
      await onUpdateEntry(updated);

      setFlipped(false);
      setShowClozeHint(false);

      if (rating === 'again') {
        setSessionQueue((prev) => {
          if (!prev) return prev;
          const rest = prev.slice(currentIdx + 1);
          return [...rest, updated];
        });
        setCurrentIdx(0);
      } else {
        setSessionDoneCount((c) => c + 1);
        setCurrentIdx((i) => i + 1);
      }
    },
    [currentCard, currentIdx, onUpdateEntry]
  );

  useEffect(() => {
    if (!currentCard) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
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
  }, [currentCard, flipped, handleRate]);

  if (sessionQueue === null) {
    return (
      <div className="max-w-2xl mx-auto">
        <div className="pb-6 mb-8 border-b border-[var(--border-strong)]">
          <h1 className="font-display text-2xl sm:text-[28px] font-bold tracking-[-0.025em] leading-tight text-[var(--text-primary)]">
            Aralıklı Tekrar
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            SM-2 hafıza algoritması ile vadesi gelen kelimeleri pekiştirin.
          </p>
        </div>

        <div className="border-t-2 border-t-[var(--border-strong)] border-x border-b border-x-[var(--border-subtle)] border-b-[var(--border-subtle)] bg-[var(--bg-elevated)]">
          <div className="grid grid-cols-3 divide-x divide-[var(--border-subtle)] border-b border-[var(--border-subtle)]">
            <div className="p-5 text-center">
              <div className="text-xs font-medium text-[var(--text-secondary)]">Yeni</div>
              <div className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[var(--accent-text)] mt-1">
                {String(dueStats.newCount).padStart(2, '0')}
              </div>
            </div>
            <div className="p-5 text-center">
              <div className="text-xs font-medium text-[var(--text-secondary)]">Öğreniliyor</div>
              <div className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[var(--signal-red)] mt-1">
                {String(dueStats.learningCount).padStart(2, '0')}
              </div>
            </div>
            <div className="p-5 text-center">
              <div className="text-xs font-medium text-[var(--text-secondary)]">Tekrar</div>
              <div className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[var(--text-primary)] mt-1">
                {String(dueStats.reviewCount).padStart(2, '0')}
              </div>
            </div>
          </div>

          <div className="p-6 space-y-6">
            <div>
              <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[var(--text-secondary)] mb-2">
                ÇALIŞMA KAPSAMI
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {(
                  [
                    { id: 'due', label: 'Bugün Vadesi Gelenler' },
                    { id: 'tag', label: 'Etikete Göre Filtrele' },
                    { id: 'last7', label: 'Son 7 Gün' },
                  ] as const
                ).map((opt) => (
                  <button
                    type="button"
                    key={opt.id}
                    onClick={() => setScope(opt.id)}
                    className={`px-3 py-2.5 text-xs font-medium border text-left transition-colors ${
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
                        {tag} ({count} kart)
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div>
              <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[var(--text-secondary)] mb-2">
                ÇALIŞMA YÖNÜ
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setDirection('ar-tr')}
                  className={`px-3 py-2.5 text-xs font-medium border flex items-center justify-center gap-2 ${
                    direction === 'ar-tr'
                      ? 'bg-[var(--bg-ink)] text-[var(--text-on-ink)] border-[var(--border-strong)]'
                      : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  Arapça <ArrowRightLeft className="w-3.5 h-3.5" aria-hidden="true" /> Türkçe
                </button>
                <button
                  type="button"
                  onClick={() => setDirection('tr-ar')}
                  className={`px-3 py-2.5 text-xs font-medium border flex items-center justify-center gap-2 ${
                    direction === 'tr-ar'
                      ? 'bg-[var(--bg-ink)] text-[var(--text-on-ink)] border-[var(--border-strong)]'
                      : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  Türkçe <ArrowRightLeft className="w-3.5 h-3.5" aria-hidden="true" /> Arapça
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={startSession}
              className="w-full py-3 bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-semibold uppercase tracking-widest transition-colors"
            >
              Tekrar Oturumunu Başlat
            </button>

            <div className="text-center font-mono-swiss text-[11px] text-[var(--text-secondary)]">
              KISAYOLLAR: [BOŞLUK] CEVABI GÖSTER • [1-4] PUANLA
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
          OTURUM TAMAMLANDI
        </div>
        <h3 className="text-xl font-bold mb-2">
          {sessionDoneCount > 0
            ? `${sessionDoneCount} kart başarıyla tekrar edildi.`
            : 'Seçili kapsamda bekleyen kart bulunmuyor.'}
        </h3>
        <p className="text-xs text-[var(--text-secondary)] mb-6">
          SM-2 algoritması bir sonraki tekrar tarihlerinizi güncelledi.
        </p>
        <button
          type="button"
          onClick={() => setSessionQueue(null)}
          className="px-5 py-2.5 bg-[var(--bg-ink)] text-[var(--text-on-ink)] text-xs font-semibold uppercase tracking-wider"
        >
          Tekrar Menüsüne Dön
        </button>
      </div>
    );
  }

  const intervals = getPreviewIntervals(currentCard.srs || createInitialSRS());
  const firstCtx = (currentCard.contexts || [])[0];
  const remaining = sessionQueue.length - currentIdx;

  return (
    <div className="max-w-2xl mx-auto">
      <div className="flex items-center justify-between mb-4 font-mono-swiss text-xs">
        <button
          type="button"
          onClick={() => setSessionQueue(null)}
          className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] uppercase"
        >
          ← Oturumu Bitir
        </button>
        <div className="flex items-center gap-3">
          <span className="text-[var(--text-secondary)]">KALAN: {remaining}</span>
          <span>•</span>
          <span className="text-[var(--accent-text)] font-semibold">
            TAMAMLANAN: {sessionDoneCount}
          </span>
        </div>
      </div>

      <div className="border-t-2 border-t-[var(--accent)] border-x border-b border-x-[var(--border-subtle)] border-b-[var(--border-subtle)] bg-[var(--bg-elevated)]">
        <div className="p-9 sm:p-12 text-center border-b border-[var(--border-subtle)]">
          <div className="flex items-center justify-center gap-1.5 mb-6">
            {(currentCard.typeTags || []).map((t) => (
              <span
                key={t}
                className="text-xs px-2.5 py-0.5 border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-secondary)]"
              >
                {t}
              </span>
            ))}
          </div>

          {direction === 'ar-tr' ? (
            <div className="font-arabic text-5xl sm:text-6xl font-bold text-[var(--text-primary)] mb-4">
              {currentCard.word}
            </div>
          ) : (
            <div className="font-display text-2xl sm:text-3xl font-bold text-[var(--text-primary)] mb-4">
              {currentCard.meaning}
            </div>
          )}

          {direction === 'ar-tr' && (currentCard.audioBlob || currentCard.audioUrl) && (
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
                  Bağlam İpucu Göster
                </button>
              ) : (
                <div className="mt-4 p-4 bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-right">
                  <div className="font-mono-swiss text-[10px] text-[var(--text-secondary)] mb-1 text-left uppercase">
                    İPUCU • {firstCtx.source}
                  </div>
                  <p className="font-arabic text-xl text-[var(--text-primary)]">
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
            <div className="p-6 sm:p-8 bg-[var(--bg-surface)]/50 space-y-5">
              <div className="text-center">
                {direction === 'ar-tr' ? (
                  <div className="text-xl font-bold text-[var(--text-primary)]">
                    {currentCard.meaning}
                  </div>
                ) : (
                  <div className="font-arabic text-4xl font-bold text-[var(--text-primary)]">
                    {currentCard.word}
                  </div>
                )}
                {currentCard.nuance && (
                  <p className="mt-2 text-xs text-[var(--text-secondary)] max-w-lg mx-auto leading-relaxed">
                    {currentCard.nuance}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-[var(--border-subtle)] text-xs">
                <div>
                  {currentCard.morphology?.root && (
                    <div>
                      <span className="font-mono-swiss text-[10px] text-[var(--text-secondary)]">
                        KÖK:{' '}
                      </span>
                      <span className="font-arabic text-base">{currentCard.morphology.root}</span>
                    </div>
                  )}
                  {currentCard.morphology?.forms && (
                    <div>
                      <span className="font-mono-swiss text-[10px] text-[var(--text-secondary)]">
                        ÇEKİM:{' '}
                      </span>
                      <span className="font-arabic text-base">{currentCard.morphology.forms}</span>
                    </div>
                  )}
                </div>
                <div className="sm:text-right space-y-1">
                  {currentCard.synonyms?.length > 0 && (
                    <div>
                      <span className="font-mono-swiss text-[10px] text-[var(--text-secondary)]">
                        ≈ المرادف:{' '}
                      </span>
                      <span className="font-arabic text-base">
                        {currentCard.synonyms.join('، ')}
                      </span>
                    </div>
                  )}
                  {currentCard.antonyms?.length > 0 && (
                    <div>
                      <span className="font-mono-swiss text-[10px] text-[var(--text-secondary)]">
                        ≠ الضد:{' '}
                      </span>
                      <span className="font-arabic text-base text-[var(--text-secondary)]">
                        {currentCard.antonyms.join('، ')}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {(currentCard.imageBlob || currentCard.imageUrl) && (
                <div className="flex justify-center pt-2">
                  <BlobImage
                    blob={currentCard.imageBlob}
                    src={currentCard.imageUrl}
                    alt={currentCard.meaning}
                    onClick={() => onOpenLightbox((currentCard.imageBlob || currentCard.imageUrl)!)}
                    className="h-36 max-w-xs object-cover border border-[var(--border-strong)] cursor-zoom-in"
                  />
                </div>
              )}

              {currentCard.prepositionUsages && currentCard.prepositionUsages.length > 0 && (
                <div className="pt-3 border-t border-[var(--border-subtle)] space-y-1.5">
                  <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[var(--accent-text)] font-semibold">
                    HARF-İ CER ANLAMLARI
                  </div>
                  <div className="divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                    {currentCard.prepositionUsages.map((u, idx) => (
                      <div key={idx} className="px-3 py-1.5 flex items-baseline justify-between gap-3">
                        <span className="text-xs text-[var(--text-primary)]">{u.meaning}</span>
                        <span className="font-arabic text-base font-bold text-[var(--accent-text)] shrink-0">
                          {u.preposition}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {currentCard.contexts && currentCard.contexts.length > 0 && (
                <div className="pt-4 border-t border-[var(--border-subtle)] space-y-3">
                  {currentCard.contexts.slice(0, 2).map((ctx) => {
                    const segs = highlightArabicSentence(
                      ctx.sentence,
                      currentCard.word,
                      currentCard.morphology?.forms || ''
                    );
                    return (
                      <div
                        key={ctx.id}
                        className="bg-[var(--bg-elevated)] p-3 border border-[var(--border-subtle)]"
                      >
                        <div className="font-mono-swiss text-[10px] text-[var(--text-secondary)] mb-1">
                          {ctx.source} {ctx.category ? `• ${ctx.category}` : ''}
                        </div>
                        {isPredominantlyArabic(ctx.sentence) ? (
                          <p className="font-arabic text-lg text-[var(--text-primary)]">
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
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="grid grid-cols-4 divide-x divide-[var(--border-strong)] border-t-2 border-[var(--border-strong)]">
              <button
                type="button"
                onClick={() => handleRate('again')}
                className="py-4 px-2 min-h-[60px] bg-[var(--bg-elevated)] hover:bg-[var(--signal-red)] hover:text-white transition-colors group text-center"
              >
                <div className="font-mono-swiss text-[11px] text-[var(--signal-red)] group-hover:text-white font-semibold">
                  {intervals.again}
                </div>
                <div className="text-xs font-bold uppercase mt-0.5">1 Tekrar</div>
              </button>
              <button
                type="button"
                onClick={() => handleRate('hard')}
                className="py-4 px-2 min-h-[60px] bg-[var(--bg-elevated)] hover:bg-[var(--bg-ink)] hover:text-[var(--text-on-ink)] transition-colors group text-center"
              >
                <div className="font-mono-swiss text-[11px] text-[var(--text-secondary)] group-hover:text-[var(--text-on-ink)] font-semibold">
                  {intervals.hard}
                </div>
                <div className="text-xs font-bold uppercase mt-0.5">2 Zor</div>
              </button>
              <button
                type="button"
                onClick={() => handleRate('good')}
                className="py-4 px-2 min-h-[60px] bg-[var(--bg-elevated)] hover:bg-[var(--accent)] hover:text-white transition-colors group text-center"
              >
                <div className="font-mono-swiss text-[11px] text-[var(--accent-text)] group-hover:text-white font-semibold">
                  {intervals.good}
                </div>
                <div className="text-xs font-bold uppercase mt-0.5">3 İyi</div>
              </button>
              <button
                type="button"
                onClick={() => handleRate('easy')}
                className="py-4 px-2 min-h-[60px] bg-[var(--bg-elevated)] hover:bg-[var(--accent)] hover:text-white transition-colors group text-center"
              >
                <div className="font-mono-swiss text-[11px] text-[var(--accent-text)] group-hover:text-white font-semibold">
                  {intervals.easy}
                </div>
                <div className="text-xs font-bold uppercase mt-0.5">4 Kolay</div>
              </button>
            </div>
          </div>
        ) : (
          <div className="p-4 bg-[var(--bg-surface)]">
            <button
              type="button"
              onClick={() => setFlipped(true)}
              className="w-full py-3.5 min-h-[48px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-semibold uppercase tracking-widest transition-colors"
            >
              Cevabı Göster (Boşluk)
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
