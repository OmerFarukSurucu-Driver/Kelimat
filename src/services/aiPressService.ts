import { Capacitor } from '@capacitor/core';
import { DOMAIN_TAGS, TYPE_TAGS } from '../constants/kelimat';
import {
  formatMeaningsForStorage,
  generateId,
  getTodayDateKey,
  isRealArticleUrl,
  parseMeanings,
  stripHarakat,
} from '../utils/arabic';
import type { WordSense } from '../types/kelimat';
import {
  buildFreshContextsPrompt,
  buildStrictPressQueries,
  buildUnifiedLexiconPrompt,
  classifyArabicEntry,
  verifySentenceForEntry,
} from '../utils/lexiconEngine';
import {
  resolveConcreteNounImage,
  type ConcreteVisualHint,
} from '../utils/concreteImageService';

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
  meanings?: string[];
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
  senses?: WordSense[];
  imageUrl?: string;
  imageCredit?: string;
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
  { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite (Hızlı & Yüksek Kota)' },
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (Standart)' },
] as const;

const CLIENT_MODELS_CACHE_STORAGE = 'kelimat_client_flash_models_v3';
const CLIENT_WORKING_MODEL_STORAGE = 'kelimat_client_working_model_v3';
const CLIENT_DISCOVERY_TTL_MS = 24 * 60 * 60 * 1000;
const CLIENT_ZERO_QUOTA_TTL_MS = 60 * 60 * 1000;
const confirmedClientAiStudioKeys = new Set<string>();
const clientZeroQuotaCache = new Map<string, number>();

function isRetiredOrUnsupportedClientFlash(modelName: string): boolean {
  const m = modelName.toLowerCase();
  if (/^gemini-(?:1\.|2\.0)(?:-|$)/.test(m)) return true;
  if (/audio|tts|image|vision|live|embedding|thinking-exp|computer-use|robotics|customtools/i.test(m)) {
    return true;
  }
  return false;
}

function compareClientFlashModels(a: string, b: string): number {
  const rank = (name: string) => {
    const n = name.toLowerCase();
    if (n === 'gemini-2.5-flash-lite') return 0;
    if (n === 'gemini-2.5-flash') return 1;
    if (n === 'gemini-flash-lite-latest') return 2;
    if (n === 'gemini-flash-latest') return 3;
    const isLite = /lite/i.test(n);
    const isPreview = /preview|exp|-\d{2}-\d{2}|-\d{3}$/i.test(n);
    if (!isPreview && isLite) return 4;
    if (!isPreview && !isLite) return 5;
    if (isLite) return 6;
    return 7;
  };
  const ra = rank(a);
  const rb = rank(b);
  if (ra !== rb) return ra - rb;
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
  return 'gemini-2.5-flash-lite';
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

let clientModelsMemCache: { keyHash: string; models: string[]; gemma: string[]; expiresAt: number } | null = null;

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

  const isZeroQuotaNow = (m: string) => {
    const exp = clientZeroQuotaCache.get(`${keyHash}:${m}`);
    return Boolean(exp && Date.now() < exp);
  };

  const buildOrdered = (discovered: string[]): string[] => {
    const ordered: string[] = [];
    for (const m of discovered) {
      if (!ordered.includes(m) && !isZeroQuotaNow(m)) ordered.push(m);
    }
    if (lastWorking && discovered.includes(lastWorking) && !isZeroQuotaNow(lastWorking)) {
      const idx = ordered.indexOf(lastWorking);
      if (idx > 0 && /^gemini-2\.5-/i.test(lastWorking)) {
        ordered.splice(idx, 1);
        ordered.unshift(lastWorking);
      }
    }
    if (cleanPreferred && discovered.includes(cleanPreferred) && !ordered.includes(cleanPreferred) && !isZeroQuotaNow(cleanPreferred)) {
      ordered.push(cleanPreferred);
    }
    const finalList = ordered.length > 0 ? ordered : discovered;
    return finalList.slice(0, 6);
  };

  const fallbackChain = Array.from(
    new Set([lastWorking, 'gemini-2.5-flash-lite', 'gemini-2.5-flash', cleanPreferred].filter(Boolean))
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
        const parsed = JSON.parse(raw) as {
          keyHash?: string;
          models?: string[];
          gemma?: string[];
          expiresAt?: number;
        };
        if (
          parsed.keyHash === keyHash &&
          typeof parsed.expiresAt === 'number' &&
          Date.now() < parsed.expiresAt &&
          Array.isArray(parsed.models) &&
          parsed.models.length > 0
        ) {
          const valid = parsed.models.filter((m) => !isRetiredOrUnsupportedClientFlash(m));
          if (valid.length > 0) {
            confirmedClientAiStudioKeys.add(keyHash);
            clientModelsMemCache = {
              keyHash,
              models: valid,
              gemma: Array.isArray(parsed.gemma) ? parsed.gemma : [],
              expiresAt: parsed.expiresAt,
            };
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
    confirmedClientAiStudioKeys.add(keyHash);
    const json = await resp.json();
    const allGenerate: string[] = (Array.isArray(json?.models) ? json.models : [])
      .filter(
        (m: any) =>
          typeof m?.name === 'string' &&
          Array.isArray(m?.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes('generateContent')
      )
      .map((m: any) => String(m.name).replace(/^models\//, ''));

    const live = allGenerate
      .filter((name: string) => /^gemini-.*flash/i.test(name) && !isRetiredOrUnsupportedClientFlash(name))
      .sort(compareClientFlashModels);

    const gemma = allGenerate
      .filter(
        (name: string) =>
          /^gemma-(?:[3-9])/i.test(name) &&
          !/(?:^|-)(?:1b|2b|4b|e2b|e4b)(?:-|$)/i.test(name) &&
          !/audio|tts|image|vision|embedding/i.test(name)
      )
      .sort((a, b) => {
        const sizeA = Number(a.match(/(\d+)b/i)?.[1] || 0);
        const sizeB = Number(b.match(/(\d+)b/i)?.[1] || 0);
        if (sizeB !== sizeA) return sizeB - sizeA;
        return b.localeCompare(a);
      });

    const uniqueLive = Array.from(new Set(live));
    if (uniqueLive.length > 0) {
      const entry = {
        keyHash,
        models: uniqueLive,
        gemma: Array.from(new Set(gemma)).slice(0, 2),
        expiresAt: Date.now() + CLIENT_DISCOVERY_TTL_MS,
      };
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
  return {
    date: today,
    used,
    dailyLimit: 0,
    remaining: 0,
    limitReached: false,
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
  return {
    date: curr.date,
    used: nextUsed,
    dailyLimit: 0,
    remaining: 0,
    limitReached: false,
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

function recoverTruncatedSensesJson(raw: string): Record<string, unknown> | null {
  const start = raw.indexOf('{');
  if (start === -1) return null;
  const sensesKeyIdx = raw.indexOf('"senses"', start);
  if (sensesKeyIdx === -1) return null;
  const arrStart = raw.indexOf('[', sensesKeyIdx);
  if (arrStart === -1) return null;

  let inString = false;
  let escaped = false;
  let braceDepth = 0;
  let lastCompleteSenseEnd = -1;
  for (let i = arrStart + 1; i < raw.length; i++) {
    const ch = raw[i];
    if (inString) {
      if (ch === '"' && !escaped) inString = false;
      escaped = ch === '\\' ? !escaped : false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      escaped = false;
    } else if (ch === '{') {
      braceDepth++;
    } else if (ch === '}') {
      if (braceDepth > 0) {
        braceDepth--;
        if (braceDepth === 0) {
          lastCompleteSenseEnd = i;
        }
      }
    } else if (ch === ']' && braceDepth === 0) {
      break;
    }
  }
  if (lastCompleteSenseEnd === -1) return null;
  const candidate = `${raw.slice(start, lastCompleteSenseEnd + 1)}]}`;
  return tryParseClientJsonCandidate(candidate);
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
  const salvaged = recoverTruncatedSensesJson(trimmed);
  if (salvaged) return salvaged;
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
    if (host === 'vertexaisearch.cloud.google.com') return '';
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
  preferredTags?: string[];
  domains?: string[];
  onlyContexts?: boolean;
  forceRefresh?: boolean;
  uiLang?: 'tr' | 'en' | 'ar';
}): Promise<AIEnrichResponse> {
  const apiKey = getSavedGeminiKey();
  const quotaBefore = getClientDailyQuota();

  const validTypeSetForInput = new Set<string>(TYPE_TAGS);
  const explicitPreferredTags = Array.from(
    new Set(
      (params.preferredTags || []).filter((t): t is string => typeof t === 'string' && validTypeSetForInput.has(t))
    )
  );
  const MULTI_WORD_HINT_TAGS = new Set(['Mesel', 'Kalıp', 'Tabir', 'Eşdizim', 'Dua / Nezaket']);
  const inputTags =
    explicitPreferredTags.length > 0
      ? explicitPreferredTags
      : params.forceRefresh
      ? (params.typeTags || []).filter((t) => MULTI_WORD_HINT_TAGS.has(t))
      : params.typeTags || [];
  const classification = classifyArabicEntry(params.word, inputTags);
  const entryKind = classification.kind;
  const isDua = entryKind === 'dua';

  if (!apiKey) {
    return {
      mode: 'press-live-fallback',
      quota: quotaBefore,
      warning:
        'Tam tahlil (kök, çekim, harf-i cer ve Fusha örnek cümleler) için Ayarlar’dan ücretsiz Gemini API anahtarı ekleyin.',
      data: { contexts: [] },
    };
  }

  const preferredDomains = (params.domains || [])
    .filter((d) => d && !d.includes('youglish') && !d.includes('reverso'))
    .slice(0, 6);

  // Single ultra-fast structured JSON Gemini call (~1-2s, zero live search 429 quota issues!)
  const promptText = params.onlyContexts
    ? buildFreshContextsPrompt({
        word: params.word,
        meaning: params.meaning,
        forms: entryKind === 'single' ? params.forms : '',
        classification,
        uiLang: 'ar',
      })
    : buildUnifiedLexiconPrompt({
        word: params.word,
        meaning: params.meaning,
        forms: entryKind === 'single' && !params.forceRefresh ? params.forms : '',
        classification,
        preferredDomains,
        preFetchedContexts: [],
        allowedTypeTags: TYPE_TAGS,
        allowWebSearch: false,
        reanalyze: Boolean(params.forceRefresh),
        preferredTags: explicitPreferredTags,
        uiLang: 'ar',
      });

  // Discover live Flash models ONCE per 24h (0ms cached on repeat clicks)
  // For exhaustive Ecnâs lexicography, prioritize full Flash (stronger classical dictionary recall)
  // before Flash-Lite, while still falling back automatically if rate-limited!
  const isEcnasMode = !params.onlyContexts && explicitPreferredTags.includes('Ecnâs');
  const keyHash = sanitizeApiKey(apiKey).slice(-12);
  let modelsToTry = await discoverClientFlashModels(apiKey);
  if (isEcnasMode && modelsToTry.length > 1) {
    const fullFlash = modelsToTry.filter((m) => !/lite/i.test(m));
    const liteFlash = modelsToTry.filter((m) => /lite/i.test(m));
    if (fullFlash.length > 0) {
      modelsToTry = [...fullFlash, ...liteFlash];
    }
  }
  const providersToTry: Array<'aistudio' | 'vertex'> =
    confirmedClientAiStudioKeys.has(keyHash) || !apiKey.trim().startsWith('AQ.')
      ? ['aistudio']
      : ['aistudio', 'vertex'];
  const gemmaSafetyNet = clientModelsMemCache?.keyHash === keyHash ? clientModelsMemCache.gemma : [];

  const postGemini = async (
    provider: 'aistudio' | 'vertex',
    modelId: string,
    disableThinkingConfig = false
  ) => {
    const isGemma = modelId.toLowerCase().startsWith('gemma');
    const mobileGenConfig: Record<string, unknown> = {
      temperature: params.onlyContexts ? 0.45 : isEcnasMode ? 0.2 : 0.15,
      maxOutputTokens: isEcnasMode ? 16384 : 8192,
    };
    if (!disableThinkingConfig && !isGemma) {
      if (/^gemini-2\.5-flash(?!-lite)/i.test(modelId)) {
        mobileGenConfig.thinkingConfig = { thinkingBudget: isEcnasMode ? 1024 : 0 };
      } else if (/^gemini-[3-9]/i.test(modelId)) {
        mobileGenConfig.thinkingConfig = { thinkingLevel: isEcnasMode ? 'LOW' : 'MINIMAL' };
      }
    }
    if (!isGemma) {
      mobileGenConfig.responseMimeType = 'application/json';
    }
    const mobilePayload: Record<string, unknown> = {
      contents: [{ role: 'user', parts: [{ text: promptText }] }],
      generationConfig: mobileGenConfig,
    };
    const reqInfo = buildDirectGeminiRequest(apiKey, modelId, provider);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), isEcnasMode ? 38000 : 16000);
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

  const errors: Array<{ priority: number; message: string }> = [];
  const deadModels = new Set<string>();
  const deadProviders = new Set<'aistudio' | 'vertex'>();
  const recordErr = (priority: number, message: string) => {
    if (!errors.some((e) => e.message === message)) errors.push({ priority, message });
  };

  let parsedResult: Record<string, unknown> | null = null;

  const tryList = async (candidateModels: string[]): Promise<boolean> => {
    let sawRateLimit = false;
    outerLoop: for (const provider of providersToTry) {
      if (deadProviders.has(provider)) continue;
      if (provider === 'vertex' && (sawRateLimit || confirmedClientAiStudioKeys.has(keyHash))) break;
      const pName = provider === 'vertex' ? 'Vertex AI' : 'Google AI Studio';

      for (const modelId of candidateModels) {
        if (deadModels.has(`${provider}:${modelId}`)) continue;
        const isGemma = modelId.toLowerCase().startsWith('gemma');
        if (isGemma && provider === 'vertex') continue;
        try {
          let attempt = await postGemini(provider, modelId, false);
          if (attempt.status === 400) {
            const txt = await attempt.text();
            if (/thinking/i.test(txt)) {
              attempt = await postGemini(provider, modelId, true);
            } else {
              let gMsg = '';
              try {
                gMsg = String(JSON.parse(txt)?.error?.message || '').trim();
              } catch {
                gMsg = txt.slice(0, 140);
              }
              if (txt.includes('API_KEY_INVALID') || /api key/i.test(gMsg)) {
                deadProviders.add(provider);
                recordErr(1, 'API anahtarı geçersiz (400). Ayarlar’daki göz simgesinden anahtarı kontrol edin.');
                continue outerLoop;
              }
              recordErr(3, `${pName}/${modelId} (400): ${gMsg}`);
              continue;
            }
          }

          if (attempt.ok) {
            const jsonResp = await attempt.json();
            const cand = jsonResp?.candidates?.[0];
            const rawText = extractClientCandidateText(cand);
            const maybeParsed = extractJsonBlock(rawText);
            if (maybeParsed) {
              if (provider === 'aistudio') confirmedClientAiStudioKeys.add(keyHash);
              if (!isGemma) {
                cachedClientWorkingModel = modelId;
                saveWorkingModel(keyHash, modelId);
              }
              parsedResult = maybeParsed;
              return true;
            }
            recordErr(3, `${pName}/${modelId}: geçersiz JSON döndürdü.`);
            continue;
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
            recordErr(1, 'API anahtarı geçersiz (400). Ayarlar’daki göz simgesinden anahtarı kontrol edin.');
            continue outerLoop;
          }
          if (attempt.status === 401 || attempt.status === 403) {
            deadProviders.add(provider);
            recordErr(
              1,
              attempt.status === 401
                ? 'API anahtarı geçersiz (401). Ayarlar’daki göz simgesinden anahtarı kontrol edin.'
                : `${pName} (403): ${gMsg || 'Yetkilendirme hatası.'}`
            );
            continue outerLoop;
          }
          if (attempt.status === 429) {
            sawRateLimit = true;
            if (provider === 'aistudio') confirmedClientAiStudioKeys.add(keyHash);
            const isZeroQuota = /limit:\s*0\b/i.test(gMsg) || /limit:\s*0\b/i.test(errTxt);
            if (isZeroQuota) {
              deadModels.add(`${provider}:${modelId}`);
              clientZeroQuotaCache.set(`${keyHash}:${modelId}`, Date.now() + CLIENT_ZERO_QUOTA_TTL_MS);
              if (cachedClientWorkingModel === modelId) {
                cachedClientWorkingModel = '';
                clearSavedWorkingModel();
              }
            }
            const shortDetail = gMsg ? gMsg.split(/\.\s+/)[0].slice(0, 90) : '';
            recordErr(
              2,
              isZeroQuota
                ? `${pName}/${modelId} (429): Ücretsiz kota kapalı (limit: 0).`
                : `${pName}/${modelId} (429): ${shortDetail || 'Ücretsiz hız sınırı dolu.'}`
            );
            continue;
          }
          if (attempt.status === 404) {
            deadModels.add(`${provider}:${modelId}`);
            if (cachedClientWorkingModel === modelId) {
              cachedClientWorkingModel = '';
              clearSavedWorkingModel();
            }
            recordErr(4, `${pName}/${modelId} (404): ${gMsg || 'Model bulunamadı.'}`);
            continue;
          }
          recordErr(3, `${pName}/${modelId} (${attempt.status}): ${gMsg}`);
        } catch (err: any) {
          recordErr(3, `${pName}/${modelId}: ${err?.name === 'AbortError' ? 'zaman aşımı' : 'ağ hatası'}`);
        }
      }
    }
    return false;
  };

  await tryList(Array.from(new Set([...modelsToTry, ...gemmaSafetyNet])));
  if (!parsedResult && deadModels.size >= modelsToTry.length && deadProviders.size < providersToTry.length) {
    const refreshed = await discoverClientFlashModels(apiKey, undefined, true);
    const brandNew = refreshed.filter((m) => !modelsToTry.includes(m));
    if (brandNew.length > 0) {
      modelsToTry = brandNew;
      await tryList(brandNew);
    }
  }

  if (!parsedResult) {
    errors.sort((a, b) => a.priority - b.priority);
    const summary = errors.slice(0, 2).map((e) => e.message).join(' | ');
    throw new Error(summary || `Modeller yanıt vermedi (${modelsToTry.join(', ')})`);
  }

  const quotaAfter = incrementClientDailyQuota();
  const parsed = parsedResult as Record<string, any>;

  let canonicalWord = String(parsed.canonicalWord || '').trim() || params.word;
  if (classification.isMultiWord && canonicalWord.split(/\s+/).filter(Boolean).length < 2) {
    canonicalWord = params.word;
  }
  const formsStr =
    entryKind === 'single' ? String((parsed.morphology as any)?.forms || '').trim() : '';

  const validTypeSet = new Set<string>(TYPE_TAGS);
  const validDomainSet = new Set<string>(DOMAIN_TAGS);

  const rawContexts = Array.isArray(parsed.contexts) ? parsed.contexts : [];
  const contexts: EnrichedPressContext[] = [];
  const seenKeys = new Set<string>();
  const now = new Date();
  const todayStr = `${String(now.getDate()).padStart(2, '0')}.${String(now.getMonth() + 1).padStart(2, '0')}.${now.getFullYear()}`;
  for (const c of rawContexts) {
    if (!c || typeof c.sentence !== 'string') continue;
    const sentenceStr = c.sentence.trim();
    if ((sentenceStr.match(/[\u0600-\u06FF]/g) || []).length < 8) continue;
    const k = stripHarakat(sentenceStr).slice(0, 35);
    if (seenKeys.has(k)) continue;
    seenKeys.add(k);

    const rawSrc = String(c.source || '').replace(/\s*\(YZ\)\s*/g, '').trim();
    const safeSrc =
      rawSrc && /(Fusha|Kitab|Edebiyat|Hikâye|Hikaye|Hitabet|İktisat|Hukuk|Roman|Eser|Diyalog|Book|Literature)/i.test(rawSrc)
        ? rawSrc
        : isDua
        ? 'Fusha Diyalog'
        : 'Fusha Kullanım';

    contexts.push({
      sentence: sentenceStr,
      source: safeSrc,
      category: validDomainSet.has(c.category) ? c.category : '',
      date: todayStr,
      url: '',
      note: String(c.note || '').trim(),
    });
    if (contexts.length >= 3) break;
  }

  const searchWarning = contexts.length === 0 ? 'Bu ifade için örnek cümle üretilemedi.' : undefined;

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
  // Honor user's explicitly selected tags first!
  if (explicitPreferredTags.length > 0 && !isEcnasMode) {
    const userWantsVerb =
      explicitPreferredTags.includes('Fiil') || explicitPreferredTags.includes('Harf-i Cerli Fiil');
    const userWantsNounLike =
      !userWantsVerb &&
      (explicitPreferredTags.includes('İsim') ||
        explicitPreferredTags.includes('Sıfat') ||
        explicitPreferredTags.includes('Zarf'));
    for (const ut of explicitPreferredTags) {
      if (!cleanTypeTags.includes(ut)) cleanTypeTags.unshift(ut);
    }
    if (userWantsVerb) {
      cleanTypeTags = cleanTypeTags.filter((t) => t !== 'İsim' && t !== 'Sıfat' && t !== 'Zarf');
      if (!cleanTypeTags.includes('Fiil')) cleanTypeTags.unshift('Fiil');
    } else if (userWantsNounLike) {
      cleanTypeTags = cleanTypeTags.filter((t) => t !== 'Fiil' && t !== 'Harf-i Cerli Fiil');
    }
  } else if (isEcnasMode) {
    if (!cleanTypeTags.includes('Ecnâs')) cleanTypeTags.unshift('Ecnâs');
  } else {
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

  // Parse rich multi-sense Ecnâs cards if returned by Gemini
  const parsedSenses: WordSense[] = [];
  if (Array.isArray(parsed.senses)) {
    const seenSenseMeanings = new Set<string>();
    for (let sIdx = 0; sIdx < parsed.senses.length; sIdx++) {
      const rs = parsed.senses[sIdx] as Record<string, any> | null;
      if (!rs || typeof rs !== 'object') continue;
      const sMeaning = String(rs.meaning || '').trim();
      if (!sMeaning) continue;
      const sVocalized = String(rs.vocalizedWord || '').trim() || canonicalWord;
      const sKey = `${sVocalized.toLowerCase()}::${sMeaning.toLowerCase()}`;
      if (seenSenseMeanings.has(sKey)) continue;
      seenSenseMeanings.add(sKey);

      const sTags = Array.from(
        new Set(
          (Array.isArray(rs.typeTags) ? rs.typeTags : []).filter(
            (t: unknown): t is string => typeof t === 'string' && validTypeSet.has(t) && t !== 'Ecnâs'
          )
        )
      );
      const sMorph = rs.morphology && typeof rs.morphology === 'object' ? (rs.morphology as Record<string, unknown>) : {};
      const sPreps: PrepositionUsage[] = (Array.isArray(rs.prepositionUsages) ? rs.prepositionUsages : [])
        .filter((u: any) => u?.preposition)
        .map((u: any) => ({
          preposition: String(u.preposition).trim(),
          meaning: String(u.meaning || '').trim(),
        }));
      const sCtxs: EnrichedPressContext[] = [];
      const sSeenCtx = new Set<string>();
      for (const c of Array.isArray(rs.contexts) ? rs.contexts : []) {
        if (!c || typeof c.sentence !== 'string') continue;
        const sent = c.sentence.trim();
        if ((sent.match(/[\u0600-\u06FF]/g) || []).length < 8) continue;
        const ck = stripHarakat(sent).slice(0, 35);
        if (sSeenCtx.has(ck)) continue;
        sSeenCtx.add(ck);
        const rawS = String(c.source || '').replace(/\s*\(YZ\)\s*/g, '').trim();
        const safeS =
          rawS && /(Fusha|Kitab|Edebiyat|Hikâye|Hikaye|Hitabet|İktisat|Hukuk|Roman|Eser|Diyalog|Book|Literature)/i.test(rawS)
            ? rawS
            : isDua
            ? 'Fusha Diyalog'
            : 'Fusha Kullanım';
        sCtxs.push({
          sentence: sent,
          source: safeS,
          category: validDomainSet.has(c.category) ? c.category : '',
          date: todayStr,
          url: '',
          note: String(c.note || '').trim(),
        });
        if (sCtxs.length >= 2) break;
      }

      parsedSenses.push({
        id: generateId(),
        vocalizedWord: sVocalized,
        meaning: sMeaning,
        nuance: String(rs.nuance || '').trim(),
        typeTags: sTags.length > 0 ? sTags : cleanTypeTags.filter((t) => t !== 'Ecnâs'),
        morphology: {
          root: String(sMorph.root || (parsed.morphology as any)?.root || '').trim(),
          forms: String(sMorph.forms || '').trim(),
          preposition:
            String(sMorph.preposition || '').trim() ||
            sPreps.map((u) => u.preposition).join(' / '),
        },
        prepositionUsages: sPreps,
        synonyms: (Array.isArray(rs.synonyms) ? rs.synonyms : []).filter(
          (s: unknown): s is string => typeof s === 'string' && s.trim().length > 0
        ),
        antonyms: (Array.isArray(rs.antonyms) ? rs.antonyms : []).filter(
          (a: unknown): a is string => typeof a === 'string' && a.trim().length > 0
        ),
        contexts: sCtxs.map((c) => ({ ...c, id: generateId() })),
      });
      if (parsedSenses.length >= 20) break;
    }
  }

  if (parsedSenses.length >= 2 && !cleanTypeTags.includes('Ecnâs')) {
    cleanTypeTags.push('Ecnâs');
  }

  const rawMeaningsArray: string[] =
    parsedSenses.length >= 2
      ? parsedSenses.map((s) => s.meaning)
      : Array.isArray(parsed.meanings)
      ? parsed.meanings
          .filter((m: unknown): m is string => typeof m === 'string' && m.trim().length > 0)
          .map((m: string) => m.trim())
      : [];
  const primaryMeaningStr = String(parsed.meaning || '').trim();
  const parsedMeanings = parseMeanings(
    formatMeaningsForStorage(
      rawMeaningsArray.length > 0
        ? rawMeaningsArray
        : primaryMeaningStr
        ? [primaryMeaningStr]
        : []
    )
  ).slice(0, 20);
  const combinedMeaning = formatMeaningsForStorage(parsedMeanings) || primaryMeaningStr;

  const topContexts =
    contexts.length > 0
      ? contexts
      : parsedSenses[0]?.contexts?.map((c) => ({
          sentence: c.sentence,
          source: c.source,
          category: c.category,
          date: c.date,
          url: c.url || '',
          note: c.note || '',
        })) || [];

  // Auto-resolve an encyclopedic photograph when Gemini identifies a concrete physical noun
  let resolvedImage: { imageUrl: string; imageCredit: string } | null = null;
  if (!params.onlyContexts && parsed.concreteVisual && typeof parsed.concreteVisual === 'object') {
    const cv = parsed.concreteVisual as Record<string, unknown>;
    const visualHint: ConcreteVisualHint = {
      isConcrete: cv.isConcrete === true,
      englishQuery: typeof cv.englishQuery === 'string' ? cv.englishQuery : '',
      arabicTitle: typeof cv.arabicTitle === 'string' ? cv.arabicTitle : '',
    };
    const photoTags =
      parsedSenses.length >= 2 && parsedSenses[0]?.typeTags?.length
        ? Array.from(new Set([...parsedSenses[0].typeTags, 'Ecnâs']))
        : cleanTypeTags;
    resolvedImage = await resolveConcreteNounImage(visualHint, photoTags);
  }

  return {
    mode: 'gemini-grounded',
    quota: quotaAfter,
    warning: topContexts.length === 0 ? searchWarning : undefined,
    data: {
      canonicalWord,
      vocalizedWord: canonicalWord,
      originalInput: params.word,
      meaning: combinedMeaning,
      meanings: parsedMeanings,
      nuance: String(parsed.nuance || parsedSenses[0]?.nuance || '').trim(),
      typeTags: cleanTypeTags,
      domainTags: (Array.isArray(parsed.domainTags) ? parsed.domainTags : []).filter(
        (d: unknown): d is string => typeof d === 'string' && validDomainSet.has(d)
      ),
      morphology: {
        root: String((parsed.morphology as any)?.root || parsedSenses[0]?.morphology?.root || '').trim(),
        forms: formsStr || parsedSenses[0]?.morphology?.forms || '',
        preposition: finalMorphPrep || parsedSenses[0]?.morphology?.preposition || '',
      },
      prepositionUsages:
        finalPrepUsages.length > 0 ? finalPrepUsages : parsedSenses[0]?.prepositionUsages || [],
      synonyms:
        Array.isArray(parsed.synonyms) && parsed.synonyms.length > 0
          ? parsed.synonyms.filter((s: unknown): s is string => typeof s === 'string' && s.trim().length > 0)
          : parsedSenses[0]?.synonyms || [],
      antonyms:
        Array.isArray(parsed.antonyms) && parsed.antonyms.length > 0
          ? parsed.antonyms.filter((a: unknown): a is string => typeof a === 'string' && a.trim().length > 0)
          : parsedSenses[0]?.antonyms || [],
      contexts: topContexts,
      senses: parsedSenses.length >= 2 ? parsedSenses : undefined,
      imageUrl: resolvedImage?.imageUrl,
      imageCredit: resolvedImage?.imageCredit,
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
  preferredTags?: string[];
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
        preferredTags: params.preferredTags || [],
        domains: params.domains || [],
        onlyContexts: Boolean(params.onlyContexts),
        forceRefresh: Boolean(params.forceRefresh),
        uiLang: 'ar',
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
