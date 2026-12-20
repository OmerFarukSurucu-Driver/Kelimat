import React, { useCallback, useMemo, useState } from 'react';
import {
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Edit3,
  FileText,
  Image as ImageIcon,
  List,
  Volume2,
} from 'lucide-react';
import type { WordEntry } from '../types/kelimat';
import { formatDateHeader, getTodayDateKey } from '../utils/arabic';
import { CalendarOverview } from './CalendarOverview';
import { BlobImage } from './MediaWidgets';

interface WordListRowProps {
  entry: WordEntry;
  onSelect: (id: string) => void;
  onEdit?: (entry: WordEntry) => void;
}

export const WordListRow = React.memo(function WordListRow({
  entry,
  onSelect,
  onEdit,
}: WordListRowProps) {
  const allTags = entry.typeTags || [];
  const ctxCount = (entry.contexts || []).length;
  const root = entry.morphology?.root?.trim();
  const hasPhoto = Boolean(entry.imageBlob || entry.imageUrl);

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelect(entry.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(entry.id);
        }
      }}
      className="group relative py-4 px-4 sm:px-5 border-l-2 border-l-transparent hover:border-l-[var(--accent)] hover:bg-[var(--bg-app)] cursor-pointer transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-6 focus:outline-none focus:bg-[var(--bg-app)]"
    >
      {/* Left: Turkish Meaning, Subtle Tags & Meta */}
      <div className="order-2 sm:order-1 flex-1 min-w-0">
        <div className="text-[14.5px] font-medium text-[var(--text-primary)] leading-snug truncate">
          {entry.meaning}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {allTags.slice(0, 4).map((tag) => (
            <span
              key={tag}
              className="text-[11px] px-2 py-0.5 border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-secondary)] group-hover:border-[var(--border-strong)] group-hover:text-[var(--text-primary)] transition-colors"
            >
              {tag}
            </span>
          ))}

          {root && (
            <span
              dir="rtl"
              className="font-arabic-ui text-[11px] px-2 py-0.5 bg-[var(--bg-surface)] text-[var(--text-secondary)]"
              title="Arapça kök"
            >
              {root}
            </span>
          )}

          <div className="inline-flex items-center gap-2 ml-1 text-[var(--text-muted)]">
            {(entry.audioBlob || entry.audioUrl) && (
              <span title="Ses kaydı var" className="inline-flex">
                <Volume2 className="w-3.5 h-3.5 text-[var(--text-primary)]" strokeWidth={1.6} aria-hidden="true" />
              </span>
            )}
            {hasPhoto && (
              <span title="Fotoğraf var" className="inline-flex">
                <ImageIcon className="w-3.5 h-3.5 text-[var(--accent-text)]" strokeWidth={1.6} aria-hidden="true" />
              </span>
            )}
            {ctxCount > 0 && (
              <span
                className="inline-flex items-center gap-1 font-mono-swiss text-[11px] text-[var(--accent-text)]"
                title={`${ctxCount} bağlam örneği`}
              >
                <FileText className="w-3 h-3" strokeWidth={1.75} aria-hidden="true" />
                {ctxCount}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Right: Classical Editorial Arabic Word, Optional Swiss Thumbnail & Action Controls */}
      <div className="order-1 sm:order-2 flex items-center justify-between sm:justify-end gap-3 shrink-0">
        <div className="flex items-center gap-3">
          {hasPhoto && (
            <BlobImage
              blob={entry.imageBlob}
              src={entry.imageUrl}
              alt={entry.meaning}
              className="w-11 h-11 object-cover border border-[var(--border-subtle)] group-hover:border-[var(--border-strong)] shrink-0 transition-colors"
            />
          )}
          <span className="font-arabic text-2xl sm:text-[26px] font-bold text-[var(--text-primary)] group-hover:text-[var(--accent-text)] transition-colors">
            {entry.word}
          </span>
        </div>
        <div className="flex items-center gap-1">
          {onEdit && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onEdit(entry);
              }}
              className="h-8 w-8 flex items-center justify-center opacity-70 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 border border-transparent hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--accent-text)] transition-all"
              title="Kelimeyi düzenle"
              aria-label={`${entry.word} kaydını düzenle`}
            >
              <Edit3 className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          )}
          <ChevronRight
            className="w-4 h-4 text-[var(--text-muted)] group-hover:text-[var(--accent-text)] group-hover:translate-x-0.5 transition-all"
            strokeWidth={1.75}
            aria-hidden="true"
          />
        </div>
      </div>
    </div>
  );
});

interface DailyFlowViewProps {
  groupedByDate: Array<[string, WordEntry[]]>;
  totalCount: number;
  hasActiveSearch?: boolean;
  onSelectEntry: (id: string) => void;
  onEditEntry?: (entry: WordEntry) => void;
  onCreateNew?: () => void;
}

const PREVIEW_ROW_LIMIT = 3;
const VIEW_MODE_STORAGE = 'kelimat_daily_view_mode';

function formatTitleCaseMonth(monthUpper: string): string {
  if (!monthUpper) return '';
  return (
    monthUpper.charAt(0).toLocaleUpperCase('tr-TR') +
    monthUpper.slice(1).toLocaleLowerCase('tr-TR')
  );
}

export const DailyFlowView = React.memo(function DailyFlowView({
  groupedByDate,
  totalCount,
  hasActiveSearch = false,
  onSelectEntry,
  onEditEntry,
  onCreateNew,
}: DailyFlowViewProps) {
  const [viewMode, setViewMode] = useState<'list' | 'calendar'>(() => {
    try {
      return localStorage.getItem(VIEW_MODE_STORAGE) === 'calendar' ? 'calendar' : 'list';
    } catch {
      return 'list';
    }
  });
  const [openDays, setOpenDays] = useState<Record<string, boolean>>({});

  const todayKey = useMemo(() => getTodayDateKey(), []);

  const handleChangeViewMode = (nextMode: 'list' | 'calendar') => {
    setViewMode(nextMode);
    try {
      localStorage.setItem(VIEW_MODE_STORAGE, nextMode);
    } catch {
      // ignore storage errors
    }
  };

  const toggleDay = useCallback((dateKey: string) => {
    setOpenDays((prev) => ({ ...prev, [dateKey]: !prev[dateKey] }));
  }, []);

  const expandableDays = useMemo(
    () => groupedByDate.filter(([, list]) => list.length > PREVIEW_ROW_LIMIT),
    [groupedByDate]
  );

  const allOpen = useMemo(
    () => expandableDays.length > 0 && expandableDays.every(([k]) => Boolean(openDays[k])),
    [expandableDays, openDays]
  );

  const handleToggleAllDays = () => {
    if (allOpen) {
      setOpenDays({});
    } else {
      const next: Record<string, boolean> = {};
      for (const [k] of expandableDays) next[k] = true;
      setOpenDays(next);
    }
  };

  const renderWordRow = useCallback(
    (entry: WordEntry) => (
      <WordListRow
        key={entry.id}
        entry={entry}
        onSelect={onSelectEntry}
        onEdit={onEditEntry}
      />
    ),
    [onSelectEntry, onEditEntry]
  );

  if (groupedByDate.length === 0) {
    return (
      <div className="border-t-2 border-t-[var(--accent)] border-x border-b border-x-[var(--border-subtle)] border-b-[var(--border-subtle)] p-12 sm:p-16 text-center bg-[var(--bg-elevated)]">
        {totalCount === 0 && !hasActiveSearch ? (
          <>
            <div className="font-arabic text-4xl font-bold text-[var(--text-primary)]">
              أَهْلًا بِكَ فِي كَلِمَات
            </div>
            <p className="mt-3 font-display text-lg font-semibold text-[var(--text-primary)]">
              Kişisel kelime defterin hazır
            </p>
            <p className="mt-1.5 text-sm text-[var(--text-secondary)] max-w-md mx-auto">
              İlk Arapça kelimeni, deyimini veya meselini ekleyerek başla; tüm kayıtların hesabında bulutta saklanır.
            </p>
            {onCreateNew && (
              <button
                type="button"
                onClick={onCreateNew}
                className="mt-6 h-10 px-5 bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-sm font-semibold transition-colors"
              >
                + İlk Kelimeni Ekle
              </button>
            )}
          </>
        ) : (
          <>
            <p className="font-display text-base font-semibold text-[var(--text-primary)]">
              Eşleşen kayıt bulunamadı
            </p>
            <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
              Arama terimini değiştirin veya yeni bir kelime kaydı ekleyin.
            </p>
          </>
        )}
      </div>
    );
  }

  return (
    <div>
      {/* Editorial Workspace Header + View Mode Switch */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 mb-8 border-b border-[var(--border-strong)]">
        <div>
          <h1 className="font-display text-2xl sm:text-[28px] font-bold tracking-[-0.025em] leading-tight text-[var(--text-primary)]">
            {viewMode === 'calendar' ? 'Takvim Kuşbakışı' : 'Günlük Arşiv'}
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)] font-mono-swiss">
            {groupedByDate.length} gün / {totalCount} kelime
          </p>
        </div>

        <div className="flex items-center gap-2.5 self-start sm:self-auto">
          {viewMode === 'list' && !hasActiveSearch && expandableDays.length > 0 && (
            <button
              type="button"
              onClick={handleToggleAllDays}
              className="h-9 px-3 text-xs font-medium border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
            >
              {allOpen ? 'Tümünü daralt' : 'Tümünü genişlet'}
            </button>
          )}

          <div
            role="tablist"
            aria-label="Günlük görünüm modu"
            className="inline-flex border border-[var(--border-strong)] bg-[var(--bg-elevated)]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'list'}
              onClick={() => handleChangeViewMode('list')}
              className={`h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-medium transition-colors ${
                viewMode === 'list'
                  ? 'bg-[var(--accent)] text-white font-semibold'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)]'
              }`}
            >
              <List className="w-3.5 h-3.5" strokeWidth={2} aria-hidden="true" />
              Liste
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'calendar'}
              onClick={() => handleChangeViewMode('calendar')}
              className={`h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-medium border-l border-[var(--border-strong)] transition-colors ${
                viewMode === 'calendar'
                  ? 'bg-[var(--accent)] text-white font-semibold'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)]'
              }`}
            >
              <CalendarDays className="w-3.5 h-3.5" strokeWidth={2} aria-hidden="true" />
              Takvim
            </button>
          </div>
        </div>
      </div>

      {viewMode === 'calendar' ? (
        <CalendarOverview groupedByDate={groupedByDate} renderRow={renderWordRow} />
      ) : (
        <div className="space-y-12">
          {groupedByDate.map(([dateKey, dayEntries]) => {
            const { dayNum, monthName, dayName } = formatDateHeader(dateKey);
            const isToday = dateKey === todayKey;
            const hasMore = dayEntries.length > PREVIEW_ROW_LIMIT;
            const isExpanded = hasActiveSearch || !hasMore || Boolean(openDays[dateKey]);
            const visibleDayEntries = isExpanded
              ? dayEntries
              : dayEntries.slice(0, PREVIEW_ROW_LIMIT);
            const hiddenCount = dayEntries.length - visibleDayEntries.length;

            return (
              <section
                key={dateKey}
                className="grid grid-cols-1 md:grid-cols-12 gap-4 md:gap-8"
              >
                {/* Left Column: Sculptural Swiss Editorial Date Column */}
                <div className="md:col-span-3">
                  <div className="md:sticky md:top-24 pt-1 border-t-2 border-[var(--border-strong)]">
                    <div className="mt-3 flex items-start gap-3">
                      <span className="font-display text-4xl sm:text-5xl font-bold tracking-[-0.04em] leading-none text-[var(--text-primary)]">
                        {dayNum}
                      </span>
                      <div className="pt-0.5">
                        <div className="font-display text-sm font-semibold text-[var(--text-primary)] leading-tight">
                          {formatTitleCaseMonth(monthName)}
                        </div>
                        <div className="text-xs text-[var(--text-secondary)] mt-0.5">
                          {dayName}
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 flex items-center gap-2">
                      <span className="font-mono-swiss text-[11px] text-[var(--text-muted)]">
                        {dayEntries.length} kayıt
                      </span>
                      {isToday && (
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--signal-red)]">
                          <span className="w-1.5 h-1.5 bg-[var(--signal-red)]" aria-hidden="true" />
                          Bugün
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Right Column: Crisp Gallery Paper Plate — Max 3 Words + Down-Arrow Expand */}
                <div className="md:col-span-9">
                  <div className="bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                    <div className="divide-y divide-[var(--border-subtle)]">
                      {visibleDayEntries.map((entry) => renderWordRow(entry))}
                    </div>

                    {hasMore && !hasActiveSearch && (
                      <button
                        type="button"
                        onClick={() => toggleDay(dateKey)}
                        aria-expanded={isExpanded}
                        className="w-full py-2.5 px-4 sm:px-5 border-t border-[var(--border-subtle)] bg-[var(--bg-app)] hover:bg-[var(--bg-surface)] flex items-center justify-between text-xs transition-colors group"
                      >
                        <span className="font-medium text-[var(--text-secondary)] group-hover:text-[var(--text-primary)]">
                          {isExpanded
                            ? `İlk ${PREVIEW_ROW_LIMIT} kayda daralt`
                            : `${hiddenCount} kayıt daha göster`}
                        </span>
                        <span className="inline-flex items-center gap-1.5 font-mono-swiss text-[11px] text-[var(--accent-text)] font-medium">
                          <span>{isExpanded ? 'Daralt' : `Tümü (${dayEntries.length})`}</span>
                          <ChevronDown
                            className={`w-4 h-4 transition-transform duration-150 ${
                              isExpanded ? 'rotate-180' : ''
                            }`}
                            strokeWidth={2}
                            aria-hidden="true"
                          />
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
});
