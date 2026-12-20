import React, { useMemo, useState } from 'react';
import { TYPE_TAGS } from '../constants/kelimat';
import type { WordEntry } from '../types/kelimat';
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
      <div className="border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-4 sm:p-5 mb-8">
        <div className="flex items-center justify-between mb-4 pb-3 border-b border-[var(--border-subtle)]">
          <span className="font-mono-swiss text-xs uppercase tracking-widest text-[var(--text-primary)] font-semibold">
            ETİKET FİLTRESİ
          </span>
          {selectedTags.length > 0 && (
            <button
              type="button"
              onClick={onClearTags}
              className="font-mono-swiss text-xs text-[var(--accent-text)] hover:underline uppercase"
            >
              Temizle ({selectedTags.length})
            </button>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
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
                className={`px-2.5 py-1.5 text-xs font-medium border transition-colors inline-flex items-center gap-1.5 ${
                  active
                    ? 'bg-[var(--accent)] text-white border-[var(--accent)]'
                    : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                }`}
              >
                <span>{tag}</span>
                <span
                  className={`font-mono-swiss text-[10px] ${
                    active ? 'text-white/80' : 'text-[var(--text-secondary)]'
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
              className={`px-2.5 py-1.5 text-xs font-medium border transition-colors inline-flex items-center gap-1.5 ${
                selectedTags.includes('__untagged__')
                  ? 'bg-[var(--bg-ink)] text-[var(--text-on-ink)] border-[var(--border-strong)]'
                  : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
              }`}
            >
              <span>Etiketsiz</span>
              <span className="font-mono-swiss text-[10px]">{untaggedCount}</span>
            </button>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between pb-3 border-b border-[var(--border-strong)] text-xs font-mono-swiss">
        <span className="uppercase tracking-widest text-[var(--text-secondary)]">SONUÇLAR</span>
        <span>{entries.length} KAYIT</span>
      </div>

      {entries.length === 0 ? (
        <div className="py-12 text-center bg-[var(--bg-surface)] border-b border-[var(--border-subtle)] font-mono-swiss text-xs text-[var(--text-secondary)]">
          SEÇİLİ ETİKETLERE UYAN KAYIT YOK
        </div>
      ) : (
        <>
          <div className="divide-y divide-[var(--border-subtle)] border-b border-[var(--border-subtle)]">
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
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => setVisibleLimit((n) => n + PAGE_SIZE)}
                className="px-4 py-2 text-xs font-mono-swiss font-semibold uppercase tracking-wider border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-ink)] hover:text-[var(--text-on-ink)] transition-colors"
              >
                {Math.min(PAGE_SIZE, remaining)} Kayıt Daha Göster
              </button>
              <button
                type="button"
                onClick={() => setVisibleLimit(entries.length)}
                className="px-4 py-2 text-xs font-mono-swiss font-semibold uppercase tracking-wider border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] transition-colors"
              >
                Tümünü Göster ({entries.length})
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
});
