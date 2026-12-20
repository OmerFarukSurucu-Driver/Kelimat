import { Capacitor } from '@capacitor/core';
import { DOMAIN_TAGS, TYPE_TAGS } from '../constants/kelimat';
import {
  getMatchCore,
  getTodayDateKey,
  highlightArabicSentence,
  isRealArticleUrl,
  stripHarakat,
} from '../utils/arabic';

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
  { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash (Alternatif / Yedek)' },
] as const;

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

async function discoverClientFlashModels(apiKey: string, preferred: string): Promise<string[]> {
  const baseChain = Array.from(
    new Set([preferred, 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'].filter(Boolean))
  );
  try {
    const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
      headers: { 'x-goog-api-key': sanitizeApiKey(apiKey) },
    });
    if (!resp.ok) return baseChain;
    const json = await resp.json();
    const live: string[] = (Array.isArray(json?.models) ? json.models : [])
      .filter(
        (m: any) =>
          typeof m?.name === 'string' &&
          Array.isArray(m?.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes('generateContent') &&
          /flash/i.test(m.name) &&
          !/audio|tts|image|vision|live|embedding|thinking-exp|computer-use|robotics/i.test(m.name)
      )
      .map((m: any) => String(m.name).replace(/^models\//, ''))
      .sort((a: string, b: string) => b.localeCompare(a));
    return Array.from(new Set([...baseChain, ...live]));
  } catch {
    return baseChain;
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

function extractJsonBlock(text: string): Record<string, unknown> | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text.trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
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

function buildClientSearchQueries(word: string, forms = ''): string[] {
  const queries = new Set<string>();
  const stripDiacriticsOnly = (s: string) =>
    s
      .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
      .replace(/\(.*?\)/g, ' ')
      .replace(/ج\.\s*[^\s،,]+/g, ' ')
      .replace(/\s+(بـ|لـ)\s*$/u, '')
      .replace(/\s+/g, ' ')
      .trim();

  const mainClean = stripDiacriticsOnly(word.split(/[،,]/)[0] || word);
  if (mainClean.length >= 2) queries.add(mainClean);

  const core = getMatchCore(word);
  if (core.length >= 2) queries.add(core);

  if (forms) {
    for (const part of forms.split(/[/،,\-|]+/)) {
      const cleaned = stripDiacriticsOnly(part);
      if (cleaned.length >= 3 && !cleaned.includes(' ')) {
        queries.add(cleaned);
        if (queries.size >= 3) break;
      }
    }
  }
  return Array.from(queries).slice(0, 3);
}

/**
 * Fetches REAL live Arabic newspaper sentences directly in the browser (works on GitHub Pages & APK!)
 * using CORS-enabled Bing News Arabic RSS + Google News Arabic RSS via rss2json,
 * strictly verifying every sentence contains the target Arabic word/conjugation.
 */
async function fetchLiveArabicPressFromBrowser(
  word: string,
  forms = ''
): Promise<EnrichedPressContext[]> {
  const queries = buildClientSearchQueries(word, forms);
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
            if (highlightArabicSentence(cand, word, forms).some((seg) => seg.match)) {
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

/**
 * Direct client-side Gemini + live Arabic press pipeline for GitHub Pages / standalone mobile APK
 * (Priority 1: real live Arabic media; Priority 2: Gemini google_search; Priority 3: literary/Fusha AI).
 */
async function directMobileGeminiEnrich(params: {
  word: string;
  meaning?: string;
  forms?: string;
  typeTags?: string[];
  domains?: string[];
  onlyContexts?: boolean;
}): Promise<AIEnrichResponse> {
  const apiKey = getSavedGeminiKey();
  const quotaBefore = getClientDailyQuota();

  const lowerTags = (params.typeTags || []).map((t) => t.toLocaleLowerCase('tr-TR'));
  const isDua = lowerTags.some((t) => t.includes('dua') || t.includes('nezaket'));
  const isMesel = lowerTags.some((t) => t.includes('mesel'));
  const isMeselOrTabir = isMesel || lowerTags.some((t) => t.includes('tabir') || t.includes('kalıp'));

  // Step 1: ALWAYS fetch real live Arabic press FIRST (unless Dua/Nezaket) — $0, works on GitHub Pages!
  const preFetchedPress = isDua
    ? []
    : await fetchLiveArabicPressFromBrowser(params.word, params.forms || '');

  if (!apiKey) {
    return {
      mode: 'press-live-fallback',
      quota: quotaBefore,
      warning:
        preFetchedPress.length > 0
          ? 'Güncel Arap basınından canlı örnekler çekildi. Tam mazi/kök/harf-i cer analizi ve edebi bağlamlar için Ayarlar’dan ücretsiz Gemini API anahtarı ekleyebilirsiniz.'
          : 'Güncel basında bu ifade için eşleşme bulunamadı. Edebi/Fusha bağlam ve tam morfoloji analizi için Ayarlar’dan ücretsiz Gemini API anahtarı girin.',
      data: { contexts: preFetchedPress },
    };
  }

  if (quotaBefore.limitReached) {
    return {
      mode: 'press-live-fallback',
      quota: quotaBefore,
      warning: `Günlük ${DAILY_AI_WORD_LIMIT} kelimelik YZ kotası doldu (${quotaBefore.used}/${DAILY_AI_WORD_LIMIT}). Canlı basın örnekleri kullanıldı.`,
      data: { contexts: preFetchedPress },
    };
  }

  const preferredList = (params.domains || [])
    .filter((d) => d && !d.includes('youglish') && !d.includes('reverso'))
    .slice(0, 6)
    .join(', ');

  const preFetchedBlock =
    preFetchedPress.length > 0
      ? `\nCanlı Arap basınından az önce çekilen GERÇEK haber cümleleri:\n${preFetchedPress
          .map((c, i) => `${i + 1}. [${c.source} | ${c.date}] "${c.sentence}" (URL: ${c.url})`)
          .join('\n')}\n`
      : '';

  const contextRule = isDua
    ? '5. Bu bir DUA/NEZAKET ifadesidir: KISA (1-2 cümle, max 25 kelime) 2 adet doğal Fusha günlük diyalog örneği yaz (durum + karşı cevapla), source="Fusha Diyalog (YZ)", url="" olsun.'
    : preFetchedPress.length >= 2
    ? '5. Yukarıda canlı Arap basınından çekilen GERÇEK haber cümlelerini ve gerçek URL’lerini AYNEN koru; her biri için kısa Türkçe kullanım notu ("note") yaz!'
    : isMeselOrTabir
    ? '5. Yukarıda gerçek haber cümlesi varsa koru; medyada yeterli örnek yoksa Arapça edebiyat kitapları, hikâye/hitabet metinleri, iktisat veya hukuk kitaplarından KISA (1-2 cümle, max 30 kelime, uzun paragraf yasak) 2 bağlam ver; source alanında kitap/alan türünü belirt (örn. "Edebiyat Kitabı", "Hikâye / Hitabet", "Fusha Kullanım (YZ)"), note alanında bağlamını açıkla, url="" olsun.'
    : '5. Yukarıda gerçek haber cümlesi varsa AYNEN koru; eksikse önce Google Arama ile güncel Arapça gazete gövdelerinden 2-3 KISA tam cümle bul. Güncel medyada bulunamazsa edebiyat, hikâye/hitabet, iktisat veya hukuk kitaplarından KISA (1-2 cümle, max 30 kelime) bağlam ekle; source alanında kitap türünü/eserini belirt, note alanında bağlamını Türkçe açıkla, uydurma URL yazma (url="").';

  const prompt = `Sen uzman bir Arapça-Türkçe sözlükbilimci ve güncel Arap basını araştırmacısısın.
Girdi: "${params.word}"
${params.meaning ? `Kullanıcı anlamı: "${params.meaning}"` : ''}
Tercih edilen gazeteler: ${preferredList || 'aljazeera.net, aawsat.com, bbc.com/arabic, alaraby.co.uk'}
${preFetchedBlock}
KURALLAR:
1. Fiil/masdar/muzari/emir ne girilirse girilsin 3. tekil eril harekeli MAZİ halini "canonicalWord" yap (sabit harf-i cerliyse sonuna ekle, örn: أَدْلَى بِـ). İsim/tabir/dua/mesel ise sözlük halini yaz.
2. "morphology.root" (boşluklu 3/4 harf kök) ve "morphology.forms" (mazi/muzari/emir/masdar) alanlarını çıkar.
3. "prepositionUsages": Kelime hangi harf-i cerlerle kullanılıyorsa her biri için {"preposition","meaning"} yaz; yoksa [].
4. "typeTags" (${TYPE_TAGS.join(', ')}): Yalnızca KESİN uyanları seç, uymuyorsa [] boş bırak.
${contextRule}

YALNIZCA geçerli JSON döndür:
{
  "canonicalWord": "",
  "meaning": "",
  "nuance": "",
  "typeTags": [],
  "domainTags": [],
  "morphology": { "root": "", "forms": "", "preposition": "" },
  "prepositionUsages": [],
  "synonyms": [],
  "antonyms": [],
  "contexts": [{ "sentence": "", "source": "", "category": "", "date": "", "url": "", "note": "" }]
}`;

  const needSearch = !isDua && !isMesel && preFetchedPress.length < 2;
  const selectedModel = getSavedGeminiModel();
  const modelsToTry = await discoverClientFlashModels(apiKey, selectedModel);
  const providersToTry: Array<'aistudio' | 'vertex'> = apiKey.trim().startsWith('AQ.')
    ? ['aistudio', 'vertex']
    : ['aistudio'];

  let resp: Response | null = null;
  let sawRateLimit = false;

  outerEnrich: for (const provider of providersToTry) {
    if (provider === 'vertex' && sawRateLimit) break;
    for (const modelId of modelsToTry) {
      const isGemma = modelId.toLowerCase().startsWith('gemma');
      if (provider === 'vertex' && isGemma) continue;
      const useSearch = !isGemma && needSearch;
      const mobileGenConfig: Record<string, unknown> = { temperature: 0.15, maxOutputTokens: 2048 };
      if (!isGemma && modelId.startsWith('gemini-2.5')) {
        mobileGenConfig.thinkingConfig = { thinkingBudget: 0 };
      }
      if (!isGemma && !useSearch) {
        mobileGenConfig.responseMimeType = 'application/json';
      }
      const mobilePayload: Record<string, unknown> = {
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: mobileGenConfig,
      };
      if (useSearch) {
        mobilePayload.tools = [{ google_search: {} }];
      }

      const reqInfo = buildDirectGeminiRequest(apiKey, modelId, provider);
      let usedSearchGrounding = useSearch;
      let attempt = await fetch(reqInfo.url, {
        method: 'POST',
        headers: reqInfo.headers,
        body: JSON.stringify(mobilePayload),
      });
      if (!attempt.ok && useSearch && (attempt.status === 429 || attempt.status === 400 || attempt.status === 403)) {
        usedSearchGrounding = false;
        const noSearchGenConfig = { ...mobileGenConfig, responseMimeType: 'application/json' };
        const noSearchPrompt = `${prompt}\n\nÖNEMLİ EK KURAL: Şu an canlı web araması kapalıdır. ASLA uydurma haber linki veya gazete ana sayfası URL'si yazma! Tüm örneklerde "url": "" bırak; edebi/kitap/Fusha örnekler üretip "source" alanına "Edebiyat Kitabı", "Hikâye / Hitabet", "İktisat Kitabı", "Hukuk Kitabı" veya "Fusha Kullanım (YZ)" yaz.`;
        attempt = await fetch(reqInfo.url, {
          method: 'POST',
          headers: reqInfo.headers,
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: noSearchPrompt }] }],
            generationConfig: noSearchGenConfig,
          }),
        });
      }
      resp = attempt;
      if (attempt.ok) {
        if (!usedSearchGrounding) {
          // Ensure we never trust ungrounded URLs invented from memory
          (resp as any).__ungrounded = true;
        }
        break outerEnrich;
      }
      if (attempt.status === 429) {
        sawRateLimit = true;
        continue;
      }
      if (attempt.status === 401 || attempt.status === 403) {
        continue outerEnrich;
      }
    }
  }

  if (!resp || !resp.ok) {
    const errMsg =
      resp?.status === 401
        ? 'API anahtarı geçersiz (401). Ayarlar’daki göz simgesinden anahtarı kontrol edin.'
        : resp?.status === 429
        ? 'Ücretsiz dakikalık/günlük hız sınırı dolu (429). 15–30 sn bekleyip tekrar deneyin.'
        : `Gemini API hatası (${resp?.status || 'ağ'})`;
    if (preFetchedPress.length > 0) {
      return {
        mode: 'press-live-fallback',
        quota: quotaBefore,
        warning: `${errMsg} — Güncel Arap basınından çekilen gerçek haber örnekleri eklendi.`,
        data: { contexts: preFetchedPress },
      };
    }
    throw new Error(errMsg);
  }

  const rawJson = await resp.json();
  const quotaAfter = incrementClientDailyQuota();
  const candidate = rawJson?.candidates?.[0];
  const rawText = (candidate?.content?.parts || [])
    .map((p: { text?: string }) => p.text || '')
    .join('\n');
  const parsed = extractJsonBlock(rawText);
  if (!parsed) throw new Error('YZ yanıtı çözümlenemedi.');

  const canonicalWord = String(parsed.canonicalWord || '').trim() || params.word;
  const formsStr = String((parsed.morphology as any)?.forms || '').trim();
  const wasUngrounded = Boolean((resp as any).__ungrounded);
  const preFetchedUrls = preFetchedPress.map((c) => c.url).filter(Boolean);
  const groundingUrls: string[] = wasUngrounded
    ? []
    : (candidate?.groundingMetadata?.groundingChunks || [])
        .map((c: any) => c?.web?.uri)
        .filter((u: unknown): u is string => typeof u === 'string' && isRealArticleUrl(u));
  const verifiedUrlSet = new Set([...preFetchedUrls, ...groundingUrls]);

  const validTypeSet = new Set<string>(TYPE_TAGS);
  const validDomainSet = new Set<string>(DOMAIN_TAGS);

  const aiContexts: EnrichedPressContext[] = (Array.isArray(parsed.contexts) ? parsed.contexts : [])
    .filter((c: any) => {
      if (!c?.sentence || typeof c.sentence !== 'string' || c.sentence.trim().length < 10) return false;
      if (isDua || isMeselOrTabir) return true;
      return highlightArabicSentence(c.sentence, canonicalWord, formsStr).some((s) => s.match);
    })
    .map((c: any, idx: number) => {
      const candidateUrl = typeof c.url === 'string' ? c.url.trim() : '';
      // ONLY keep URLs verified by our live RSS fetch or Google Search grounding
      const verifiedUrl = verifiedUrlSet.has(candidateUrl)
        ? candidateUrl
        : groundingUrls[idx] || '';
      let sourceLabel = String(c.source || '').trim();
      const looksLikeBookOrAi = /(YZ|Kitab|Edebiyat|Hikâye|Hikaye|Hitabet|İktisat|Hukuk|Roman|Eser|Diyalog)/i.test(
        sourceLabel
      );
      if (!verifiedUrl && (!sourceLabel || !looksLikeBookOrAi)) {
        sourceLabel = isDua ? 'Fusha Diyalog (YZ)' : 'Fusha Kullanım (YZ)';
      }
      return {
        sentence: String(c.sentence).trim(),
        source: sourceLabel || 'Fusha Kullanım (YZ)',
        category: validDomainSet.has(c.category) ? c.category : '',
        date: String(c.date || '').trim(),
        url: verifiedUrl,
        note: String(c.note || '').trim(),
      };
    });

  // Always prioritize verified real live press contexts FIRST (if Gemini returned them with notes, keep those;
  // otherwise prepend preFetchedPress so real media ALWAYS appears first!)
  const realPressFirst: EnrichedPressContext[] = [];
  const seenKeys = new Set<string>();
  for (const item of [...aiContexts.filter((c) => Boolean(c.url)), ...preFetchedPress]) {
    const k = stripHarakat(item.sentence).slice(0, 35);
    if (!seenKeys.has(k) && realPressFirst.length < 3) {
      seenKeys.add(k);
      realPressFirst.push(item);
    }
  }
  // If live media had < 2 contexts, fill up to 2–3 with literary/book/Fusha AI contexts
  const contexts: EnrichedPressContext[] = [...realPressFirst];
  if (contexts.length < 2) {
    for (const item of aiContexts.filter((c) => !c.url)) {
      const k = stripHarakat(item.sentence).slice(0, 35);
      if (!seenKeys.has(k) && contexts.length < 3) {
        seenKeys.add(k);
        contexts.push(item);
      }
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

  return {
    mode: 'gemini-grounded',
    quota: quotaAfter,
    data: {
      canonicalWord,
      vocalizedWord: canonicalWord,
      originalInput: params.word,
      meaning: String(parsed.meaning || '').trim(),
      nuance: String(parsed.nuance || '').trim(),
      typeTags: (Array.isArray(parsed.typeTags) ? parsed.typeTags : []).filter(
        (t: unknown): t is string => typeof t === 'string' && validTypeSet.has(t)
      ),
      domainTags: (Array.isArray(parsed.domainTags) ? parsed.domainTags : []).filter(
        (d: unknown): d is string => typeof d === 'string' && validDomainSet.has(d)
      ),
      morphology: {
        root: String((parsed.morphology as any)?.root || '').trim(),
        forms: formsStr,
        preposition:
          String((parsed.morphology as any)?.preposition || '').trim() ||
          prepositionUsages.map((u) => u.preposition).join(' / '),
      },
      prepositionUsages,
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
        apiKey,
        model,
      }),
    });

    if (!resp.ok) {
      // Static PWA host without backend API (e.g. 404/405): fall back cleanly to direct Gemini!
      if (resp.status === 404 || resp.status === 405) {
        return directMobileGeminiEnrich(params);
      }
      const err = await resp.json().catch(() => ({ error: 'YZ servisi yanıt vermedi.' }));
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
