import { Capacitor } from '@capacitor/core';
import { DOMAIN_TAGS, TYPE_TAGS } from '../constants/kelimat';
import {
  getTodayDateKey,
  isRealArticleUrl,
  stripHarakat,
} from '../utils/arabic';
import {
  buildStrictPressQueries,
  buildUnifiedLexiconPrompt,
  classifyArabicEntry,
  verifySentenceForEntry,
} from '../utils/lexiconEngine';

export interface EnrichedPressContext {
  sentence: string;
  source: string;
  category: string;
  date: string;
  url: string;
  note: string;
}

export interface PrepositionUsage {
  preposition: string;
  meaning: string;
}

export interface AIEnrichData {
  canonicalWord?: string;
  vocalizedWord?: string;
  originalInput?: string;
  meaning?: string;
  nuance?: string;
  typeTags?: string[];
  domainTags?: string[];
  morphology?: {
    root: string;
    forms: string;
    preposition: string;
  };
  prepositionUsages?: PrepositionUsage[];
  synonyms?: string[];
  antonyms?: string[];
  contexts: EnrichedPressContext[];
}

export interface AIQuotaInfo {
  date: string;
  used: number;
  dailyLimit: number;
  remaining: number;
  limitReached: boolean;
}

export interface AIEnrichResponse {
  mode: 'gemini-grounded' | 'press-live-fallback';
  quota?: AIQuotaInfo;
  warning?: string;
  data: AIEnrichData;
}

export interface ArticleReaderResponse {
  title: string;
  source: string;
  url: string;
  paragraphs: string[];
}

const API_KEY_STORAGE = 'kelimat_gemini_api_key';
const MODEL_STORAGE = 'kelimat_gemini_model';
const AUTO_ENRICH_STORAGE = 'kelimat_auto_enrich_on_save';
const API_BASE_STORAGE = 'kelimat_api_base_url';
const CLIENT_QUOTA_STORAGE = 'kelimat_client_ai_quota_v1';
const DAILY_AI_WORD_LIMIT = 100;

export const GEMINI_MODEL_OPTIONS = [
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (Önerilen — En Yüksek Doğruluk)' },
  { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite (Hızlı & Ekonomik)' },
] as const;

const CLIENT_MODELS_CACHE_STORAGE = 'kelimat_client_flash_models_v1';
const CLIENT_WORKING_MODEL_STORAGE = 'kelimat_client_working_model_v1';
const CLIENT_DISCOVERY_TTL_MS = 24 * 60 * 60 * 1000;

function isRetiredOrUnsupportedClientFlash(modelName: string): boolean {
  const m = modelName.toLowerCase();
  if (/^gemini-(?:1\.|2\.0)(?:-|$)/.test(m)) return true;
  if (/audio|tts|image|vision|live|embedding|thinking-exp|computer-use|robotics|customtools/i.test(m)) {
    return true;
  }
  return false;
}

function compareClientFlashModels(a: string, b: string): number {
  const parse = (name: string) => {
    const m = name.toLowerCase().match(/^gemini-(\d+)(?:\.(\d+))?/);
    const major = m ? Number(m[1]) : 0;
    const minor = m && m[2] !== undefined ? Number(m[2]) : 0;
    const isLite = /lite/i.test(name) ? 1 : 0;
    const isPreview = /preview|exp|-\d{2}-\d{2}|-\d{3}$/i.test(name) ? 1 : 0;
    const isRollingLatest = /latest$/i.test(name) ? 1 : 0;
    return { major, minor, isLite, isPreview, isRollingLatest };
  };
  const pa = parse(a);
  const pb = parse(b);
  if (pa.isPreview !== pb.isPreview) return pa.isPreview - pb.isPreview;
  if (pa.isRollingLatest !== pb.isRollingLatest) return pa.isRollingLatest - pb.isRollingLatest;
  if (pb.major !== pa.major) return pb.major - pa.major;
  if (pb.minor !== pa.minor) return pb.minor - pa.minor;
  if (pa.isLite !== pb.isLite) return pa.isLite - pb.isLite;
  return b.localeCompare(a);
}

function getSavedWorkingModel(keyHash: string): string {
  try {
    const raw = localStorage.getItem(CLIENT_WORKING_MODEL_STORAGE);
    if (!raw) return '';
    const parsed = JSON.parse(raw) as { keyHash?: string; model?: string };
    if (
      parsed.keyHash === keyHash &&
      parsed.model &&
      !isRetiredOrUnsupportedClientFlash(parsed.model)
    ) {
      return parsed.model;
    }
  } catch {
    // ignore storage errors
  }
  return '';
}

function saveWorkingModel(keyHash: string, model: string): void {
  try {
    localStorage.setItem(CLIENT_WORKING_MODEL_STORAGE, JSON.stringify({ keyHash, model }));
  } catch {
    // ignore storage errors
  }
}

function clearSavedWorkingModel(): void {
  try {
    localStorage.removeItem(CLIENT_WORKING_MODEL_STORAGE);
  } catch {
    // ignore
  }
}

export function getSavedGeminiModel(): string {
  try {
    const saved = localStorage.getItem(MODEL_STORAGE);
    if (saved && GEMINI_MODEL_OPTIONS.some((m) => m.id === saved)) return saved;
  } catch {
    // ignore storage errors
  }
  return 'gemini-2.5-flash';
}

export function saveGeminiModel(model: string): void {
  try {
    if (GEMINI_MODEL_OPTIONS.some((m) => m.id === model)) {
      localStorage.setItem(MODEL_STORAGE, model);
    }
  } catch {
    // ignore storage errors
  }
}

/**
 * Merges newly inferred semantic domain tags (Basın, Siyaset, Ekonomi, etc.)
 * while ALWAYS preserving existing curriculum/unit tags (1. Ünite, Okuma, Tabirler, etc.).
 */
export function mergeDomainTagsPreservingCurriculum(
  existingTags: string[] = [],
  incomingAiTags?: string[]
): string[] {
  const standardDomainSet = new Set<string>(DOMAIN_TAGS);
  const curriculumTags = existingTags.filter((t) => !standardDomainSet.has(t));
  const aiDomains = Array.isArray(incomingAiTags)
    ? incomingAiTags.filter((t) => standardDomainSet.has(t))
    : existingTags.filter((t) => standardDomainSet.has(t));
  return Array.from(new Set([...curriculumTags, ...aiDomains]));
}

function sanitizeApiKey(raw: string): string {
  return raw
    .replace(/[\u200B-\u200D\uFEFF\r\n\t\s]+/g, '')
    .replace(/^["'`]+|["'`]+$/g, '')
    .trim();
}

function buildDirectGeminiRequest(
  apiKey: string,
  modelId: string,
  provider: 'aistudio' | 'vertex' = 'aistudio'
): {
  url: string;
  headers: Record<string, string>;
} {
  const cleanKey = sanitizeApiKey(apiKey);
  if (provider === 'vertex') {
    return {
      url: `https://aiplatform.googleapis.com/v1/publishers/google/models/${modelId}:generateContent`,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cleanKey },
    };
  }
  return {
    url: `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent`,
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cleanKey },
  };
}

let clientModelsMemCache: { keyHash: string; models: string[]; expiresAt: number } | null = null;

async function discoverClientFlashModels(
  apiKey: string,
  preferred?: string,
  forceRefresh = false
): Promise<string[]> {
  const cleanKey = sanitizeApiKey(apiKey);
  const keyHash = cleanKey.slice(-12);
  const lastWorking = getSavedWorkingModel(keyHash);
  const cleanPreferred =
    preferred && preferred.trim() && !isRetiredOrUnsupportedClientFlash(preferred.trim())
      ? preferred.trim()
      : '';

  const buildOrdered = (discovered: string[]): string[] => {
    const ordered: string[] = [];
    if (lastWorking && discovered.includes(lastWorking)) ordered.push(lastWorking);
    if (cleanPreferred && discovered.includes(cleanPreferred) && !ordered.includes(cleanPreferred)) {
      ordered.push(cleanPreferred);
    }
    for (const m of discovered) {
      if (!ordered.includes(m)) ordered.push(m);
    }
    return ordered.slice(0, 4);
  };

  const fallbackChain = Array.from(
    new Set([lastWorking, cleanPreferred, 'gemini-2.5-flash', 'gemini-2.5-flash-lite'].filter(Boolean))
  );

  if (!forceRefresh) {
    if (
      clientModelsMemCache &&
      clientModelsMemCache.keyHash === keyHash &&
      Date.now() < clientModelsMemCache.expiresAt &&
      clientModelsMemCache.models.length > 0
    ) {
      return buildOrdered(clientModelsMemCache.models);
    }
    try {
      const raw = localStorage.getItem(CLIENT_MODELS_CACHE_STORAGE);
      if (raw) {
        const parsed = JSON.parse(raw) as { keyHash?: string; models?: string[]; expiresAt?: number };
        if (
          parsed.keyHash === keyHash &&
          typeof parsed.expiresAt === 'number' &&
          Date.now() < parsed.expiresAt &&
          Array.isArray(parsed.models) &&
          parsed.models.length > 0
        ) {
          const valid = parsed.models.filter((m) => !isRetiredOrUnsupportedClientFlash(m));
          if (valid.length > 0) {
            clientModelsMemCache = { keyHash, models: valid, expiresAt: parsed.expiresAt };
            return buildOrdered(valid);
          }
        }
      }
    } catch {
      // ignore storage errors
    }
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4000);
  try {
    const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
      headers: { 'x-goog-api-key': cleanKey },
      signal: ctrl.signal,
    });
    if (!resp.ok) return fallbackChain;
    const json = await resp.json();
    const live: string[] = (Array.isArray(json?.models) ? json.models : [])
      .filter(
        (m: any) =>
          typeof m?.name === 'string' &&
          Array.isArray(m?.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes('generateContent')
      )
      .map((m: any) => String(m.name).replace(/^models\//, ''))
      .filter((name: string) => /^gemini-.*flash/i.test(name) && !isRetiredOrUnsupportedClientFlash(name))
      .sort(compareClientFlashModels);

    const uniqueLive = Array.from(new Set(live));
    if (uniqueLive.length > 0) {
      const entry = { keyHash, models: uniqueLive, expiresAt: Date.now() + CLIENT_DISCOVERY_TTL_MS };
      clientModelsMemCache = entry;
      try {
        localStorage.setItem(CLIENT_MODELS_CACHE_STORAGE, JSON.stringify(entry));
      } catch {
        // ignore storage quota errors
      }
      return buildOrdered(uniqueLive);
    }
    return fallbackChain;
  } catch {
    return fallbackChain;
  } finally {
    clearTimeout(timer);
  }
}

export async function testGeminiConnection(
  apiKey: string,
  model?: string
): Promise<{ ok: boolean; model?: string; error?: string }> {
  const trimmedKey = sanitizeApiKey(apiKey);
  const targetModel = model || getSavedGeminiModel();
  if (!trimmedKey) {
    return { ok: false, error: 'Lütfen önce bir Gemini API anahtarı yapıştırın.' };
  }

  const endpoint = resolveApiUrl('/api/ai-test');
  if (endpoint) {
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: trimmedKey, model: targetModel }),
      });
      if (resp.status !== 404 && resp.status !== 405) {
        return (await resp.json()) as { ok: boolean; model?: string; error?: string };
      }
    } catch {
      // Fall through to direct browser test
    }
  }

  // Direct mobile / static GitHub Pages test (with live multi-model fallback)
  const modelsToTry = await discoverClientFlashModels(trimmedKey, targetModel);
  const providersToTry: Array<'aistudio' | 'vertex'> = trimmedKey.startsWith('AQ.')
    ? ['aistudio', 'vertex']
    : ['aistudio'];
  let firstError = '';
  let sawRateLimit = false;

  outerTest: for (const provider of providersToTry) {
    if (provider === 'vertex' && sawRateLimit) break;
    for (const modelId of modelsToTry) {
      try {
        const reqInfo = buildDirectGeminiRequest(trimmedKey, modelId, provider);
        const resp = await fetch(reqInfo.url, {
          method: 'POST',
          headers: reqInfo.headers,
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: 'OK' }] }],
            generationConfig: { maxOutputTokens: 8, temperature: 0 },
          }),
        });
        if (resp.ok) {
          return {
            ok: true,
            model:
              provider === 'vertex'
                ? `Vertex AI Express (${modelId})`
                : `Google AI Studio (${modelId})`,
          };
        }
        const txt = await resp.text();
        let gMsg = '';
        try {
          gMsg = String(JSON.parse(txt)?.error?.message || '').trim();
        } catch {
          gMsg = '';
        }
        if (resp.status === 400 && txt.includes('API_KEY_INVALID')) {
          if (!firstError) {
            firstError = 'API anahtarı geçersiz. Google AI Studio’daki aktif anahtarı eksiksiz kopyalayıp tekrar deneyin.';
          }
          continue outerTest;
        }
        if (resp.status === 401) {
          if (!firstError) {
            firstError =
              'API anahtarı geçersiz (401). Göz simgesinden anahtarın tam yapıştığını (boşluk/tırnak olmadığını) ve Google AI Studio’da hâlâ aktif olduğunu kontrol edin.';
          }
          continue outerTest;
        }
        if (resp.status === 403) {
          if (!firstError) {
            firstError = `Erişim reddedildi (403)${gMsg ? `: ${gMsg}` : '.'}`;
          }
          continue outerTest;
        }
        if (resp.status === 429) {
          sawRateLimit = true;
          firstError = 'Ücretsiz dakikalık/günlük hız sınırı dolu (429). 15–30 sn bekleyip tekrar deneyin.';
          continue;
        }
        if (!firstError) {
          firstError = `Bağlantı hatası (${resp.status})${gMsg ? `: ${gMsg}` : '.'}`;
        }
      } catch (err: unknown) {
        if (!firstError) {
          firstError = err instanceof Error ? err.message : 'Bağlantı kurulamadı.';
        }
      }
    }
  }
  return { ok: false, error: firstError || 'Bağlantı kurulamadı.' };
}

export function getSavedGeminiKey(): string {
  try {
    return sanitizeApiKey(localStorage.getItem(API_KEY_STORAGE) || '');
  } catch {
    return '';
  }
}

export function saveGeminiKey(key: string): void {
  try {
    const trimmed = sanitizeApiKey(key);
    if (trimmed) localStorage.setItem(API_KEY_STORAGE, trimmed);
    else localStorage.removeItem(API_KEY_STORAGE);
  } catch {
    // ignore storage errors
  }
}

export function getAutoEnrichPref(): boolean {
  try {
    const val = localStorage.getItem(AUTO_ENRICH_STORAGE);
    return val === null ? true : val === 'true';
  } catch {
    return true;
  }
}

export function setAutoEnrichPref(enabled: boolean): void {
  try {
    localStorage.setItem(AUTO_ENRICH_STORAGE, enabled ? 'true' : 'false');
  } catch {
    // ignore storage errors
  }
}

export function getApiBaseUrl(): string {
  try {
    return (localStorage.getItem(API_BASE_STORAGE) || '').trim().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function saveApiBaseUrl(url: string): void {
  try {
    const cleaned = url.trim().replace(/\/+$/, '');
    if (cleaned) localStorage.setItem(API_BASE_STORAGE, cleaned);
    else localStorage.removeItem(API_BASE_STORAGE);
  } catch {
    // ignore storage errors
  }
}

function getClientDailyQuota(): AIQuotaInfo {
  const today = getTodayDateKey();
  let used = 0;
  try {
    const raw = localStorage.getItem(CLIENT_QUOTA_STORAGE);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.date === today && typeof parsed.used === 'number') {
        used = Math.max(0, Math.floor(parsed.used));
      }
    }
  } catch {
    // ignore corrupt quota
  }
  const remaining = Math.max(0, DAILY_AI_WORD_LIMIT - used);
  return {
    date: today,
    used,
    dailyLimit: DAILY_AI_WORD_LIMIT,
    remaining,
    limitReached: remaining <= 0,
  };
}

function incrementClientDailyQuota(): AIQuotaInfo {
  const curr = getClientDailyQuota();
  const nextUsed = curr.used + 1;
  try {
    localStorage.setItem(
      CLIENT_QUOTA_STORAGE,
      JSON.stringify({ date: curr.date, used: nextUsed })
    );
  } catch {
    // ignore storage error
  }
  const remaining = Math.max(0, DAILY_AI_WORD_LIMIT - nextUsed);
  return {
    date: curr.date,
    used: nextUsed,
    dailyLimit: DAILY_AI_WORD_LIMIT,
    remaining,
    limitReached: remaining <= 0,
  };
}

export function hasArticleReaderBackend(): boolean {
  return resolveApiUrl('/api/article-reader') !== null;
}

function resolveApiUrl(pathname: string): string | null {
  const customBase = getApiBaseUrl();
  if (customBase) return `${customBase}${pathname}`;
  // Native Capacitor APK & static hosts (GitHub Pages) have no local /api/* proxy
  if (Capacitor.isNativePlatform()) return null;
  if (typeof window !== 'undefined' && window.location.hostname.endsWith('.github.io')) {
    return null;
  }
  return pathname;
}

function tryParseClientJsonCandidate(raw: string): Record<string, unknown> | null {
  const cleaned = raw.trim();
  if (!cleaned) return null;
  try {
    const obj = JSON.parse(cleaned);
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? (obj as Record<string, unknown>) : null;
  } catch {
    try {
      const repaired = cleaned.replace(/,\s*([}\]])/g, '$1');
      const obj = JSON.parse(repaired);
      return obj && typeof obj === 'object' && !Array.isArray(obj) ? (obj as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
}

function extractJsonBlock(text: string): Record<string, unknown> | null {
  const fencedMatches = Array.from(text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi));
  for (let i = fencedMatches.length - 1; i >= 0; i--) {
    const block = fencedMatches[i][1].trim();
    const s = block.indexOf('{');
    const e = block.lastIndexOf('}');
    if (s !== -1 && e > s) {
      const parsed = tryParseClientJsonCandidate(block.slice(s, e + 1));
      if (parsed) return parsed;
    }
  }
  const trimmed = text.trim();
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start !== -1 && end > start) {
    const parsed = tryParseClientJsonCandidate(trimmed.slice(start, end + 1));
    if (parsed) return parsed;
  }
  if (end !== -1) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = end; i >= 0; i--) {
      const ch = trimmed[i];
      if (inString) {
        if (ch === '"' && !escaped) inString = false;
        escaped = ch === '\\' ? !escaped : false;
        continue;
      }
      if (ch === '"') {
        inString = true;
        escaped = false;
      } else if (ch === '}') {
        depth++;
      } else if (ch === '{') {
        depth--;
        if (depth === 0) {
          const parsed = tryParseClientJsonCandidate(trimmed.slice(i, end + 1));
          if (parsed) return parsed;
          break;
        }
      }
    }
  }
  return null;
}

function extractClientCandidateText(candidate: any): string {
  const parts: Array<{ thought?: boolean; text?: string }> = Array.isArray(candidate?.content?.parts)
    ? candidate.content.parts
    : [];
  const nonThought = parts
    .filter((p) => !p?.thought && typeof p?.text === 'string')
    .map((p) => p.text || '')
    .join('\n')
    .trim();
  if (nonThought) return nonThought;
  return parts
    .filter((p) => typeof p?.text === 'string')
    .map((p) => p.text || '')
    .join('\n')
    .trim();
}

function resolveClientSourceName(rawUrl: string): string {
  try {
    const host = new URL(rawUrl).hostname.replace(/^www\./, '').toLowerCase();
    const known: Record<string, string> = {
      'aljazeera.net': 'El-Cezire',
      'aawsat.com': "Şarku'l-Evsat",
      'alaraby.co.uk': 'El-Arabi el-Cedid',
      'bbc.com': 'BBC Arabic',
      'skynewsarabia.com': 'Sky News Arabia',
      'france24.com': 'France 24 Arabic',
      'arabic.rt.com': 'RT Arabic',
      'alquds.co.uk': 'El-Kuds el-Arabi',
      'alarabiya.net': 'El-Arabiye',
      'asharq.com': 'Eş-Şark News',
      'independentarabia.com': 'Independent Arabia',
      'alhurra.com': 'El-Hurra',
      'dw.com': 'DW Arabic',
      'almajalla.com': 'El-Mecelle',
      'aldohamagazine.com': 'El-Doha',
      'youm7.com': 'El-Yevm es-Sabi',
      'almasryalyoum.com': 'El-Mısri el-Yevm',
      'okaz.com.sa': 'Ukaz',
      'alkhaleej.ae': 'El-Halic',
      'albayan.ae': 'El-Beyan',
      'raya.com': 'Er-Raye',
      'msn.com': 'MSN Arapça',
      'kurdistan24.net': 'Kurdistan 24',
    };
    for (const [domain, name] of Object.entries(known)) {
      if (host === domain || host.endsWith(`.${domain}`)) return name;
    }
    return host;
  } catch {
    return 'Arap Basını';
  }
}

function formatRssDateTR(rawDate?: string): string {
  if (!rawDate) return '';
  const dt = new Date(rawDate.replace(' ', 'T'));
  if (Number.isNaN(dt.getTime())) return '';
  const d = String(dt.getDate()).padStart(2, '0');
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  return `${d}.${m}.${dt.getFullYear()}`;
}

function cleanHtmlToArabicText(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&amp;/gi, '&')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Fetches REAL live Arabic newspaper sentences directly in the browser (works on GitHub Pages & APK!)
 * using CORS-enabled Bing News Arabic RSS + Google News Arabic RSS via rss2json.
 * Uses the unified lexicon engine so Mesel / Kalıp / Tabir entries are NEVER reduced to a lone verb!
 */
async function fetchLiveArabicPressFromBrowser(
  word: string,
  forms = '',
  typeTags: string[] = []
): Promise<EnrichedPressContext[]> {
  const { queries } = buildStrictPressQueries(word, forms, typeTags);
  if (queries.length === 0) return [];

  const rssUrls: string[] = [];
  for (const q of queries.slice(0, 2)) {
    rssUrls.push(`https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss&setlang=ar`);
  }
  rssUrls.push(
    `https://news.google.com/rss/search?q=${encodeURIComponent(queries[0])}&hl=ar&gl=EG&ceid=EG:ar`
  );

  const results: EnrichedPressContext[] = [];
  const seenUrls = new Set<string>();
  const seenSentences = new Set<string>();

  await Promise.all(
    rssUrls.map(async (rssUrl) => {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 5500);
        const resp = await fetch(
          `https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(rssUrl)}`,
          { signal: ctrl.signal }
        );
        clearTimeout(timer);
        if (!resp.ok) return;
        const json = await resp.json();
        if (json?.status !== 'ok' || !Array.isArray(json?.items)) return;

        for (const item of json.items) {
          if (results.length >= 3) break;

          // Unwrap Bing redirect URL to get the direct real newspaper article URL
          let realUrl = String(item?.link || '').trim();
          try {
            const parsedLink = new URL(realUrl);
            const unwrapped = parsedLink.searchParams.get('url');
            if (unwrapped && unwrapped.startsWith('http')) realUrl = unwrapped;
          } catch {
            // keep original link
          }
          if (!isRealArticleUrl(realUrl) || seenUrls.has(realUrl)) continue;

          const descText = cleanHtmlToArabicText(String(item?.description || ''));
          const titleText = cleanHtmlToArabicText(String(item?.title || ''));
          const combinedCandidates: string[] = [];

          // Prefer full Arabic sentences from the article excerpt/description first
          if (descText.length >= 25) {
            const splitSentences = descText
              .split(/(?<=[.!؟。])\s+/)
              .map((s) => s.replace(/\.{3,}$|…$/, '').trim())
              .filter((s) => s.length >= 25 && (s.match(/[\u0600-\u06FF]/g) || []).length >= 12);
            combinedCandidates.push(...splitSentences);
            if (splitSentences.length === 0) {
              combinedCandidates.push(descText.replace(/\.{3,}$|…$/, '').trim());
            }
          }
          if (titleText.length >= 20) {
            combinedCandidates.push(titleText);
          }

          let matchedSentence = '';
          for (const cand of combinedCandidates) {
            if (cand.length > 340) continue;
            if (verifySentenceForEntry(cand, word, forms, typeTags)) {
              matchedSentence = cand;
              break;
            }
          }
          if (!matchedSentence) continue;

          const dedupeKey = stripHarakat(matchedSentence).slice(0, 40);
          if (seenSentences.has(dedupeKey)) continue;

          seenUrls.add(realUrl);
          seenSentences.add(dedupeKey);

          results.push({
            sentence: matchedSentence,
            source: resolveClientSourceName(realUrl),
            category: '',
            date: formatRssDateTR(item?.pubDate),
            url: realUrl,
            note: 'Güncel Arap basınından canlı çekilen doğrulanmış haber cümlesi.',
          });
        }
      } catch {
        // Ignore individual RSS timeout
      }
    })
  );

  return results.slice(0, 3);
}

let cachedClientWorkingModel = '';

function resolveDomainLabel(domainOrTitle: string): string {
  const clean = domainOrTitle.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];
  const known: Record<string, string> = {
    'aljazeera.net': 'El-Cezire',
    'aawsat.com': "Şarku'l-Evsat",
    'alaraby.co.uk': 'El-Arabi el-Cedid',
    'bbc.com': 'BBC Arabic',
    'skynewsarabia.com': 'Sky News Arabia',
    'france24.com': 'France 24 Arabic',
    'arabic.rt.com': 'RT Arabic',
    'alquds.co.uk': 'El-Kuds el-Arabi',
    'alarabiya.net': 'El-Arabiye',
    'asharq.com': 'Eş-Şark News',
    'independentarabia.com': 'Independent Arabia',
    'alhurra.com': 'El-Hurra',
    'dw.com': 'DW Arabic',
    'almajalla.com': 'El-Mecelle',
    'aldohamagazine.com': 'El-Doha',
    'youm7.com': 'El-Yevm es-Sabi',
    'almasryalyoum.com': 'El-Mısri el-Yevm',
    'okaz.com.sa': 'Ukaz',
    'alkhaleej.ae': 'El-Halic',
    'albayan.ae': 'El-Beyan',
    'raya.com': 'Er-Raye',
    'cnn.com': 'CNN Arabic',
    'arabic.cnn.com': 'CNN Arabic',
    'reuters.com': 'Reuters Arabic',
    'aa.com.tr': 'Anadolu Ajansı',
  };
  for (const [d, name] of Object.entries(known)) {
    if (clean === d || clean.endsWith(`.${d}`)) return name;
  }
  return '';
}

/**
 * Direct API-FIRST Gemini + Google Search Grounding pipeline for GitHub Pages / mobile APK.
 * ZERO slow RSS/rss2json scraping when an API key is configured — 1 single fast Gemini call (~2-4s)!
 */
async function directMobileGeminiEnrich(params: {
  word: string;
  meaning?: string;
  forms?: string;
  typeTags?: string[];
  domains?: string[];
  onlyContexts?: boolean;
  forceRefresh?: boolean;
  uiLang?: 'tr' | 'en' | 'ar';
}): Promise<AIEnrichResponse> {
  const apiKey = getSavedGeminiKey();
  const quotaBefore = getClientDailyQuota();

  const MULTI_WORD_HINT_TAGS = new Set(['Mesel', 'Kalıp', 'Tabir', 'Eşdizim', 'Dua / Nezaket']);
  const inputTags = params.forceRefresh
    ? (params.typeTags || []).filter((t) => MULTI_WORD_HINT_TAGS.has(t))
    : params.typeTags || [];
  const classification = classifyArabicEntry(params.word, inputTags);
  const entryKind = classification.kind;
  const isDua = entryKind === 'dua';

  // Only fall back to browser RSS when user has NO Gemini API key at all
  if (!apiKey) {
    const preFetchedPress = isDua
      ? []
      : await fetchLiveArabicPressFromBrowser(
          params.word,
          entryKind === 'single' ? params.forms || '' : '',
          inputTags
        );
    return {
      mode: 'press-live-fallback',
      quota: quotaBefore,
      warning:
        preFetchedPress.length > 0
          ? 'Güncel Arap basınından canlı örnekler çekildi. Hızlı tam tahlil için Ayarlar’dan ücretsiz Gemini API anahtarı ekleyebilirsiniz.'
          : 'Güncel basında bu ifade için eşleşme bulunamadı. Hızlı canlı basın araması ve tam tahlil için Ayarlar’dan ücretsiz Gemini API anahtarı girin.',
      data: { contexts: preFetchedPress },
    };
  }

  if (quotaBefore.limitReached) {
    return {
      mode: 'press-live-fallback',
      quota: quotaBefore,
      warning: `Günlük ${DAILY_AI_WORD_LIMIT} kelimelik tahlil kotası doldu (${quotaBefore.used}/${DAILY_AI_WORD_LIMIT}).`,
      data: { contexts: [] },
    };
  }

  const preferredDomains = (params.domains || [])
    .filter((d) => d && !d.includes('youglish') && !d.includes('reverso'))
    .slice(0, 6);

  const needSearch = !isDua;
  const prompt = buildUnifiedLexiconPrompt({
    word: params.word,
    meaning: params.meaning,
    forms: entryKind === 'single' && !params.forceRefresh ? params.forms : '',
    classification,
    preferredDomains,
    preFetchedContexts: [],
    allowedTypeTags: TYPE_TAGS,
    allowWebSearch: needSearch,
    reanalyze: Boolean(params.forceRefresh),
    uiLang: params.uiLang || 'tr',
  });

  // Discover live Flash models ONCE per 24h (0ms cached on repeat clicks — automatically finds gemini-3.8-flash, gemini-2.5-flash, etc.)
  const keyHash = sanitizeApiKey(apiKey).slice(-12);
  let modelsToTry = await discoverClientFlashModels(apiKey);
  const providersToTry: Array<'aistudio' | 'vertex'> = apiKey.trim().startsWith('AQ.')
    ? ['aistudio', 'vertex']
    : ['aistudio'];

  const postGemini = async (
    provider: 'aistudio' | 'vertex',
    modelId: string,
    useSearch: boolean,
    promptText: string,
    disableThinkingConfig = false
  ) => {
    const mobileGenConfig: Record<string, unknown> = {
      temperature: 0.15,
      maxOutputTokens: 4096,
    };
    if (!disableThinkingConfig) {
      if (/^gemini-2\.5-flash(?!-lite)/i.test(modelId)) {
        mobileGenConfig.thinkingConfig = { thinkingBudget: 0 };
      } else if (/^gemini-[3-9]/i.test(modelId)) {
        mobileGenConfig.thinkingConfig = { thinkingLevel: 'MINIMAL' };
      }
    }
    if (!useSearch) {
      mobileGenConfig.responseMimeType = 'application/json';
    }
    const mobilePayload: Record<string, unknown> = {
      contents: [{ role: 'user', parts: [{ text: promptText }] }],
      generationConfig: mobileGenConfig,
    };
    if (useSearch) {
      mobilePayload.tools = [{ google_search: {} }];
    }
    const reqInfo = buildDirectGeminiRequest(apiKey, modelId, provider);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), useSearch ? 25000 : 16000);
    try {
      return await fetch(reqInfo.url, {
        method: 'POST',
        headers: reqInfo.headers,
        body: JSON.stringify(mobilePayload),
        signal: ctrl.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  };

  let resp: Response | null = null;
  let usedSearchGrounding = false;
  const recordedErrors: Array<{ priority: number; message: string }> = [];
  const deadModels = new Set<string>();
  const deadProviders = new Set<'aistudio' | 'vertex'>();

  const recordClientError = (priority: number, message: string) => {
    if (!recordedErrors.some((e) => e.message === message)) {
      recordedErrors.push({ priority, message });
    }
  };

  const runClientPass = async (useSearch: boolean, promptText: string): Promise<Response | null> => {
    let sawRateLimit = false;
    outerLoop: for (const provider of providersToTry) {
      if (deadProviders.has(provider)) continue;
      if (provider === 'vertex' && sawRateLimit) break;
      const pName = provider === 'vertex' ? 'Vertex AI' : 'Google AI Studio';

      for (const modelId of modelsToTry) {
        if (deadModels.has(`${provider}:${modelId}`)) continue;
        try {
          let attempt = await postGemini(provider, modelId, useSearch, promptText, false);
          if (attempt.status === 400) {
            const txt = await attempt.text();
            if (/thinking/i.test(txt)) {
              attempt = await postGemini(provider, modelId, useSearch, promptText, true);
            } else {
              let gMsg = '';
              try {
                gMsg = String(JSON.parse(txt)?.error?.message || '').trim();
              } catch {
                gMsg = txt.slice(0, 140);
              }
              if (txt.includes('API_KEY_INVALID') || /api key/i.test(gMsg)) {
                deadProviders.add(provider);
                recordClientError(1, 'API anahtarı geçersiz (400). Ayarlar’daki göz simgesinden anahtarı kontrol edin.');
                continue outerLoop;
              }
              recordClientError(3, `${pName}/${modelId} (400): ${gMsg}`);
              continue;
            }
          }

          if (attempt.ok) {
            usedSearchGrounding = useSearch;
            cachedClientWorkingModel = modelId;
            saveWorkingModel(keyHash, modelId);
            return attempt;
          }

          const errTxt = await attempt.text();
          let gMsg = '';
          try {
            gMsg = String(JSON.parse(errTxt)?.error?.message || '').trim();
          } catch {
            gMsg = errTxt.slice(0, 140);
          }
          if (attempt.status === 400 && (errTxt.includes('API_KEY_INVALID') || /api key/i.test(gMsg))) {
            deadProviders.add(provider);
            recordClientError(1, 'API anahtarı geçersiz (400). Ayarlar’daki göz simgesinden anahtarı kontrol edin.');
            continue outerLoop;
          }
          if (attempt.status === 401 || attempt.status === 403) {
            deadProviders.add(provider);
            recordClientError(
              1,
              attempt.status === 401
                ? 'API anahtarı geçersiz (401). Ayarlar’daki göz simgesinden anahtarı kontrol edin.'
                : `${pName} (403): ${gMsg || 'Yetkilendirme hatası.'}`
            );
            continue outerLoop;
          }
          if (attempt.status === 429) {
            sawRateLimit = true;
            recordClientError(2, `${pName}/${modelId} (429): Ücretsiz dakikalık/günlük hız sınırı dolu. 15–30 sn bekleyip tekrar deneyin.`);
            continue;
          }
          if (attempt.status === 404) {
            deadModels.add(`${provider}:${modelId}`);
            if (cachedClientWorkingModel === modelId) {
              cachedClientWorkingModel = '';
              clearSavedWorkingModel();
            }
            recordClientError(4, `${pName}/${modelId} (404): ${gMsg || 'Model bulunamadı.'}`);
            continue;
          }
          recordClientError(3, `${pName}/${modelId} (${attempt.status}): ${gMsg}`);
        } catch (err: any) {
          recordClientError(3, `${pName}/${modelId}: ${err?.name === 'AbortError' ? 'zaman aşımı' : 'ağ hatası'}`);
        }
      }
    }
    return null;
  };

  // PASS 1: Try Google Search Grounding across live Flash models FIRST (so real Arabic media ALWAYS wins!)
  if (needSearch) {
    resp = await runClientPass(true, prompt);
    if (!resp && deadModels.size >= modelsToTry.length && deadProviders.size < providersToTry.length) {
      const refreshed = await discoverClientFlashModels(apiKey, undefined, true);
      const brandNew = refreshed.filter((m) => !modelsToTry.includes(m));
      if (brandNew.length > 0) {
        modelsToTry = brandNew;
        resp = await runClientPass(true, prompt);
      }
    }
  }

  // PASS 2: Only if Dua OR every Flash model rejected/exhausted google_search -> 1 fast searchless call
  if (!resp && deadProviders.size < providersToTry.length) {
    const noSearchPrompt = isDua
      ? prompt
      : `${prompt}\n\nÖNEMLİ EK KURAL: Şu an canlı web araması kapalıdır. ASLA uydurma haber linki veya gazete ana sayfası URL'si yazma! Tüm örneklerde "url": "" bırak; edebi/kitap/Fusha örnekler üretip "source" alanına "Edebiyat Kitabı", "Hikâye / Hitabet", "İktisat Kitabı", "Hukuk Kitabı" veya "Fusha Kullanım" yaz.`;
    resp = await runClientPass(false, noSearchPrompt);
  }

  if (!resp) {
    recordedErrors.sort((a, b) => a.priority - b.priority);
    const summary = recordedErrors.slice(0, 2).map((e) => e.message).join(' | ');
    throw new Error(summary || `Modeller yanıt vermedi (${modelsToTry.join(', ')})`);
  }

  const rawJson = await resp.json();
  const quotaAfter = incrementClientDailyQuota();
  const candidate = rawJson?.candidates?.[0];
  const rawText = extractClientCandidateText(candidate);
  const parsed = extractJsonBlock(rawText);
  if (!parsed) throw new Error('Tahlil yanıtı çözümlenemedi.');

  let canonicalWord = String(parsed.canonicalWord || '').trim() || params.word;
  if (classification.isMultiWord && canonicalWord.split(/\s+/).filter(Boolean).length < 2) {
    canonicalWord = params.word;
  }
  const formsStr =
    entryKind === 'single' ? String((parsed.morphology as any)?.forms || '').trim() : '';

  const groundingChunks: Array<{ uri: string; title: string; label: string }> = usedSearchGrounding
    ? (candidate?.groundingMetadata?.groundingChunks || [])
        .map((ch: any) => {
          const uri = typeof ch?.web?.uri === 'string' ? ch.web.uri.trim() : '';
          const title = typeof ch?.web?.title === 'string' ? ch.web.title.trim() : '';
          const label = resolveDomainLabel(title) || resolveClientSourceName(uri) || title;
          return { uri, title, label };
        })
        .filter((ch: { uri: string }) => isRealArticleUrl(ch.uri))
    : [];

  const validTypeSet = new Set<string>(TYPE_TAGS);
  const validDomainSet = new Set<string>(DOMAIN_TAGS);

  const rawAiContexts = Array.isArray(parsed.contexts) ? parsed.contexts : [];
  let filteredAiContexts = rawAiContexts.filter((c: any) => {
    if (!c?.sentence || typeof c.sentence !== 'string' || c.sentence.trim().length < 10) return false;
    return (
      verifySentenceForEntry(c.sentence, canonicalWord, formsStr, inputTags) ||
      verifySentenceForEntry(c.sentence, params.word, formsStr, inputTags)
    );
  });

  if (filteredAiContexts.length === 0 && rawAiContexts.length > 0) {
    filteredAiContexts = rawAiContexts.filter(
      (c: any) =>
        c &&
        typeof c.sentence === 'string' &&
        (c.sentence.match(/[\u0600-\u06FF]/g) || []).length >= 10
    );
  }

  const usedChunkIdx = new Set<number>();
  const aiContexts: EnrichedPressContext[] = filteredAiContexts.map((c: any) => {
    let sourceLabel = String(c.source || '').replace(/\s*\(YZ\)\s*/g, '').trim();
    const candidateUrl = typeof c.url === 'string' ? c.url.trim() : '';
    const looksLikeBookOrAi = /(Fusha|Kitab|Edebiyat|Hikâye|Hikaye|Hitabet|İktisat|Hukuk|Roman|Eser|Diyalog|Book|Literature)/i.test(
      sourceLabel
    );

    let matchedChunk: { uri: string; title: string; label: string } | undefined;
    if (usedSearchGrounding && !looksLikeBookOrAi && groundingChunks.length > 0) {
      // 1. Try matching by publication name / domain title
      const srcLower = sourceLabel.toLowerCase();
      let pickIdx = groundingChunks.findIndex(
        (ch, i) =>
          !usedChunkIdx.has(i) &&
          srcLower &&
          (ch.title.toLowerCase().includes(srcLower) ||
            ch.label.toLowerCase().includes(srcLower) ||
            srcLower.includes(ch.label.toLowerCase()))
      );
      // 2. Otherwise take next unused verified grounding chunk from this Google Search
      if (pickIdx === -1) {
        pickIdx = groundingChunks.findIndex((_, i) => !usedChunkIdx.has(i));
      }
      if (pickIdx !== -1) {
        usedChunkIdx.add(pickIdx);
        matchedChunk = groundingChunks[pickIdx];
      }
    }

    const verifiedUrl =
      matchedChunk?.uri ||
      (usedSearchGrounding && isRealArticleUrl(candidateUrl) ? candidateUrl : '');

    if (matchedChunk && (!sourceLabel || looksLikeBookOrAi)) {
      sourceLabel = matchedChunk.label || matchedChunk.title;
    } else if (!verifiedUrl && (!sourceLabel || !looksLikeBookOrAi)) {
      sourceLabel = isDua ? 'Fusha Diyalog' : 'Fusha Kullanım';
    }

    return {
      sentence: String(c.sentence).trim(),
      source: sourceLabel || (verifiedUrl ? resolveClientSourceName(verifiedUrl) : 'Fusha Kullanım'),
      category: validDomainSet.has(c.category) ? c.category : '',
      date: String(c.date || '').trim(),
      url: verifiedUrl,
      note: String(c.note || '').trim(),
    };
  });

  // Grounded live media contexts FIRST, then book/Fusha contexts (max 3)
  const contexts: EnrichedPressContext[] = [];
  const seenKeys = new Set<string>();
  for (const item of [...aiContexts.filter((c) => Boolean(c.url)), ...aiContexts.filter((c) => !c.url)]) {
    const k = stripHarakat(item.sentence).slice(0, 35);
    if (!seenKeys.has(k) && contexts.length < 3) {
      seenKeys.add(k);
      contexts.push(item);
    }
  }

  const prepositionUsages: PrepositionUsage[] = (
    Array.isArray(parsed.prepositionUsages) ? parsed.prepositionUsages : []
  )
    .filter((u: any) => u?.preposition)
    .map((u: any) => ({
      preposition: String(u.preposition).trim(),
      meaning: String(u.meaning || '').trim(),
    }));

  let cleanTypeTags = Array.from(
    new Set(
      (Array.isArray(parsed.typeTags) ? parsed.typeTags : []).filter(
        (t: unknown): t is string => typeof t === 'string' && validTypeSet.has(t)
      )
    )
  );
  if (classification.isDefiniteNoun) {
    cleanTypeTags = cleanTypeTags.filter((t) => t !== 'Fiil' && t !== 'Harf-i Cerli Fiil');
    if (cleanTypeTags.length === 0) cleanTypeTags = ['İsim'];
  }
  if (entryKind === 'single' && cleanTypeTags.includes('Fiil') && cleanTypeTags.includes('İsim')) {
    const looksLikeNounForms = /ج\./.test(formsStr);
    cleanTypeTags = looksLikeNounForms
      ? cleanTypeTags.filter((t) => t !== 'Fiil' && t !== 'Harf-i Cerli Fiil')
      : cleanTypeTags.filter((t) => t !== 'İsim');
  }
  const isNounOrAdjOnly =
    entryKind === 'single' &&
    !cleanTypeTags.includes('Fiil') &&
    (cleanTypeTags.includes('İsim') || cleanTypeTags.includes('Sıfat') || cleanTypeTags.includes('Zarf'));
  if (isNounOrAdjOnly) {
    cleanTypeTags = cleanTypeTags.filter((t) => t !== 'Harf-i Cerli Fiil');
  }

  const finalPrepUsages = isNounOrAdjOnly ? [] : prepositionUsages;
  const finalMorphPrep = isNounOrAdjOnly
    ? ''
    : String((parsed.morphology as any)?.preposition || '').trim() ||
      finalPrepUsages.map((u) => u.preposition).join(' / ');

  return {
    mode: 'gemini-grounded',
    quota: quotaAfter,
    data: {
      canonicalWord,
      vocalizedWord: canonicalWord,
      originalInput: params.word,
      meaning: String(parsed.meaning || '').trim(),
      nuance: String(parsed.nuance || '').trim(),
      typeTags: cleanTypeTags,
      domainTags: (Array.isArray(parsed.domainTags) ? parsed.domainTags : []).filter(
        (d: unknown): d is string => typeof d === 'string' && validDomainSet.has(d)
      ),
      morphology: {
        root: String((parsed.morphology as any)?.root || '').trim(),
        forms: formsStr,
        preposition: finalMorphPrep,
      },
      prepositionUsages: finalPrepUsages,
      synonyms: (Array.isArray(parsed.synonyms) ? parsed.synonyms : []).filter(
        (s: unknown): s is string => typeof s === 'string' && s.trim().length > 0
      ),
      antonyms: (Array.isArray(parsed.antonyms) ? parsed.antonyms : []).filter(
        (a: unknown): a is string => typeof a === 'string' && a.trim().length > 0
      ),
      contexts,
    },
  };
}

export async function fetchAIQuota(): Promise<AIQuotaInfo | null> {
  const endpoint = resolveApiUrl('/api/ai-quota');
  if (!endpoint) return getClientDailyQuota();
  try {
    const resp = await fetch(endpoint);
    if (!resp.ok) return getClientDailyQuota();
    return (await resp.json()) as AIQuotaInfo;
  } catch {
    return getClientDailyQuota();
  }
}

export async function fetchArticleForReader(url: string): Promise<ArticleReaderResponse> {
  const endpoint = resolveApiUrl(`/api/article-reader?url=${encodeURIComponent(url)}`);
  if (!endpoint) {
    throw new Error(
      'Mobil uygulamada içi okuyucu için Ayarlar’dan sunucu adresi girin veya "Gazetede İşaretli Aç" düğmesini kullanın.'
    );
  }
  const resp = await fetch(endpoint);
  const data = await resp.json().catch(() => ({ error: 'Okuyucu servisi yanıt vermedi.' }));
  if (!resp.ok) {
    throw new Error(data.error || `Haber okunamadı (${resp.status})`);
  }
  return data as ArticleReaderResponse;
}

export async function enrichWordWithAI(params: {
  word: string;
  meaning?: string;
  forms?: string;
  typeTags?: string[];
  domains?: string[];
  onlyContexts?: boolean;
  forceRefresh?: boolean;
  uiLang?: 'tr' | 'en' | 'ar';
}): Promise<AIEnrichResponse> {
  const endpoint = resolveApiUrl('/api/ai-enrich');
  if (!endpoint) {
    return directMobileGeminiEnrich(params);
  }

  const apiKey = getSavedGeminiKey();
  const model = getSavedGeminiModel();
  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        word: params.word,
        meaning: params.meaning || '',
        forms: params.forms || '',
        typeTags: params.typeTags || [],
        domains: params.domains || [],
        onlyContexts: Boolean(params.onlyContexts),
        forceRefresh: Boolean(params.forceRefresh),
        uiLang: params.uiLang || 'tr',
        apiKey,
        model,
      }),
    });

    if (!resp.ok) {
      // Static PWA host without backend API (e.g. 404/405): fall back cleanly to direct Gemini!
      if (resp.status === 404 || resp.status === 405) {
        return directMobileGeminiEnrich(params);
      }
      const err = await resp.json().catch(() => ({ error: 'Tahlil servisi yanıt vermedi.' }));
      throw new Error(err.error || `İstek başarısız (${resp.status})`);
    }

    return (await resp.json()) as AIEnrichResponse;
  } catch (err) {
    if (apiKey) {
      return directMobileGeminiEnrich(params);
    }
    throw err;
  }
}
