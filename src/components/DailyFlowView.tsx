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
import { formatMeaningsInline, getTodayDateKey, parseMeanings } from '../utils/arabic';
import { isPredominantlyArabic } from '../utils/normalizeEntry';
import { useI18n } from '../i18n/I18nContext';
import { formatDateHeaderLocalized } from '../i18n/translations';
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
  const { t, tTag } = useI18n();
  const allTags = entry.typeTags || [];
  const meaningParts = parseMeanings(entry.meaning);
  const displayMeaning = formatMeaningsInline(entry.meaning);
  const meaningIsArabic = isPredominantlyArabic(displayMeaning);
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
      className="group relative py-4 px-4 sm:px-5 border-s-2 border-s-transparent hover:border-s-[var(--accent)] hover:bg-[var(--bg-app)] cursor-pointer transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-6 focus:outline-none focus:bg-[var(--bg-app)]"
    >
      {/* Meaning, Subtle Tags & Meta */}
      <div className="order-2 sm:order-1 flex-1 min-w-0">
        <div
          dir="auto"
          className={`font-medium text-[var(--text-primary)] leading-snug line-clamp-2 sm:truncate ${
            meaningIsArabic ? 'font-arabic-ui text-[15.5px]' : 'text-[14.5px]'
          }`}
        >
          {displayMeaning}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {meaningParts.length > 1 && (
            <span className="font-mono-swiss text-[10px] px-1.5 py-0.5 bg-[var(--accent-soft)] text-[var(--accent-text)] font-semibold">
              {t('formMeaningsCountBadge', { count: meaningParts.length })}
            </span>
          )}
          {allTags.slice(0, 4).map((tag) => (
            <span
              key={tag}
              className="text-[11px] px-2 py-0.5 border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-secondary)] group-hover:border-[var(--border-strong)] group-hover:text-[var(--text-primary)] transition-colors"
            >
              {tTag(tag)}
            </span>
          ))}

          {root && (
            <span
              dir="rtl"
              className="font-arabic-ui text-[11px] px-2 py-0.5 bg-[var(--bg-surface)] text-[var(--text-secondary)]"
              title={t('rootTitle')}
            >
              {root}
            </span>
          )}

          <div className="inline-flex items-center gap-2 ms-1 text-[var(--text-muted)]">
            {(entry.audioBlob || entry.audioUrl) && (
              <span title={t('hasAudioTitle')} className="inline-flex">
                <Volume2 className="w-3.5 h-3.5 text-[var(--text-primary)]" strokeWidth={1.6} aria-hidden="true" />
              </span>
            )}
            {hasPhoto && (
              <span title={t('hasPhotoTitle')} className="inline-flex">
                <ImageIcon className="w-3.5 h-3.5 text-[var(--accent-text)]" strokeWidth={1.6} aria-hidden="true" />
              </span>
            )}
            {ctxCount > 0 && (
              <span
                className="inline-flex items-center gap-1 font-mono-swiss text-[11px] text-[var(--accent-text)]"
                title={t('contextsCountTitle', { count: ctxCount })}
              >
                <FileText className="w-3 h-3" strokeWidth={1.75} aria-hidden="true" />
                {ctxCount}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Classical Editorial Arabic Word, Optional Swiss Thumbnail & Action Controls */}
      <div className="order-1 sm:order-2 flex items-center justify-between sm:justify-end gap-2.5 sm:gap-3 min-w-0 w-full sm:w-auto sm:shrink-0">
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1 sm:flex-initial">
          {hasPhoto && (
            <BlobImage
              blob={entry.imageBlob}
              src={entry.imageUrl}
              alt={entry.meaning}
              className="w-11 h-11 object-cover border border-[var(--border-subtle)] group-hover:border-[var(--border-strong)] shrink-0 transition-colors"
            />
          )}
          <span
            dir="rtl"
            className="font-arabic text-[22px] sm:text-[26px] font-bold text-[var(--text-primary)] group-hover:text-[var(--accent-text)] leading-[1.6] break-words min-w-0 transition-colors"
          >
            {entry.word}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {onEdit && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onEdit(entry);
              }}
              className="h-8 w-8 flex items-center justify-center opacity-70 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 border border-transparent hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--accent-text)] transition-all"
              title={t('editWordTitle')}
              aria-label={`${t('editWordTitle')}: ${entry.word}`}
            >
              <Edit3 className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          )}
          <ChevronRight
            className="w-4 h-4 text-[var(--text-muted)] group-hover:text-[var(--accent-text)] group-hover:translate-x-0.5 rtl:rotate-180 rtl:group-hover:-translate-x-0.5 transition-all"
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

export const DailyFlowView = React.memo(function DailyFlowView({
  groupedByDate,
  totalCount,
  hasActiveSearch = false,
  onSelectEntry,
  onEditEntry,
  onCreateNew,
}: DailyFlowViewProps) {
  const { t, lang } = useI18n();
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
            <div dir="rtl" className="font-arabic text-4xl font-bold text-[var(--text-primary)]">
              أَهْلًا بِكَ فِي كَلِمَات
            </div>
            <p className="mt-3 font-display text-lg font-semibold text-[var(--text-primary)]">
              {t('emptyNotebookTitle')}
            </p>
            <p className="mt-1.5 text-sm text-[var(--text-secondary)] max-w-md mx-auto">
              {t('emptyNotebookDesc')}
            </p>
            {onCreateNew && (
              <button
                type="button"
                onClick={onCreateNew}
                className="mt-6 h-10 px-5 bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-sm font-semibold transition-colors"
              >
                {t('addFirstWord')}
              </button>
            )}
          </>
        ) : (
          <>
            <p className="font-display text-base font-semibold text-[var(--text-primary)]">
              {t('noMatchesTitle')}
            </p>
            <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
              {t('noMatchesDesc')}
            </p>
          </>
        )}
      </div>
    );
  }

  return (
    <div>
      {/* Editorial Workspace Header + View Mode Switch */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 sm:gap-4 pb-4 mb-5 sm:pb-6 sm:mb-8 border-b border-[var(--border-strong)]">
        <div>
          <h1 className="font-display text-2xl sm:text-[28px] font-bold tracking-[-0.025em] leading-tight text-[var(--text-primary)]">
            {viewMode === 'calendar' ? t('calendarTitle') : t('dailyArchiveTitle')}
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)] font-mono-swiss">
            {t('daysCount', { days: groupedByDate.length, count: totalCount })}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 self-start sm:self-auto">
          {viewMode === 'list' && !hasActiveSearch && expandableDays.length > 0 && (
            <button
              type="button"
              onClick={handleToggleAllDays}
              className="h-9 px-3 text-xs font-medium border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
            >
              {allOpen ? t('collapseAll') : t('expandAll')}
            </button>
          )}

          <div
            role="tablist"
            aria-label={t('viewModeAria')}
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
              {t('viewList')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'calendar'}
              onClick={() => handleChangeViewMode('calendar')}
              className={`h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-medium border-s border-[var(--border-strong)] transition-colors ${
                viewMode === 'calendar'
                  ? 'bg-[var(--accent)] text-white font-semibold'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)]'
              }`}
            >
              <CalendarDays className="w-3.5 h-3.5" strokeWidth={2} aria-hidden="true" />
              {t('viewCalendar')}
            </button>
          </div>
        </div>
      </div>

      {viewMode === 'calendar' ? (
        <CalendarOverview groupedByDate={groupedByDate} renderRow={renderWordRow} />
      ) : (
        <div className="space-y-12">
          {groupedByDate.map(([dateKey, dayEntries]) => {
            const { dayNum, monthName, dayName } = formatDateHeaderLocalized(dateKey, lang);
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
                {/* Date Column */}
                <div className="md:col-span-3">
                  <div className="md:sticky md:top-24 pt-1 border-t-2 border-[var(--border-strong)]">
                    <div className="mt-3 flex items-start gap-3">
                      <span className="font-display text-4xl sm:text-5xl font-bold tracking-[-0.04em] leading-none text-[var(--text-primary)]">
                        {dayNum}
                      </span>
                      <div className="pt-0.5">
                        <div className="font-display text-sm font-semibold text-[var(--text-primary)] leading-tight">
                          {monthName}
                        </div>
                        <div className="text-xs text-[var(--text-secondary)] mt-0.5">
                          {dayName}
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 flex items-center gap-2">
                      <span className="font-mono-swiss text-[11px] text-[var(--text-muted)]">
                        {t('recordCount', { count: dayEntries.length })}
                      </span>
                      {isToday && (
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--signal-red)]">
                          <span className="w-1.5 h-1.5 bg-[var(--signal-red)]" aria-hidden="true" />
                          {t('today')}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Crisp Gallery Paper Plate — Max 3 Words + Down-Arrow Expand */}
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
                            ? t('collapseToFirst', { limit: PREVIEW_ROW_LIMIT })
                            : t('showMoreCount', { count: hiddenCount })}
                        </span>
                        <span className="inline-flex items-center gap-1.5 font-mono-swiss text-[11px] text-[var(--accent-text)] font-medium">
                          <span>
                            {isExpanded
                              ? t('collapse')
                              : t('allCount', { count: dayEntries.length })}
                          </span>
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
