import React, { useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { WordEntry } from '../types/kelimat';
import { getTodayDateKey } from '../utils/arabic';
import { useI18n } from '../i18n/I18nContext';
import {
  formatDateHeaderLocalized,
  MONTHS_BY_LANG,
  SHORT_WEEKDAYS_MON_FIRST,
} from '../i18n/translations';

interface CalendarOverviewProps {
  groupedByDate: Array<[string, WordEntry[]]>;
  renderRow: (entry: WordEntry) => React.ReactNode;
}

interface MonthSpec {
  year: number;
  monthIndex: number; // 0..11
  key: string; // YYYY-MM
}

function toDateKey(year: number, monthIndex: number, day: number): string {
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function getMonthGridCells(year: number, monthIndex: number): Array<number | null> {
  const firstDayJs = new Date(year, monthIndex, 1).getDay(); // 0=Sun..6=Sat
  const leadingBlanks = (firstDayJs + 6) % 7; // Monday = 0 .. Sunday = 6
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const cells: Array<number | null> = [];
  for (let i = 0; i < leadingBlanks; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

function shiftMonth(spec: MonthSpec, delta: number): MonthSpec {
  const dt = new Date(spec.year, spec.monthIndex + delta, 1);
  return {
    year: dt.getFullYear(),
    monthIndex: dt.getMonth(),
    key: `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`,
  };
}

export const CalendarOverview = React.memo(function CalendarOverview({
  groupedByDate,
  renderRow,
}: CalendarOverviewProps) {
  const { t, lang } = useI18n();
  const weekdayHeaders = SHORT_WEEKDAYS_MON_FIRST[lang];
  const monthNames = MONTHS_BY_LANG[lang];
  const todayKey = useMemo(() => getTodayDateKey(), []);
  const detailPanelRef = useRef<HTMLDivElement | null>(null);

  const entriesByDate = useMemo(() => {
    const map = new Map<string, WordEntry[]>();
    for (const [dateKey, list] of groupedByDate) {
      map.set(dateKey, list);
    }
    return map;
  }, [groupedByDate]);

  const populatedDatesAsc = useMemo(
    () => groupedByDate.map(([k]) => k).sort((a, b) => a.localeCompare(b)),
    [groupedByDate]
  );

  const maxDayCount = useMemo(() => {
    let max = 1;
    for (const [, list] of groupedByDate) {
      if (list.length > max) max = list.length;
    }
    return max;
  }, [groupedByDate]);

  const initialEndMonth = useMemo<MonthSpec>(() => {
    const latestKey = populatedDatesAsc[populatedDatesAsc.length - 1] || todayKey;
    const [y, m] = latestKey.split('-').map(Number);
    const year = y || new Date().getFullYear();
    const monthIndex = (m || 1) - 1;
    return {
      year,
      monthIndex,
      key: `${year}-${String(monthIndex + 1).padStart(2, '0')}`,
    };
  }, [populatedDatesAsc, todayKey]);

  const [endMonth, setEndMonth] = useState<MonthSpec>(initialEndMonth);
  const [selectedDateKey, setSelectedDateKey] = useState<string | null>(null);

  const visibleMonths = useMemo<MonthSpec[]>(
    () => [shiftMonth(endMonth, -1), endMonth],
    [endMonth]
  );

  const selectedEntries = useMemo(
    () => (selectedDateKey ? entriesByDate.get(selectedDateKey) || [] : []),
    [selectedDateKey, entriesByDate]
  );

  const selectedPopulatedIndex = useMemo(
    () => (selectedDateKey ? populatedDatesAsc.indexOf(selectedDateKey) : -1),
    [selectedDateKey, populatedDatesAsc]
  );

  const handleSelectDay = (dateKey: string) => {
    setSelectedDateKey((prev) => (prev === dateKey ? null : dateKey));
    requestAnimationFrame(() => {
      detailPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  };

  const handleJumpToday = () => {
    const [y, m] = todayKey.split('-').map(Number);
    setEndMonth({
      year: y,
      monthIndex: m - 1,
      key: `${y}-${String(m).padStart(2, '0')}`,
    });
    setSelectedDateKey(todayKey);
  };

  const legendSteps = [0, 0.25, 0.5, 0.75, 1];

  return (
    <div className="space-y-8">
      {/* Control Strip & Density Scale */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <div className="inline-flex border border-[var(--border-subtle)] bg-[var(--bg-elevated)] divide-x divide-[var(--border-subtle)] rtl:divide-x-reverse">
            <button
              type="button"
              onClick={() => setEndMonth((m) => shiftMonth(m, -1))}
              className="h-9 w-9 flex items-center justify-center hover:bg-[var(--bg-surface)] text-[var(--text-primary)] transition-colors"
              title={t('calPrevMonth')}
              aria-label={t('calPrevMonth')}
            >
              <ChevronLeft className="w-4 h-4 rtl:rotate-180" strokeWidth={2} />
            </button>
            <button
              type="button"
              onClick={() => setEndMonth((m) => shiftMonth(m, 1))}
              className="h-9 w-9 flex items-center justify-center hover:bg-[var(--bg-surface)] text-[var(--text-primary)] transition-colors"
              title={t('calNextMonth')}
              aria-label={t('calNextMonth')}
            >
              <ChevronRight className="w-4 h-4 rtl:rotate-180" strokeWidth={2} />
            </button>
          </div>

          <button
            type="button"
            onClick={handleJumpToday}
            className="h-9 px-3.5 text-xs font-medium border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] text-[var(--text-primary)] transition-colors"
          >
            {t('calJumpToday')}
          </button>
        </div>

        {/* Electric Blue Opacity Legend */}
        <div className="flex items-center gap-2.5 text-xs text-[var(--text-secondary)]">
          <span>{t('calDensity')}</span>
          <span className="font-mono-swiss text-[11px]">0</span>
          <div className="flex items-center gap-1" aria-label={t('calDensityAria')}>
            {legendSteps.map((step, idx) => {
              const alpha = step === 0 ? 0 : Number((0.14 + 0.86 * step).toFixed(2));
              return (
                <span
                  key={idx}
                  className="w-4 h-4 border border-[var(--border-subtle)]"
                  style={
                    step === 0
                      ? { backgroundColor: 'var(--bg-app)' }
                      : { backgroundColor: `rgba(var(--accent-rgb), ${alpha})` }
                  }
                  title={
                    step === 0
                      ? t('recordCount', { count: 0 })
                      : `~${t('recordCount', { count: Math.max(1, Math.round(step * maxDayCount)) })}`
                  }
                />
              );
            })}
          </div>
          <span className="font-mono-swiss text-[11px]">{maxDayCount}</span>
        </div>
      </div>

      {/* Two-Month Gallery Calendar Plates */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {visibleMonths.map((mSpec) => {
          const cells = getMonthGridCells(mSpec.year, mSpec.monthIndex);
          const monthPrefix = `${mSpec.year}-${String(mSpec.monthIndex + 1).padStart(2, '0')}-`;
          let monthTotal = 0;
          let monthActiveDays = 0;
          for (const [k, list] of groupedByDate) {
            if (k.startsWith(monthPrefix)) {
              monthTotal += list.length;
              monthActiveDays++;
            }
          }

          return (
            <section
              key={mSpec.key}
              className="border-t-2 border-t-[var(--border-strong)] border-x border-b border-x-[var(--border-subtle)] border-b-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 sm:p-6"
            >
              <div className="flex items-baseline justify-between mb-5">
                <h2 className="font-display text-lg font-bold tracking-[-0.02em] text-[var(--text-primary)]">
                  {monthNames[mSpec.monthIndex]} {mSpec.year}
                </h2>
                <span className="font-mono-swiss text-xs text-[var(--text-muted)]">
                  {t('calMonthSummary', { days: monthActiveDays, count: monthTotal })}
                </span>
              </div>

              {/* Weekday Header */}
              <div className="grid grid-cols-7 gap-1.5 mb-2">
                {weekdayHeaders.map((wd) => (
                  <div
                    key={wd}
                    className="py-1 text-center text-[11px] font-medium text-[var(--text-muted)]"
                  >
                    {wd}
                  </div>
                ))}
              </div>

              {/* Calendar Cells */}
              <div className="grid grid-cols-7 gap-1.5">
                {cells.map((dayNum, idx) => {
                  if (dayNum === null) {
                    return <div key={`blank-${idx}`} className="aspect-square" />;
                  }

                  const dateKey = toDateKey(mSpec.year, mSpec.monthIndex, dayNum);
                  const dayList = entriesByDate.get(dateKey) || [];
                  const count = dayList.length;
                  const isToday = dateKey === todayKey;
                  const isSelected = dateKey === selectedDateKey;

                  const ratio = count > 0 ? count / maxDayCount : 0;
                  const alpha = count > 0 ? Number((0.14 + 0.86 * ratio).toFixed(2)) : 0;
                  const useWhiteText = count > 0 && alpha >= 0.48;

                  return (
                    <button
                      key={dateKey}
                      type="button"
                      onClick={() => handleSelectDay(dateKey)}
                      aria-pressed={isSelected}
                      title={t('calTooltipDay', {
                        day: dayNum,
                        month: monthNames[mSpec.monthIndex],
                        year: mSpec.year,
                        count,
                      })}
                      style={
                        count > 0
                          ? {
                              backgroundColor: `rgba(var(--accent-rgb), ${alpha})`,
                              color: useWhiteText ? '#ffffff' : 'var(--text-primary)',
                            }
                          : undefined
                      }
                      className={`relative aspect-square p-2 flex flex-col justify-between text-start border transition-colors focus:outline-none ${
                        count === 0
                          ? 'bg-[var(--bg-app)] text-[var(--text-muted)] border-[var(--border-subtle)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                          : 'border-transparent hover:border-[var(--border-strong)]'
                      } ${
                        isSelected
                          ? 'ring-2 ring-[var(--border-strong)] ring-offset-2 ring-offset-[var(--bg-elevated)] z-10'
                          : ''
                      }`}
                    >
                      <div className="flex items-start justify-between w-full leading-none">
                        <span className="font-mono-swiss text-xs font-medium">{dayNum}</span>
                        {isToday && (
                          <span
                            className="w-1.5 h-1.5 bg-[var(--signal-red)] shrink-0"
                            title={t('today')}
                          />
                        )}
                      </div>

                      {count > 0 && (
                        <div className="w-full text-end leading-none">
                          <span
                            className={`font-mono-swiss text-[11px] font-semibold ${
                              useWhiteText ? 'text-white/95' : 'text-[var(--accent-text)]'
                            }`}
                          >
                            {count}
                          </span>
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>

      {/* Selected Day Word List Plate */}
      <div ref={detailPanelRef}>
        {selectedDateKey ? (
          <section className="border-t-2 border-t-[var(--accent)] border-x border-b border-x-[var(--border-subtle)] border-b-[var(--border-subtle)] bg-[var(--bg-elevated)]">
            {(() => {
              const { dayNum, monthName, year, dayName } = formatDateHeaderLocalized(
                selectedDateKey,
                lang
              );
              const prevDate =
                selectedPopulatedIndex > 0 ? populatedDatesAsc[selectedPopulatedIndex - 1] : null;
              const nextDate =
                selectedPopulatedIndex >= 0 && selectedPopulatedIndex < populatedDatesAsc.length - 1
                  ? populatedDatesAsc[selectedPopulatedIndex + 1]
                  : null;

              return (
                <>
                  <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)]">
                    <div className="flex items-baseline gap-3 flex-wrap">
                      <span className="font-display text-3xl font-bold tracking-[-0.03em] leading-none text-[var(--accent-text)]">
                        {dayNum}
                      </span>
                      <span className="font-display text-base font-semibold text-[var(--text-primary)]">
                        {monthName} {year}
                      </span>
                      <span className="text-xs text-[var(--text-secondary)]">
                        {dayName} · {t('recordCount', { count: selectedEntries.length })}
                      </span>
                      {selectedDateKey === todayKey && (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--signal-red)]">
                          <span className="w-1.5 h-1.5 bg-[var(--signal-red)]" />
                          {t('today')}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      {prevDate && (
                        <button
                          type="button"
                          onClick={() => setSelectedDateKey(prevDate)}
                          className="h-8 px-2.5 inline-flex items-center gap-1 text-xs font-medium border border-[var(--border-subtle)] hover:border-[var(--border-strong)] transition-colors"
                          title={t('calPrevDayTitle')}
                        >
                          <ChevronLeft className="w-3.5 h-3.5 rtl:rotate-180" />
                          {t('calPrevDay')}
                        </button>
                      )}
                      {nextDate && (
                        <button
                          type="button"
                          onClick={() => setSelectedDateKey(nextDate)}
                          className="h-8 px-2.5 inline-flex items-center gap-1 text-xs font-medium border border-[var(--border-subtle)] hover:border-[var(--border-strong)] transition-colors"
                          title={t('calNextDayTitle')}
                        >
                          {t('calNextDay')}
                          <ChevronRight className="w-3.5 h-3.5 rtl:rotate-180" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setSelectedDateKey(null)}
                        className="h-8 w-8 flex items-center justify-center border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
                        title={t('calCloseList')}
                        aria-label={t('calCloseList')}
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {selectedEntries.length === 0 ? (
                    <div className="py-10 text-center text-sm text-[var(--text-secondary)]">
                      {t('calEmptyDay')}
                    </div>
                  ) : (
                    <div className="divide-y divide-[var(--border-subtle)]">
                      {selectedEntries.map((entry) => renderRow(entry))}
                    </div>
                  )}
                </>
              );
            })()}
          </section>
        ) : (
          <div className="border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-5 py-6 text-center text-sm text-[var(--text-secondary)]">
            {t('calPromptClick')}
          </div>
        )}
      </div>
    </div>
  );
});
