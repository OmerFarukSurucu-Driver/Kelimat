import React from 'react';
import { ChevronRight, FileText, Image as ImageIcon, Volume2 } from 'lucide-react';
import type { WordEntry } from '../types/kelimat';
import { formatDateHeader } from '../utils/arabic';

interface WordListRowProps {
  entry: WordEntry;
  onSelect: (id: string) => void;
}

export const WordListRow = React.memo(function WordListRow({
  entry,
  onSelect,
}: WordListRowProps) {
  const allTags = [...(entry.typeTags || []), ...(entry.domainTags || [])];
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

      {/* Right: Vocalized Arabic Word */}
      <div className="order-1 sm:order-2 flex items-center justify-between sm:justify-end gap-3 shrink-0">
        <span className="font-arabic text-xl sm:text-2xl font-semibold text-[var(--text-primary)]">
          {entry.word}
        </span>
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
  onSelectEntry: (id: string) => void;
}

export const DailyFlowView = React.memo(function DailyFlowView({
  groupedByDate,
  totalCount,
  onSelectEntry,
}: DailyFlowViewProps) {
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
      <div className="flex items-center justify-between pb-4 mb-6 border-b border-[var(--border-subtle)] text-xs">
        <span className="font-mono-swiss uppercase tracking-widest text-[var(--text-secondary)]">
          GÜNLÜK ARŞİV AKIŞI
        </span>
        <span className="font-mono-swiss text-[var(--text-primary)]">
          TOPLAM {String(totalCount).padStart(2, '0')} KAYIT
        </span>
      </div>

      <div className="space-y-10">
        {groupedByDate.map(([dateKey, dayEntries]) => {
          const { dayNum, monthName, dayName } = formatDateHeader(dateKey);
          return (
            <section
              key={dateKey}
              className="grid grid-cols-1 md:grid-cols-12 gap-4 md:gap-8 border-t border-[var(--border-strong)] pt-4"
            >
              <div className="md:col-span-3">
                <div className="md:sticky md:top-20">
                  <div className="flex items-baseline gap-2">
                    <span className="font-mono-swiss text-3xl sm:text-4xl font-semibold tracking-tight leading-none">
                      {dayNum}
                    </span>
                    <span className="text-sm font-bold tracking-wider">{monthName}</span>
                  </div>
                  <div className="mt-1.5 font-mono-swiss text-xs text-[var(--text-secondary)] flex items-center gap-2">
                    <span>{dayName}</span>
                    <span>•</span>
                    <span>{dayEntries.length} kayıt</span>
                  </div>
                </div>
              </div>

              <div className="md:col-span-9 divide-y divide-[var(--border-subtle)] border-b border-[var(--border-subtle)]">
                {dayEntries.map((entry) => (
                  <WordListRow key={entry.id} entry={entry} onSelect={onSelectEntry} />
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
});
