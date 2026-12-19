import React from 'react';
import { DOMAIN_TAGS, TYPE_TAGS } from '../constants/kelimat';
import type { WordEntry } from '../types/kelimat';
import { WordListRow } from './DailyFlowView';

interface TagsViewProps {
  entries: WordEntry[];
  selectedTags: string[];
  onToggleTag: (tag: string) => void;
  onClearTags: () => void;
  onSelectEntry: (id: string) => void;
}

export const TagsView = React.memo(function TagsView({
  entries,
  selectedTags,
  onToggleTag,
  onClearTags,
  onSelectEntry,
}: TagsViewProps) {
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

        <div className="mb-4">
          <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[var(--text-secondary)] mb-2">
            YAPI / TÜR
          </div>
          <div className="flex flex-wrap gap-1.5">
            {TYPE_TAGS.map((tag) => {
              const active = selectedTags.includes(tag);
              return (
                <button
                  type="button"
                  key={tag}
                  onClick={() => onToggleTag(tag)}
                  className={`px-2.5 py-1 text-xs font-medium border transition-colors ${
                    active
                      ? 'bg-[var(--bg-ink)] text-[var(--text-on-ink)] border-[var(--border-strong)]'
                      : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  {tag}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[var(--text-secondary)] mb-2">
            BAĞLAM / ALAN
          </div>
          <div className="flex flex-wrap gap-1.5">
            {DOMAIN_TAGS.map((tag) => {
              const active = selectedTags.includes(tag);
              return (
                <button
                  type="button"
                  key={tag}
                  onClick={() => onToggleTag(tag)}
                  className={`px-2.5 py-1 text-xs font-medium border transition-colors ${
                    active
                      ? 'bg-[var(--bg-ink)] text-[var(--text-on-ink)] border-[var(--border-strong)]'
                      : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  {tag}
                </button>
              );
            })}
          </div>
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
        <div className="divide-y divide-[var(--border-subtle)] border-b border-[var(--border-subtle)]">
          {entries.map((entry) => (
            <WordListRow key={entry.id} entry={entry} onSelect={onSelectEntry} />
          ))}
        </div>
      )}
    </div>
  );
});
