import { TYPE_TAGS } from '../constants/kelimat';
import type { PrepositionUsage, PressContext, WordEntry, WordSense } from '../types/kelimat';
import { generateId, getTodayDateKey, parseMeanings, stripHarakat } from './arabic';
import { normalizeSRS } from './srs';

const ALLOWED_TYPE_TAGS = new Set<string>(TYPE_TAGS);

const TYPE_TAG_NORMALIZE_MAP: Record<string, string> = {
  fiil: 'Fiil',
  isim: 'İsim',
  sıfat: 'Sıfat',
  sifat: 'Sıfat',
  zarf: 'Zarf',
  'harf-i cerli fiil': 'Harf-i Cerli Fiil',
  'harf-i cerli yapı': 'Kalıp',
  tabir: 'Tabir',
  tabirler: 'Tabir',
  kalıp: 'Kalıp',
  kalip: 'Kalıp',
  kalıplar: 'Kalıp',
  mesel: 'Mesel',
  'kıssa-i mesel': 'Mesel',
  'kissa-i mesel': 'Mesel',
  eşdizim: 'Eşdizim',
  esdizim: 'Eşdizim',
  terkip: 'Kalıp',
  'edat/terkip': 'Kalıp',
  'dua/nezaket': 'Dua / Nezaket',
  'dua / nezaket': 'Dua / Nezaket',
  'ecnâs': 'Ecnâs',
  ecnas: 'Ecnâs',
  eşsesli: 'Ecnâs',
  essesli: 'Ecnâs',
  homonyms: 'Ecnâs',
  'أجناس': 'Ecnâs',
  'مشترك لفظي': 'Ecnâs',
};

export function normalizeTypeTags(tags: unknown[]): string[] {
  return Array.from(
    new Set(
      tags
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        .map((t) => {
          const trimmed = t.trim();
          return TYPE_TAG_NORMALIZE_MAP[trimmed.toLocaleLowerCase('tr-TR')] || trimmed;
        })
        .filter((t) => ALLOWED_TYPE_TAGS.has(t))
    )
  );
}

function formatArabicRoot(root = ''): string {
  const cleaned = root.trim();
  if (!cleaned) return '';
  if (/^[\u0621-\u064A]{3,4}$/.test(cleaned)) {
    return cleaned.split('').join(' ');
  }
  return cleaned;
}

function normalizeCanonicalVerbWord(
  rawWord: string,
  forms: string,
  preposition: string,
  typeTags: string[]
): string {
  const trimmed = rawWord.trim();
  const isVerb = typeTags.some((t) => t === 'Fiil' || t === 'Harf-i Cerli Fiil');
  if (isVerb && trimmed.includes('،') && forms.includes('/')) {
    const firstPart = trimmed.split('،')[0].replace(/\(.*?\)/g, '').trim();
    if (firstPart) {
      const cleanPrep = preposition.replace(/[()]/g, '').trim();
      if (cleanPrep && !cleanPrep.includes('/') && !cleanPrep.includes('،')) {
        return `${firstPart} ${cleanPrep}`;
      }
      return firstPart;
    }
  }
  return trimmed;
}

export function isPredominantlyArabic(text = ''): boolean {
  const arabicCount = (text.match(/[\u0600-\u06FF]/g) || []).length;
  const latinCount = (text.match(/[A-Za-zÇĞİÖŞÜçğıöşü]/g) || []).length;
  return arabicCount >= latinCount;
}

export function sanitizeContextSource(rawSource: unknown): string {
  const s = String(rawSource || 'Kaynak').replace(/\s*\(YZ\)\s*/g, '').trim();
  if (/qas[iı]d|4\.\s*derece/i.test(s)) return 'Kelimat Çalışma Notu';
  return s || 'Kaynak';
}

export function sanitizeEntryContexts(contexts: unknown): PressContext[] {
  if (!Array.isArray(contexts)) return [];
  return contexts
    .filter((c: any) => c && typeof c.sentence === 'string' && c.sentence.trim())
    .map((c: any, idx: number) => ({
      ...c,
      id: String(c.id || `ctx-${idx}`),
      sentence: String(c.sentence).trim(),
      source: sanitizeContextSource(c.source),
      category: String(c.category || '').trim(),
      date: String(c.date || '').trim(),
      url: typeof c.url === 'string' ? c.url.trim() : '',
      note: typeof c.note === 'string' ? c.note.trim() : '',
    }));
}

export function sanitizeWordSenses(rawSenses: unknown): WordSense[] | undefined {
  if (!Array.isArray(rawSenses) || rawSenses.length === 0) return undefined;
  const out: WordSense[] = [];
  for (let i = 0; i < rawSenses.length; i++) {
    const s = rawSenses[i] as Record<string, any> | null;
    if (!s || typeof s !== 'object') continue;
    const meaning = typeof s.meaning === 'string' ? s.meaning.trim() : '';
    if (!meaning) continue;
    const rawMorph = s.morphology && typeof s.morphology === 'object' ? (s.morphology as Record<string, unknown>) : {};
    const prepUsages: PrepositionUsage[] = Array.isArray(s.prepositionUsages)
      ? s.prepositionUsages
          .filter((u: any) => u && typeof u.preposition === 'string' && u.preposition.trim())
          .map((u: any) => ({
            preposition: String(u.preposition).trim(),
            meaning: String(u.meaning || '').trim(),
          }))
      : [];
    out.push({
      id: typeof s.id === 'string' && s.id.trim() ? s.id.trim() : `sense-${i + 1}`,
      vocalizedWord: typeof s.vocalizedWord === 'string' && s.vocalizedWord.trim() ? s.vocalizedWord.trim() : undefined,
      meaning,
      nuance: typeof s.nuance === 'string' ? s.nuance.trim() : '',
      typeTags: Array.isArray(s.typeTags) ? normalizeTypeTags(s.typeTags) : undefined,
      morphology: {
        root: typeof rawMorph.root === 'string' ? rawMorph.root.trim() : '',
        forms: typeof rawMorph.forms === 'string' ? rawMorph.forms.trim() : '',
        preposition: typeof rawMorph.preposition === 'string' ? rawMorph.preposition.trim() : '',
      },
      prepositionUsages: prepUsages,
      synonyms: Array.isArray(s.synonyms)
        ? s.synonyms.map((v: unknown) => String(v || '').trim()).filter(Boolean)
        : [],
      antonyms: Array.isArray(s.antonyms)
        ? s.antonyms.map((v: unknown) => String(v || '').trim()).filter(Boolean)
        : [],
      contexts: sanitizeEntryContexts(s.contexts),
    });
  }
  return out.length > 0 ? out : undefined;
}

/**
 * Resolves the active list of WordSense cards for any WordEntry.
 * - If entry.senses has 2+ rich senses, returns them directly.
 * - If entry.meaning has multiple newline-separated meanings without entry.senses, hydrates them cleanly.
 * - Otherwise returns a 1-element sense array mirroring the entry's top-level fields.
 */
export function getEntrySenses(entry: WordEntry): WordSense[] {
  if (Array.isArray(entry.senses) && entry.senses.length > 0) {
    return entry.senses;
  }
  const meanings = parseMeanings(entry.meaning);
  if (meanings.length >= 2) {
    return meanings.map((m, idx) =>
      idx === 0
        ? {
            id: `${entry.id}-sense-1`,
            vocalizedWord: entry.word,
            meaning: m,
            nuance: entry.nuance || '',
            typeTags: entry.typeTags || [],
            morphology: entry.morphology || { root: '', forms: '', preposition: '' },
            prepositionUsages: entry.prepositionUsages || [],
            synonyms: entry.synonyms || [],
            antonyms: entry.antonyms || [],
            contexts: entry.contexts || [],
          }
        : {
            id: `${entry.id}-sense-${idx + 1}`,
            vocalizedWord: entry.word,
            meaning: m,
            nuance: '',
            typeTags: entry.typeTags || [],
            morphology: {
              root: entry.morphology?.root || '',
              forms: '',
              preposition: '',
            },
            prepositionUsages: [],
            synonyms: [],
            antonyms: [],
            contexts: [],
          }
    );
  }
  return [
    {
      id: `${entry.id}-sense-1`,
      vocalizedWord: entry.word,
      meaning: meanings[0] || entry.meaning || '',
      nuance: entry.nuance || '',
      typeTags: entry.typeTags || [],
      morphology: entry.morphology || { root: '', forms: '', preposition: '' },
      prepositionUsages: entry.prepositionUsages || [],
      synonyms: entry.synonyms || [],
      antonyms: entry.antonyms || [],
      contexts: entry.contexts || [],
    },
  ];
}

/**
 * Normalizes any imported or bundled JSON entry into a strictly valid,
 * Mazi-canonical Kelimat WordEntry with a single clean typeTags layer (domainTags removed).
 */
export function normalizeImportedEntry(raw: Record<string, any>, index = 0): WordEntry {
  const typeTags = Array.isArray(raw.typeTags) ? normalizeTypeTags(raw.typeTags) : [];

  const rawRoot = String(raw.morphology?.root || '').trim();
  const rawForms = String(raw.morphology?.forms || '').trim();
  const rawPrep = String(raw.morphology?.preposition || '').trim();

  const canonicalWord = normalizeCanonicalVerbWord(
    String(raw.word || '').trim(),
    rawForms,
    rawPrep,
    typeTags
  );

  const meaning = String(raw.meaning || '').trim();

  let prepositionUsages: PrepositionUsage[] = Array.isArray(raw.prepositionUsages)
    ? raw.prepositionUsages
        .filter((u: any) => u && typeof u.preposition === 'string' && u.preposition.trim())
        .map((u: any) => ({
          preposition: String(u.preposition).trim(),
          meaning: String(u.meaning || '').trim(),
        }))
    : [];

  if (prepositionUsages.length === 0 && rawPrep) {
    const preps = rawPrep
      .split(/[/،,]+/)
      .map((p) => p.trim())
      .filter(Boolean);
    prepositionUsages = preps.map((p) => ({
      preposition: p,
      meaning: meaning || 'Bu harf-i cer ile kullanılır',
    }));
  }

  let createdAt: number;
  if (typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt)) {
    createdAt = raw.createdAt;
  } else if (typeof raw.createdAt === 'string' && raw.createdAt.trim()) {
    const parsed = Date.parse(raw.createdAt);
    createdAt = Number.isFinite(parsed) ? parsed - index * 1000 : Date.now() - index * 1000;
  } else {
    createdAt = Date.now() - index * 1000;
  }

  const entryId = String(raw.id || generateId());

  const contexts: PressContext[] = Array.isArray(raw.contexts)
    ? raw.contexts
        .filter((c: any) => c && typeof c.sentence === 'string' && c.sentence.trim())
        .map((c: any, cIdx: number) => ({
          id: String(c.id || `${entryId}-ctx-${cIdx}`),
          sentence: String(c.sentence).trim(),
          source: sanitizeContextSource(c.source),
          category: String(c.category || '').trim(),
          date: String(c.date || '').trim(),
          url: typeof c.url === 'string' ? c.url.trim() : '',
          note: typeof c.note === 'string' ? c.note.trim() : '',
        }))
    : [];

  const srs = normalizeSRS(raw.srs);

  return {
    id: entryId,
    word: canonicalWord,
    wordPlain: stripHarakat(canonicalWord),
    meaning,
    nuance: typeof raw.nuance === 'string' ? raw.nuance.trim() : '',
    dateKey:
      typeof raw.dateKey === 'string' && raw.dateKey.trim()
        ? raw.dateKey.trim()
        : getTodayDateKey(),
    createdAt,
    typeTags,
    domainTags: [],
    morphology: {
      root: formatArabicRoot(rawRoot),
      forms: rawForms,
      preposition: rawPrep,
    },
    prepositionUsages,
    synonyms: Array.isArray(raw.synonyms) ? raw.synonyms.map(String).filter(Boolean) : [],
    antonyms: Array.isArray(raw.antonyms) ? raw.antonyms.map(String).filter(Boolean) : [],
    audioBlob: raw.audioBlob instanceof Blob ? raw.audioBlob : undefined,
    imageBlob: raw.imageBlob instanceof Blob ? raw.imageBlob : undefined,
    imageUrl: typeof raw.imageUrl === 'string' && raw.imageUrl.trim() ? raw.imageUrl.trim() : undefined,
    imageCredit:
      typeof raw.imageCredit === 'string' && raw.imageCredit.trim()
        ? raw.imageCredit.trim()
        : undefined,
    youtubeClips: Array.isArray(raw.youtubeClips) ? raw.youtubeClips : [],
    contexts,
    senses: sanitizeWordSenses(raw.senses),
    srs,
  };
}

function formatLocalDateKey(dt: Date): string {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Evenly distributes all entries backwards across `totalDays` (default: 35 days = 5 weeks)
 * ending on `referenceDate` (today), preserving all user edits, contexts, media, tags, and SRS data.
 * Uses proportional bucketing so every week and every day gets a balanced count (e.g., 9–10/day, 67/week for 335 words).
 */
export function distributeEntriesOverPastDays(
  entries: WordEntry[],
  totalDays = 35,
  referenceDate: Date = new Date()
): WordEntry[] {
  const total = entries.length;
  if (total === 0 || totalDays <= 0) return entries;

  // Chronological order: initial seed entries first (oldest -> newest), then custom entries by createdAt
  const ordered = [...entries].sort((a, b) => {
    const qa = /^qasid4-(\d+)$/.exec(a.id);
    const qb = /^qasid4-(\d+)$/.exec(b.id);
    if (qa && qb) return Number(qa[1]) - Number(qb[1]);
    if (qa && !qb) return -1;
    if (!qa && qb) return 1;
    return a.createdAt - b.createdAt;
  });

  const anchorNoon = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate(),
    12,
    0,
    0,
    0
  );

  const result: WordEntry[] = [];
  for (let dayIdx = 0; dayIdx < totalDays; dayIdx++) {
    const startIdx = Math.floor((dayIdx * total) / totalDays);
    const endIdx = Math.floor(((dayIdx + 1) * total) / totalDays);
    if (startIdx >= endIdx) continue;

    // dayIdx = 0 -> (totalDays - 1) days ago (oldest); dayIdx = totalDays - 1 -> today (0 days ago)
    const daysAgo = totalDays - 1 - dayIdx;
    const dayDate = new Date(anchorNoon);
    dayDate.setDate(anchorNoon.getDate() - daysAgo);
    const dateKey = formatLocalDateKey(dayDate);
    const dayBaseMs = dayDate.getTime();

    for (let i = startIdx; i < endIdx; i++) {
      const slotOffset = i - startIdx;
      result.push({
        ...ordered[i],
        dateKey,
        createdAt: dayBaseMs + slotOffset * 60_000,
      });
    }
  }

  return result;
}
