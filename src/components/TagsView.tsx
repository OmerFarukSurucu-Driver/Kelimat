import React, { useMemo, useState } from 'react';
import { TYPE_TAGS } from '../constants/kelimat';
import type { WordEntry } from '../types/kelimat';
import { useI18n } from '../i18n/I18nContext';
import { WordListRow } from './DailyFlowView';

interface TagsViewProps {
  allEntries: WordEntry[];
  entries: WordEntry[];
  selectedTags: string[];
  onToggleTag: (tag: string) => void;
  onClearTags: () => void;
  onSelectEntry: (id: string) => void;
  onEditEntry?: (entry: WordEntry) => void;
}

const PAGE_SIZE = 60;

export const TagsView = React.memo(function TagsView({
  allEntries,
  entries,
  selectedTags,
  onToggleTag,
  onClearTags,
  onSelectEntry,
  onEditEntry,
}: TagsViewProps) {
  const { t, tTag } = useI18n();
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);

  const { typeTagList, tagCounts, untaggedCount } = useMemo(() => {
    const counts = new Map<string, number>();
    const typesSet = new Set<string>(TYPE_TAGS);
    let untagged = 0;

    for (const e of allEntries) {
      const tags = e.typeTags || [];
      if (tags.length === 0) {
        untagged++;
      } else {
        for (const t of tags) {
          typesSet.add(t);
          counts.set(t, (counts.get(t) || 0) + 1);
        }
      }
    }

    return {
      typeTagList: Array.from(typesSet).filter((t) => (counts.get(t) || 0) > 0),
      tagCounts: counts,
      untaggedCount: untagged,
    };
  }, [allEntries]);

  const visibleEntries = entries.slice(0, visibleLimit);
  const remaining = entries.length - visibleEntries.length;

  return (
    <div>
      {/* Editorial Section Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-4 mb-5 sm:pb-6 sm:mb-8 border-b border-[var(--border-strong)]">
        <div>
          <h1 className="font-display text-2xl sm:text-[28px] font-bold tracking-[-0.025em] leading-tight text-[var(--text-primary)]">
            {t('tagsTitle')}
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)] font-mono-swiss">
            {t('tagsShowing', { count: entries.length })}
          </p>
        </div>

        {selectedTags.length > 0 && (
          <button
            type="button"
            onClick={onClearTags}
            className="h-9 px-3.5 text-xs font-medium border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--accent)] text-[var(--accent-text)] transition-colors self-start sm:self-auto"
          >
            {t('clearFilter', { count: selectedTags.length })}
          </button>
        )}
      </div>

      {/* Filter Plate */}
      <div className="border-t-2 border-t-[var(--border-strong)] border-x border-b border-x-[var(--border-subtle)] border-b-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 sm:p-5 mb-6 sm:mb-8">
        <div className="flex flex-wrap gap-2">
          {typeTagList.map((tag) => {
            const active = selectedTags.includes(tag);
            const count = tagCounts.get(tag) || 0;
            return (
              <button
                type="button"
                key={tag}
                onClick={() => {
                  setVisibleLimit(PAGE_SIZE);
                  onToggleTag(tag);
                }}
                className={`px-3 py-1.5 text-[13px] font-medium border transition-colors inline-flex items-center gap-2 ${
                  active
                    ? 'bg-[var(--accent)] text-white border-[var(--accent)]'
                    : 'bg-[var(--bg-app)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                }`}
              >
                <span>{tTag(tag)}</span>
                <span
                  className={`font-mono-swiss text-[11px] ${
                    active ? 'text-white/80' : 'text-[var(--text-muted)]'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}

          {untaggedCount > 0 && (
            <button
              type="button"
              onClick={() => {
                setVisibleLimit(PAGE_SIZE);
                onToggleTag('__untagged__');
              }}
              className={`px-3 py-1.5 text-[13px] font-medium border transition-colors inline-flex items-center gap-2 ${
                selectedTags.includes('__untagged__')
                  ? 'bg-[var(--bg-ink)] text-[var(--text-on-ink)] border-[var(--border-strong)]'
                  : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
              }`}
            >
              <span>{t('untagged')}</span>
              <span className="font-mono-swiss text-[11px]">{untaggedCount}</span>
            </button>
          )}
        </div>
      </div>

      {entries.length === 0 ? (
        <div className="py-14 text-center bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-secondary)]">
          {t('tagsEmpty')}
        </div>
      ) : (
        <>
          <div className="bg-[var(--bg-elevated)] border border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)]">
            {visibleEntries.map((entry) => (
              <WordListRow
                key={entry.id}
                entry={entry}
                onSelect={onSelectEntry}
                onEdit={onEditEntry}
              />
            ))}
          </div>

          {remaining > 0 && (
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => setVisibleLimit((n) => n + PAGE_SIZE)}
                className="px-4 py-2.5 text-xs font-medium border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-ink)] hover:text-[var(--text-on-ink)] transition-colors"
              >
                {t('showMoreEntries', { count: Math.min(PAGE_SIZE, remaining) })}
              </button>
              <button
                type="button"
                onClick={() => setVisibleLimit(entries.length)}
                className="px-4 py-2.5 text-xs font-medium border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] transition-colors"
              >
                {t('showAllEntries', { count: entries.length })}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
});
