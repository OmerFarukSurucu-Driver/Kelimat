/**
 * KELİMAT — CONCRETE NOUN AUTO-PHOTO RESOLVER
 * Fetches verified, encyclopedically accurate open-license photographs from
 * Wikipedia (EN & AR) and Wikimedia Commons for physical, concrete Arabic nouns.
 *
 * Works identically in Browser/PWA, Capacitor Android WebView, and Node.js
 * with zero API keys and zero CORS preflight issues.
 */

export interface ConcreteVisualHint {
  isConcrete: boolean;
  englishQuery?: string;
  arabicTitle?: string;
}

export interface ResolvedConcreteImage {
  imageUrl: string;
  imageCredit: string;
}

const NON_PHOTO_FILENAME_RE =
  /(Flag_of_|Coat_of_arms|Emblem_of_|Seal_of_|Locator_map|Map_of_|_map\.|BlankMap|Location_|Diagram|Schema|Chart|Graph|Icon|Logo|Commons-logo|Wikipedia-logo|Wikimedia-logo|Wiki_letter|Ambox|Padlock|Disambig|Question_book|Edit-clear|Crystal_Clear|Nuvola|Symbol_|Stub|Signature|Autograph|Alphabet|Letter_|Calligraphy|Arabic_script|Manuscript|Page_\d|Title_page|Book_cover|Portrait_of_|Silhouette|Outline_of_)/i;

const BAD_EXT_RE = /\.(svg|pdf|djvu|tif|tiff|ogg|ogv|webm|gif)(?:\?|$)/i;

function isGoodConcretePhotoUrl(rawUrl?: string, width?: number, height?: number): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith('https://')) return false;

  let pathname = '';
  try {
    const u = new URL(trimmed);
    const host = u.hostname.toLowerCase();
    if (!host.endsWith('.wikimedia.org') && !host.endsWith('.wikipedia.org')) {
      return false;
    }
    pathname = decodeURIComponent(u.pathname);
  } catch {
    return false;
  }

  const fileName = pathname.split('/').pop() || pathname;
  if (BAD_EXT_RE.test(fileName)) return false;
  // Also reject Wikimedia SVG thumbnails rendered to PNG (e.g., "...Foo.svg/500px-Foo.svg.png")
  if (/\.svg\//i.test(pathname) || /\.svg\.png$/i.test(fileName)) return false;
  if (NON_PHOTO_FILENAME_RE.test(fileName)) return false;

  if (typeof width === 'number' && typeof height === 'number' && width > 0 && height > 0) {
    if (width < 160 || height < 110) return false;
    const ratio = width / height;
    if (ratio > 3.2 || ratio < 0.32) return false;
  }

  return true;
}

function buildFetchOptions(signal: AbortSignal): RequestInit {
  // In browser/WebView, keep it a simple CORS GET (no custom User-Agent header!)
  // In Node.js dev server, include a polite Wikimedia User-Agent header.
  if (typeof window === 'undefined') {
    return {
      signal,
      headers: {
        'User-Agent': 'KelimatApp/11.0 (https://github.com/OmerFarukSurucu-Driver/Kelimat)',
        Accept: 'application/json',
      },
    };
  }
  return { signal };
}

interface MediaWikiPage {
  pageid?: number;
  missing?: unknown;
  title?: string;
  index?: number;
  thumbnail?: { source?: string; width?: number; height?: number };
  pageprops?: { disambiguation?: unknown };
  imageinfo?: Array<{
    thumburl?: string;
    url?: string;
    mime?: string;
    thumbwidth?: number;
    thumbheight?: number;
    width?: number;
    height?: number;
  }>;
}

async function fetchWikipediaExactPhoto(
  lang: 'en' | 'ar',
  title: string,
  signal: AbortSignal
): Promise<ResolvedConcreteImage | null> {
  const cleanTitle = title.trim();
  if (!cleanTitle) return null;

  const url =
    `https://${lang}.wikipedia.org/w/api.php` +
    `?action=query&titles=${encodeURIComponent(cleanTitle)}` +
    `&redirects=1&prop=pageimages|pageprops&piprop=thumbnail&pithumbsize=560` +
    `&pilicense=free&format=json&origin=*`;

  try {
    const resp = await fetch(url, buildFetchOptions(signal));
    if (!resp.ok) return null;
    const json = (await resp.json()) as { query?: { pages?: Record<string, MediaWikiPage> } };
    const pages = Object.values(json?.query?.pages || {});
    for (const p of pages) {
      if (!p || p.missing !== undefined || p.pageprops?.disambiguation !== undefined) continue;
      const thumb = p.thumbnail;
      if (thumb?.source && isGoodConcretePhotoUrl(thumb.source, thumb.width, thumb.height)) {
        return {
          imageUrl: thumb.source,
          imageCredit: `Wikimedia Commons (${lang === 'en' ? 'Wikipedia' : 'ويكيبيديا'})`,
        };
      }
    }
  } catch {
    // ignore timeout / network error
  }
  return null;
}

async function fetchWikipediaSearchPhoto(
  lang: 'en' | 'ar',
  query: string,
  signal: AbortSignal
): Promise<ResolvedConcreteImage | null> {
  const cleanQuery = query.trim();
  if (!cleanQuery) return null;

  const url =
    `https://${lang}.wikipedia.org/w/api.php` +
    `?action=query&generator=search&gsrsearch=${encodeURIComponent(cleanQuery)}` +
    `&gsrlimit=4&prop=pageimages|pageprops&piprop=thumbnail&pithumbsize=560` +
    `&pilicense=free&format=json&origin=*`;

  try {
    const resp = await fetch(url, buildFetchOptions(signal));
    if (!resp.ok) return null;
    const json = (await resp.json()) as { query?: { pages?: Record<string, MediaWikiPage> } };
    const pages = Object.values(json?.query?.pages || {}).sort(
      (a, b) => (a.index ?? 99) - (b.index ?? 99)
    );
    for (const p of pages) {
      if (!p || p.pageprops?.disambiguation !== undefined) continue;
      const thumb = p.thumbnail;
      if (thumb?.source && isGoodConcretePhotoUrl(thumb.source, thumb.width, thumb.height)) {
        return {
          imageUrl: thumb.source,
          imageCredit: `Wikimedia Commons (${lang === 'en' ? 'Wikipedia' : 'ويكيبيديا'})`,
        };
      }
    }
  } catch {
    // ignore timeout / network error
  }
  return null;
}

async function fetchWikimediaCommonsPhoto(
  query: string,
  signal: AbortSignal
): Promise<ResolvedConcreteImage | null> {
  const cleanQuery = query.trim();
  if (!cleanQuery) return null;

  const url =
    `https://commons.wikimedia.org/w/api.php` +
    `?action=query&generator=search&gsrnamespace=6` +
    `&gsrsearch=${encodeURIComponent(`${cleanQuery} filetype:bitmap`)}` +
    `&gsrlimit=5&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=560&format=json&origin=*`;

  try {
    const resp = await fetch(url, buildFetchOptions(signal));
    if (!resp.ok) return null;
    const json = (await resp.json()) as { query?: { pages?: Record<string, MediaWikiPage> } };
    const pages = Object.values(json?.query?.pages || {}).sort(
      (a, b) => (a.index ?? 99) - (b.index ?? 99)
    );
    for (const p of pages) {
      const info = p?.imageinfo?.[0];
      if (!info) continue;
      const mime = String(info.mime || '').toLowerCase();
      if (mime !== 'image/jpeg' && mime !== 'image/png' && mime !== 'image/webp') continue;
      const candidateUrl = info.thumburl || info.url;
      const w = info.thumbwidth || info.width;
      const h = info.thumbheight || info.height;
      if (candidateUrl && isGoodConcretePhotoUrl(candidateUrl, w, h)) {
        return {
          imageUrl: candidateUrl,
          imageCredit: 'Wikimedia Commons',
        };
      }
    }
  } catch {
    // ignore timeout / network error
  }
  return null;
}

/**
 * Checks whether the resolved entry tags permit auto-fetching a concrete noun photograph.
 * Strictly allows concrete nouns ("İsim") and rejects verbs, idioms, proverbs, frames, and prayers.
 */
export function isEligibleForConcretePhoto(typeTags: string[] = []): boolean {
  if (!Array.isArray(typeTags) || typeTags.length === 0) return false;
  const forbidden = new Set(['Tabir', 'Kalıp', 'Mesel', 'Dua / Nezaket']);
  if (typeTags.some((t) => forbidden.has(t))) return false;
  if (!typeTags.includes('İsim')) return false;
  if ((typeTags.includes('Fiil') || typeTags.includes('Harf-i Cerli Fiil')) && !typeTags.includes('Ecnâs')) {
    return false;
  }
  return true;
}

/**
 * Resolves an accurate, open-license photograph for a concrete physical Arabic noun.
 * Hard-capped at 4.5s so it never delays analysis; returns null gracefully if no clean photo is found.
 */
export async function resolveConcreteNounImage(
  hint: ConcreteVisualHint | null | undefined,
  typeTags: string[] = []
): Promise<ResolvedConcreteImage | null> {
  if (!hint || !hint.isConcrete) return null;
  if (!isEligibleForConcretePhoto(typeTags)) return null;

  const englishQuery = String(hint.englishQuery || '').trim();
  const arabicTitle = String(hint.arabicTitle || '').trim();
  if (!englishQuery && !arabicTitle) return null;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4500);
  try {
    // Stage 1: Exact English Wikipedia article (highest accuracy for tangible objects/animals/plants)
    if (englishQuery) {
      const enExact = await fetchWikipediaExactPhoto('en', englishQuery, ctrl.signal);
      if (enExact) return enExact;
    }

    // Stage 2: Exact Arabic Wikipedia article (great for Arabic/Islamic cultural objects like دلة، محراب، عقال)
    if (arabicTitle) {
      const arExact = await fetchWikipediaExactPhoto('ar', arabicTitle, ctrl.signal);
      if (arExact) return arExact;
    }

    // Stage 3: English Wikipedia search + pageimages (handles slightly different capitalization/titles)
    if (englishQuery) {
      const enSearch = await fetchWikipediaSearchPhoto('en', englishQuery, ctrl.signal);
      if (enSearch) return enSearch;
    }

    // Stage 4: Wikimedia Commons direct bitmap file search
    const commonsQuery = englishQuery || arabicTitle;
    if (commonsQuery) {
      const commonsHit = await fetchWikimediaCommonsPhoto(commonsQuery, ctrl.signal);
      if (commonsHit) return commonsHit;
    }

    return null;
  } finally {
    clearTimeout(timer);
  }
}
