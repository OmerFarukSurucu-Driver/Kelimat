import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const STORAGE_URL_KEY = 'kelimat_supabase_url';
const STORAGE_ANON_KEY = 'kelimat_supabase_anon_key';

let cachedClient: SupabaseClient | null = null;
let cachedSignature = '';

function cleanVal(v?: string | null): string {
  return (v || '')
    .replace(/[\u200B-\u200D\uFEFF\r\n\t\s]+/g, '')
    .replace(/^["'`]+|["'`]+$/g, '')
    .trim();
}

export function getSupabaseConfig(): { url: string; anonKey: string; source: 'env' | 'local' | 'none' } {
  const envUrl = cleanVal(import.meta.env.VITE_SUPABASE_URL as string | undefined);
  const envAnon = cleanVal(import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined);
  if (envUrl && envAnon) {
    return { url: envUrl, anonKey: envAnon, source: 'env' };
  }

  try {
    const localUrl = cleanVal(localStorage.getItem(STORAGE_URL_KEY));
    const localAnon = cleanVal(localStorage.getItem(STORAGE_ANON_KEY));
    if (localUrl && localAnon) {
      return { url: localUrl, anonKey: localAnon, source: 'local' };
    }
  } catch {
    // ignore storage errors
  }

  return { url: '', anonKey: '', source: 'none' };
}

export function isSupabaseConfigured(): boolean {
  const { url, anonKey } = getSupabaseConfig();
  return Boolean(url.startsWith('https://') && anonKey.length >= 20);
}

export function saveLocalSupabaseConfig(url: string, anonKey: string): void {
  const cleanedUrl = cleanVal(url).replace(/\/+$/, '');
  const cleanedAnon = cleanVal(anonKey);
  try {
    if (cleanedUrl && cleanedAnon) {
      localStorage.setItem(STORAGE_URL_KEY, cleanedUrl);
      localStorage.setItem(STORAGE_ANON_KEY, cleanedAnon);
    } else {
      localStorage.removeItem(STORAGE_URL_KEY);
      localStorage.removeItem(STORAGE_ANON_KEY);
    }
  } catch {
    // ignore storage errors
  }
  cachedClient = null;
  cachedSignature = '';
}

export function getSupabaseClient(): SupabaseClient | null {
  const { url, anonKey } = getSupabaseConfig();
  if (!url.startsWith('https://') || anonKey.length < 20) {
    return null;
  }
  const sig = `${url}|${anonKey.slice(-10)}`;
  if (cachedClient && cachedSignature === sig) {
    return cachedClient;
  }
  cachedClient = createClient(url, anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storageKey: 'kelimat-supabase-auth-v1',
    },
  });
  cachedSignature = sig;
  return cachedClient;
}
