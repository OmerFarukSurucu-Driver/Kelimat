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
    // Reject bare homepages or top-level section roots like "/", "/arabic", "/news", "/ar"
    if (!cleanPath || cleanPath.length < 10) return false;
    const segments = cleanPath.split('/').filter(Boolean);
    if (segments.length === 1 && segments[0].length < 14 && !/\d/.test(segments[0])) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function buildMarkedSourceUrl(
  url = '',
  sentence = '',
  targetWord = '',
  extraForms = ''
): string {
  if (!url) return '';
  // Never append text fragments onto Google Grounding redirect URLs (keep redirect pristine)
  if (url.includes('vertexaisearch.cloud.google.com/grounding-api-redirect')) {
    return url;
  }
  const baseUrl = url.split('#')[0];
  const cleanSentence = sentence.replace(/\.\.\.$/, '').replace(/\s+/g, ' ').trim();
  if (!cleanSentence) return url;

  const words = cleanSentence.split(' ').filter(Boolean);
  if (words.length <= 7) {
    return `${baseUrl}#:~:text=${encodeTextFragmentPart(cleanSentence)}`;
  }

  const segments = highlightArabicSentence(cleanSentence, targetWord, extraForms);
  const matchIdx = segments.findIndex((s) => s.match);
  if (matchIdx !== -1) {
    const beforeWords = segments
      .slice(0, matchIdx)
      .map((s) => s.text)
      .join('')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    const matchedText = segments[matchIdx].text.trim();
    const afterWords = segments
      .slice(matchIdx + 1)
      .map((s) => s.text)
      .join('')
      .trim()
      .split(/\s+/)
      .filter(Boolean);

    const windowWords = [
      ...beforeWords.slice(-2),
      matchedText,
      ...afterWords.slice(0, 3),
    ].filter(Boolean);

    if (windowWords.length >= 2) {
      return `${baseUrl}#:~:text=${encodeTextFragmentPart(windowWords.join(' '))}`;
    }
  }

  const startPart = words.slice(0, 4).join(' ');
  const endPart = words.slice(-3).join(' ');
  return `${baseUrl}#:~:text=${encodeTextFragmentPart(startPart)},${encodeTextFragmentPart(endPart)}`;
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

export function generateId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
