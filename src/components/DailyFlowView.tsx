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
      className="group py-3.5 px-2 -mx-2 hover:bg-[var(--bg-surface)] cursor-pointer transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-6 focus:outline-none focus:bg-[var(--bg-surface)]"
    >
      {/* Left: Meaning & Tags */}
      <div className="order-2 sm:order-1 flex-1 min-w-0">
        <div className="text-sm font-medium text-[var(--text-primary)] truncate">
          {entry.meaning}
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {allTags.slice(0, 4).map((tag) => (
            <span
              key={tag}
              className="text-[10px] font-mono-swiss uppercase px-1.5 py-0.5 border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] group-hover:border-[var(--border-strong)] group-hover:text-[var(--text-primary)] transition-colors"
            >
              {tag}
            </span>
          ))}

          <div className="inline-flex items-center gap-2 ml-1 text-[var(--text-secondary)]">
            {entry.audioBlob && (
              <span title="Ses kaydı var" className="inline-flex">
                <Volume2 className="w-3.5 h-3.5 text-[var(--text-primary)]" strokeWidth={1.5} aria-hidden="true" />
              </span>
            )}
            {entry.imageBlob && (
              <span title="Fotoğraf var" className="inline-flex">
                <ImageIcon className="w-3.5 h-3.5 text-[var(--text-primary)]" strokeWidth={1.5} aria-hidden="true" />
              </span>
            )}
            {ctxCount > 0 && (
              <span
                className="inline-flex items-center gap-0.5 font-mono-swiss text-[10px]"
                title={`${ctxCount} basın bağlamı`}
              >
                <FileText className="w-3 h-3" strokeWidth={1.5} aria-hidden="true" />
                {ctxCount}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Right: Vocalized Arabic Word & Quick Edit */}
      <div className="order-1 sm:order-2 flex items-center justify-between sm:justify-end gap-2.5 shrink-0">
        <span className="font-arabic text-xl sm:text-2xl font-semibold text-[var(--text-primary)]">
          {entry.word}
        </span>
        {onEdit && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onEdit(entry);
            }}
            className="h-8 w-8 flex items-center justify-center border border-transparent hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--accent-text)] transition-colors"
            title="Kelimeyi düzenle"
            aria-label={`${entry.word} kaydını düzenle`}
          >
            <Edit3 className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
          </button>
        )}
        <ChevronRight
          className="w-4 h-4 text-[var(--text-secondary)] group-hover:text-[var(--accent-text)] group-hover:translate-x-0.5 transition-all"
          strokeWidth={1.75}
          aria-hidden="true"
        />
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
}

const PREVIEW_ROW_LIMIT = 3;
const VIEW_MODE_STORAGE = 'kelimat_daily_view_mode';

export const DailyFlowView = React.memo(function DailyFlowView({
  groupedByDate,
  totalCount,
  hasActiveSearch = false,
  onSelectEntry,
  onEditEntry,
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
      <div className="border border-[var(--border-subtle)] p-12 text-center bg-[var(--bg-surface)]">
        <p className="font-mono-swiss text-xs uppercase tracking-widest text-[var(--text-secondary)]">
          EŞLEŞEN KAYIT BULUNAMADI
        </p>
      </div>
    );
  }

  return (
    <div>
      {/* Top Swiss Bar: Summary + List/Calendar Mode Switch */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 mb-6 border-b border-[var(--border-subtle)] text-xs">
        <div className="flex items-center gap-3 flex-wrap">
          <span className="font-mono-swiss uppercase tracking-widest text-[var(--text-secondary)]">
            GÜNLÜK ARŞİV AKIŞI
          </span>
          <span className="font-mono-swiss text-[var(--text-primary)] font-semibold">
            {groupedByDate.length} GÜN • {String(totalCount).padStart(2, '0')} KAYIT
          </span>
        </div>

        <div className="flex items-center gap-2">
          {viewMode === 'list' && !hasActiveSearch && expandableDays.length > 0 && (
            <button
              type="button"
              onClick={handleToggleAllDays}
              className="h-8 px-2.5 font-mono-swiss text-[11px] uppercase tracking-wider border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
            >
              {allOpen ? 'Tümünü Daralt' : 'Tümünü Genişlet'}
            </button>
          )}

          {/* Segmented Switch: Gün Listesi vs Takvim Kuşbakışı */}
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
              className={`h-8 px-3 inline-flex items-center gap-1.5 font-mono-swiss text-[11px] font-semibold uppercase tracking-wider transition-colors ${
                viewMode === 'list'
                  ? 'bg-[var(--accent)] text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)]'
              }`}
            >
              <List className="w-3.5 h-3.5" strokeWidth={2} aria-hidden="true" />
              Gün Listesi
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'calendar'}
              onClick={() => handleChangeViewMode('calendar')}
              className={`h-8 px-3 inline-flex items-center gap-1.5 font-mono-swiss text-[11px] font-semibold uppercase tracking-wider border-l border-[var(--border-strong)] transition-colors ${
                viewMode === 'calendar'
                  ? 'bg-[var(--accent)] text-white'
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
        <CalendarOverview
          groupedByDate={groupedByDate}
          renderRow={renderWordRow}
        />
      ) : (
        <div className="space-y-10">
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
                className="grid grid-cols-1 md:grid-cols-12 gap-4 md:gap-8 border-t border-[var(--border-strong)] pt-4"
              >
                {/* Left Column: Exact Original Swiss Sticky Date */}
                <div className="md:col-span-3">
                  <div className="md:sticky md:top-20">
                    <div className="flex items-baseline gap-2">
                      <span className="font-mono-swiss text-3xl sm:text-4xl font-semibold tracking-tight leading-none">
                        {dayNum}
                      </span>
                      <span className="text-sm font-bold tracking-wider">{monthName}</span>
                    </div>
                    <div className="mt-1.5 font-mono-swiss text-xs text-[var(--text-secondary)] flex items-center gap-2 flex-wrap">
                      <span>{dayName}</span>
                      <span>•</span>
                      <span>{dayEntries.length} kayıt</span>
                      {isToday && (
                        <span className="px-1.5 py-0.5 text-[10px] font-bold uppercase bg-[var(--signal-red)] text-white leading-none">
                          BUGÜN
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Right Column: Max 3 Word Rows + Clean Down-Arrow Expand Trigger */}
                <div className="md:col-span-9">
                  <div className="divide-y divide-[var(--border-subtle)] border-b border-[var(--border-subtle)]">
                    {visibleDayEntries.map((entry) => renderWordRow(entry))}
                  </div>

                  {hasMore && !hasActiveSearch && (
                    <button
                      type="button"
                      onClick={() => toggleDay(dateKey)}
                      aria-expanded={isExpanded}
                      className="mt-2.5 w-full py-2 px-3 flex items-center justify-between border border-[var(--border-subtle)] hover:border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-xs font-mono-swiss transition-colors group"
                    >
                      <span className="uppercase tracking-wider text-[var(--text-secondary)] group-hover:text-[var(--text-primary)]">
                        {isExpanded
                          ? `İlk ${PREVIEW_ROW_LIMIT} kayda daralt`
                          : `+${hiddenCount} kayıt daha göster (Toplam ${dayEntries.length})`}
                      </span>
                      <ChevronDown
                        className={`w-4 h-4 text-[var(--accent-text)] transition-transform duration-150 ${
                          isExpanded ? 'rotate-180' : ''
                        }`}
                        strokeWidth={2}
                        aria-hidden="true"
                      />
                    </button>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
});
