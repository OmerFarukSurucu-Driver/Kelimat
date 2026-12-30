import type { HighlightSegment } from '../types/kelimat';

export const TURKISH_MONTHS = [
  'OCAK', 'ŞUBAT', 'MART', 'NİSAN', 'MAYIS', 'HAZİRAN',
  'TEMMUZ', 'AĞUSTOS', 'EYLÜL', 'EKİM', 'KASIM', 'ARALIK',
] as const;

const TURKISH_DAYS = [
  'Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi',
] as const;

export function stripHarakat(text = ''): string {
  return text
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .trim();
}

export function getMatchCore(targetWord = ''): string {
  const cleaned = targetWord
    .replace(/\s+(بـ|لـ|عن|على|في|إلى|من)\s*$/u, '')
    .replace(/ـ/g, '')
    .trim();
  return stripHarakat(cleaned);
}

// Bounded cache for compiled Arabic highlight regexes to avoid re-compiling on every render
interface CompiledHighlightRegex {
  splitRegex: RegExp;
  exactRegex: RegExp;
}

const REGEX_CACHE_LIMIT = 250;
const highlightRegexCache = new Map<string, CompiledHighlightRegex>();

function getCompiledHighlightRegex(targetWord: string, extraForms = ''): CompiledHighlightRegex | null {
  const cacheKey = `${targetWord}||${extraForms}`;
  const cached = highlightRegexCache.get(cacheKey);
  if (cached) return cached;

  const core = getMatchCore(targetWord);
  if (!core || core.length < 2) return null;

  const variantSet = new Set<string>([core]);
  if (extraForms) {
    for (const part of extraForms.replace(/\(.*?\)/g, ' ').split(/[/،,\-|]+/)) {
      const v = getMatchCore(part);
      if (v.length >= 3 && !v.includes(' ')) variantSet.add(v);
    }
  }

  if (!core.includes(' ') && core.length >= 3) {
    if (core.startsWith('است') && core.length >= 6) {
      const tail = core.slice(1);
      variantSet.add(`ي${tail}`);
      variantSet.add(`ت${tail}`);
      variantSet.add(`ن${tail}`);
      variantSet.add(`م${tail}`);
    } else if (core.startsWith('ا') && core.length >= 5) {
      const tail = core.slice(1);
      variantSet.add(`ي${tail}`);
      variantSet.add(`ت${tail}`);
      variantSet.add(`ن${tail}`);
      variantSet.add(`م${tail}`);
    } else if (core.startsWith('ا') && core.length === 4) {
      const stem = core.slice(1);
      variantSet.add(`ي${stem}`);
      variantSet.add(`ت${stem}`);
      variantSet.add(`ن${stem}`);
      if (core.endsWith('ي')) {
        variantSet.add(`${core.slice(0, -1)}ت`);
        variantSet.add(`${core.slice(0, -1)}اء`);
      }
    } else if (core.startsWith('ت') && core.length >= 4) {
      variantSet.add(`ي${core}`);
      variantSet.add(`ت${core}`);
      variantSet.add(`ن${core}`);
    } else if (core.length === 4 && core[1] === 'ا') {
      variantSet.add(`ي${core}`);
      variantSet.add(`ت${core}`);
      variantSet.add(`ن${core}`);
    } else if (core.length === 3) {
      variantSet.add(`ي${core}`);
      variantSet.add(`ت${core}`);
      variantSet.add(`ن${core}`);
      variantSet.add(`${core}ت`);
    }
    if (core.endsWith('ي') && core.length >= 4) {
      const baseNoY = core.slice(0, -1);
      variantSet.add(`${baseNoY}ت`);
      variantSet.add(`${baseNoY}ا`);
      variantSet.add(`${baseNoY}يا`);
    }
  }

  const harakatPattern = '[\\u064B-\\u065F\\u0670\\u0640]*';
  const charMap = (ch: string) => {
    if (ch === 'ا') return '[اأإآ]';
    if (ch === 'ي') return '[يى]';
    if (ch === 'ه') return '[هة]';
    return ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  };

  const patternStr = Array.from(variantSet)
    .sort((a, b) => b.length - a.length)
    .map((v) =>
      v
        .split('')
        .map((ch) => (ch === ' ' ? '\\s+' : charMap(ch) + harakatPattern))
        .join('')
    )
    .join('|');

  try {
    const compiled: CompiledHighlightRegex = {
      splitRegex: new RegExp(`(${patternStr})`, 'gi'),
      exactRegex: new RegExp(`^(?:${patternStr})$`, 'i'),
    };
    if (highlightRegexCache.size >= REGEX_CACHE_LIMIT) {
      const oldestKey = highlightRegexCache.keys().next().value;
      if (oldestKey !== undefined) highlightRegexCache.delete(oldestKey);
    }
    highlightRegexCache.set(cacheKey, compiled);
    return compiled;
  } catch {
    return null;
  }
}

export function highlightArabicSentence(
  sentence = '',
  targetWord = '',
  extraForms = ''
): HighlightSegment[] {
  if (!sentence || !targetWord) return [{ text: sentence, match: false }];
  const compiled = getCompiledHighlightRegex(targetWord, extraForms);
  if (!compiled) return [{ text: sentence, match: false }];

  const parts = sentence.split(compiled.splitRegex);
  if (parts.length <= 1) return [{ text: sentence, match: false }];

  return parts
    .filter((p) => p !== '')
    .map((part) => ({
      text: part,
      match: compiled.exactRegex.test(part),
    }));
}

function encodeTextFragmentPart(str = ''): string {
  return encodeURIComponent(str.trim()).replace(/-/g, '%2D').replace(/,/g, '%2C');
}

export function isRealArticleUrl(rawUrl?: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    // Always accept official Google Search Grounding redirect URLs from Gemini
    if (parsed.hostname === 'vertexaisearch.cloud.google.com') {
      return parsed.pathname.includes('grounding-api-redirect');
    }
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    // Accept article URLs with query-param IDs (e.g. ?p=12345 or ?id=6789)
    if (parsed.search && parsed.search.length >= 4 && /[0-9a-zA-Z]{3,}/.test(parsed.search)) {
      return true;
    }
    // Reject bare homepages or top-level section roots like "/", "/arabic", "/news", "/ar"
    if (!cleanPath || cleanPath.length < 6) return false;
    const segments = cleanPath.split('/').filter(Boolean);
    if (segments.length === 1 && segments[0].length < 12 && !/\d/.test(segments[0])) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function cleanFragmentText(raw = ''): string {
  return stripHarakat(raw)
    .replace(/[«»"'`“”‘’()[\]{}]/g, ' ')
    .replace(/^[\s،؛؟.,:!…\-–—/|]+|[\s،؛؟.,:!…\-–—/|]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildMarkedSourceUrl(
  url = '',
  sentence = '',
  targetWord = '',
  extraForms = ''
): string {
  if (!url) return '';
  const baseUrl = url.split('#')[0];
  const rawSentence = sentence.replace(/\.\.\.$/, '').replace(/\s+/g, ' ').trim();
  if (!rawSentence) return url;

  const plainSentence = cleanFragmentText(rawSentence);
  const words = plainSentence.split(' ').filter(Boolean);
  if (words.length === 0) return url;

  const directives: string[] = [];
  let matchedCleanWord = '';

  const segments = highlightArabicSentence(rawSentence, targetWord, extraForms);
  const matchIdx = segments.findIndex((s) => s.match);
  if (matchIdx !== -1) {
    matchedCleanWord = cleanFragmentText(segments[matchIdx].text);
    const beforeWords = cleanFragmentText(
      segments
        .slice(0, matchIdx)
        .map((s) => s.text)
        .join('')
    )
      .split(' ')
      .filter(Boolean);
    const afterWords = cleanFragmentText(
      segments
        .slice(matchIdx + 1)
        .map((s) => s.text)
        .join('')
    )
      .split(' ')
      .filter(Boolean);

    const windowPhrase = [
      ...beforeWords.slice(-2),
      matchedCleanWord,
      ...afterWords.slice(0, 2),
    ]
      .filter(Boolean)
      .join(' ');

    if (windowPhrase) {
      directives.push(`text=${encodeTextFragmentPart(windowPhrase)}`);
    }
    if (matchedCleanWord && matchedCleanWord !== windowPhrase && matchedCleanWord.length >= 3) {
      directives.push(`text=${encodeTextFragmentPart(matchedCleanWord)}`);
    }
  }

  if (directives.length === 0) {
    if (words.length <= 7) {
      directives.push(`text=${encodeTextFragmentPart(plainSentence)}`);
    } else {
      const startPart = words.slice(0, 4).join(' ');
      const endPart = words.slice(-3).join(' ');
      directives.push(
        `text=${encodeTextFragmentPart(startPart)},${encodeTextFragmentPart(endPart)}`
      );
    }
    const fallbackWord = cleanFragmentText(targetWord);
    if (fallbackWord.length >= 3 && fallbackWord !== plainSentence) {
      directives.push(`text=${encodeTextFragmentPart(fallbackWord)}`);
    }
  }

  return directives.length > 0 ? `${baseUrl}#:~:${directives.join('&')}` : url;
}

export function maskArabicSentence(sentence = '', targetWord = '', extraForms = ''): string {
  const segments = highlightArabicSentence(sentence, targetWord, extraForms);
  return segments.map((seg) => (seg.match ? ' [ ... ] ' : seg.text)).join('');
}

export function getTodayDateKey(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatDateHeader(dateKey: string): {
  dayNum: string;
  monthName: string;
  year: number;
  dayName: string;
} {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  return {
    dayNum: String(d || 1).padStart(2, '0'),
    monthName: TURKISH_MONTHS[(m || 1) - 1] || '',
    year: y || new Date().getFullYear(),
    dayName: TURKISH_DAYS[dt.getDay()] || '',
  };
}

export function parseMeanings(raw?: string): string[] {
  if (!raw || typeof raw !== 'string') return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of raw.split(/\r?\n+/)) {
    const cleaned = line
      .trim()
      .replace(/^(?:[0-9\u0660-\u0669]+)\s*[.)-]\s*/, '')
      .trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

export function formatMeaningsForStorage(list: string[]): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const cleaned = String(item || '')
      .replace(/\r?\n+/g, ' ')
      .trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out.join('\n');
}

export function formatMeaningsInline(raw?: string): string {
  const parts = parseMeanings(raw);
  if (parts.length <= 1) return parts[0] || (raw || '').trim();
  const joined = parts.join(' ');
  const arCount = (joined.match(/[\u0600-\u06FF]/g) || []).length;
  const latinCount = (joined.match(/[a-zA-ZçğıöşüÇĞİÖŞÜ]/g) || []).length;
  return parts.join(arCount > latinCount ? ' ؛ ' : ' · ');
}

export function generateId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
