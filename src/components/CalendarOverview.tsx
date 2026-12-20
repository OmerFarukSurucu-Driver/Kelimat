import React, { useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { WordEntry } from '../types/kelimat';
import { formatDateHeader, getTodayDateKey, TURKISH_MONTHS } from '../utils/arabic';

const WEEKDAY_HEADERS = ['PZT', 'SAL', 'ÇAR', 'PER', 'CUM', 'CMT', 'PAZ'] as const;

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
  const todayKey = useMemo(() => getTodayDateKey(), []);
  const detailPanelRef = useRef<HTMLDivElement | null>(null);

  const entriesByDate = useMemo(() => {
    const map = new Map<string, WordEntry[]>();
    for (const [dateKey, list] of groupedByDate) {
      map.set(dateKey, list);
    }
    return map;
  }, [groupedByDate]);

  // Sorted oldest -> newest date keys that actually have entries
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

  // Anchor right-most month to the newest entry's month (or today's month)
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

  // Two-month bird's-eye window: [previousMonth, endMonth] (covers 5-8 full weeks at one glance!)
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
    <div className="space-y-6">
      {/* Calendar Header & Opacity Legend */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[var(--border-subtle)]">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setEndMonth((m) => shiftMonth(m, -1))}
            className="h-8 w-8 flex items-center justify-center border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-ink)] hover:text-[var(--text-on-ink)] transition-colors"
            title="Önceki ay"
            aria-label="Önceki aya git"
          >
            <ChevronLeft className="w-4 h-4" strokeWidth={2} />
          </button>
          <button
            type="button"
            onClick={() => setEndMonth((m) => shiftMonth(m, 1))}
            className="h-8 w-8 flex items-center justify-center border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-ink)] hover:text-[var(--text-on-ink)] transition-colors"
            title="Sonraki ay"
            aria-label="Sonraki aya git"
          >
            <ChevronRight className="w-4 h-4" strokeWidth={2} />
          </button>
          <button
            type="button"
            onClick={handleJumpToday}
            className="h-8 px-3 font-mono-swiss text-[11px] font-semibold uppercase tracking-wider border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
          >
            Bugün
          </button>
          <span className="ml-2 font-mono-swiss text-[11px] uppercase tracking-wider text-[var(--text-secondary)]">
            KUŞBAKIŞI YOĞUNLUK
          </span>
        </div>

        {/* Electric Blue Opacity Legend */}
        <div className="flex items-center gap-2 font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)]">
          <span>AZ (0)</span>
          <div className="flex items-center gap-1" aria-label="Kelime yoğunluğu renk ölçeği">
            {legendSteps.map((step, idx) => {
              const alpha = step === 0 ? 0 : Number((0.16 + 0.84 * step).toFixed(2));
              return (
                <span
                  key={idx}
                  className="w-4 h-4 border border-[var(--border-subtle)]"
                  style={
                    step === 0
                      ? { backgroundColor: 'var(--bg-surface)' }
                      : { backgroundColor: `rgba(var(--accent-rgb), ${alpha})` }
                  }
                  title={
                    step === 0
                      ? '0 kayıt'
                      : `~${Math.max(1, Math.round(step * maxDayCount))} kayıt`
                  }
                />
              );
            })}
          </div>
          <span>YOĞUN ({maxDayCount})</span>
        </div>
      </div>

      {/* Two-Month Side-by-Side Swiss Calendar Grid */}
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
              className="border-t-2 border-[var(--border-strong)] border-x border-b border-x-[var(--border-subtle)] border-b-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4"
            >
              <div className="flex items-baseline justify-between mb-3">
                <h2 className="font-mono-swiss text-sm font-bold uppercase tracking-widest text-[var(--text-primary)]">
                  {TURKISH_MONTHS[mSpec.monthIndex]} {mSpec.year}
                </h2>
                <span className="font-mono-swiss text-[11px] text-[var(--text-secondary)]">
                  {monthActiveDays} GÜN • {monthTotal} KAYIT
                </span>
              </div>

              {/* Weekday Header */}
              <div className="grid grid-cols-7 gap-1 mb-1">
                {WEEKDAY_HEADERS.map((wd) => (
                  <div
                    key={wd}
                    className="py-1 text-center font-mono-swiss text-[10px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]"
                  >
                    {wd}
                  </div>
                ))}
              </div>

              {/* Calendar Day Cells */}
              <div className="grid grid-cols-7 gap-1">
                {cells.map((dayNum, idx) => {
                  if (dayNum === null) {
                    return <div key={`blank-${idx}`} className="aspect-square bg-transparent" />;
                  }

                  const dateKey = toDateKey(mSpec.year, mSpec.monthIndex, dayNum);
                  const dayList = entriesByDate.get(dateKey) || [];
                  const count = dayList.length;
                  const isToday = dateKey === todayKey;
                  const isSelected = dateKey === selectedDateKey;

                  // Smooth Electric Blue opacity proportional to daily word density
                  const ratio = count > 0 ? count / maxDayCount : 0;
                  const alpha = count > 0 ? Number((0.16 + 0.84 * ratio).toFixed(2)) : 0;
                  const useWhiteText = count > 0 && alpha >= 0.48;

                  return (
                    <button
                      key={dateKey}
                      type="button"
                      onClick={() => handleSelectDay(dateKey)}
                      aria-pressed={isSelected}
                      title={`${dayNum} ${TURKISH_MONTHS[mSpec.monthIndex]} ${mSpec.year} — ${count} kelime`}
                      style={
                        count > 0
                          ? {
                              backgroundColor: `rgba(var(--accent-rgb), ${alpha})`,
                              color: useWhiteText ? '#ffffff' : 'var(--text-primary)',
                            }
                          : undefined
                      }
                      className={`relative aspect-square p-1.5 flex flex-col justify-between text-left border transition-all focus:outline-none ${
                        count === 0
                          ? 'bg-[var(--bg-surface)] text-[var(--text-muted)] border-[var(--border-subtle)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                          : 'border-transparent hover:border-[var(--border-strong)]'
                      } ${
                        isSelected
                          ? 'ring-2 ring-[var(--border-strong)] ring-offset-1 ring-offset-[var(--bg-app)] z-10'
                          : ''
                      }`}
                    >
                      {/* Top row: Day Number + Today Signal Red Mark */}
                      <div className="flex items-start justify-between w-full leading-none">
                        <span className="font-mono-swiss text-[11px] sm:text-xs font-semibold">
                          {dayNum}
                        </span>
                        {isToday && (
                          <span
                            className="w-1.5 h-1.5 bg-[var(--signal-red)] shrink-0"
                            title="Bugün"
                          />
                        )}
                      </div>

                      {/* Bottom-right: Word Count */}
                      {count > 0 && (
                        <div className="w-full text-right leading-none">
                          <span
                            className={`font-mono-swiss text-[10px] sm:text-[11px] font-bold ${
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

      {/* Selected Day Word List Inspector Panel */}
      <div ref={detailPanelRef}>
        {selectedDateKey ? (
          <section className="border-t-2 border-[var(--accent)] border-x border-b border-x-[var(--border-subtle)] border-b-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 sm:p-5">
            {(() => {
              const { dayNum, monthName, year, dayName } = formatDateHeader(selectedDateKey);
              const prevDate =
                selectedPopulatedIndex > 0 ? populatedDatesAsc[selectedPopulatedIndex - 1] : null;
              const nextDate =
                selectedPopulatedIndex >= 0 && selectedPopulatedIndex < populatedDatesAsc.length - 1
                  ? populatedDatesAsc[selectedPopulatedIndex + 1]
                  : null;

              return (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-3 mb-3 border-b border-[var(--border-strong)]">
                    <div className="flex items-baseline gap-2.5 flex-wrap">
                      <span className="font-mono-swiss text-2xl sm:text-3xl font-bold tracking-tight leading-none text-[var(--accent-text)]">
                        {dayNum}
                      </span>
                      <span className="text-sm font-bold uppercase tracking-wider">
                        {monthName} {year}
                      </span>
                      <span className="font-mono-swiss text-xs text-[var(--text-secondary)]">
                        • {dayName} • {selectedEntries.length} kayıt
                      </span>
                      {selectedDateKey === todayKey && (
                        <span className="px-1.5 py-0.5 font-mono-swiss text-[10px] font-bold uppercase bg-[var(--signal-red)] text-white">
                          BUGÜN
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      {prevDate && (
                        <button
                          type="button"
                          onClick={() => setSelectedDateKey(prevDate)}
                          className="h-8 px-2.5 inline-flex items-center gap-1 font-mono-swiss text-[11px] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] transition-colors"
                          title="Önceki dolu gün"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                          Önceki
                        </button>
                      )}
                      {nextDate && (
                        <button
                          type="button"
                          onClick={() => setSelectedDateKey(nextDate)}
                          className="h-8 px-2.5 inline-flex items-center gap-1 font-mono-swiss text-[11px] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] transition-colors"
                          title="Sonraki dolu gün"
                        >
                          Sonraki
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setSelectedDateKey(null)}
                        className="h-8 w-8 flex items-center justify-center border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
                        title="Listeyi kapat"
                        aria-label="Seçili gün listesini kapat"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {selectedEntries.length === 0 ? (
                    <div className="py-8 text-center font-mono-swiss text-xs uppercase tracking-widest text-[var(--text-secondary)]">
                      BU TARİHTE KAYITLI KELİME YOK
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
          <div className="border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-6 text-center font-mono-swiss text-xs uppercase tracking-wider text-[var(--text-secondary)]">
            KELİME LİSTESİNİ GÖRMEK İÇİN TAKVİMDEN BİR GÜNÜN ÜZERİNE TIKLAYIN
          </div>
        )}
      </div>
    </div>
  );
});
