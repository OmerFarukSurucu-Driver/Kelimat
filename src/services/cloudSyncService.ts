import type { PressSource, WordEntry } from '../types/kelimat';
import { getTodayDateKey, stripHarakat } from '../utils/arabic';
import { normalizeTypeTags, sanitizeEntryContexts, sanitizeWordSenses } from '../utils/normalizeEntry';
import { normalizeSRS } from '../utils/srs';
import { getSupabaseClient } from './supabaseClient';

const MEDIA_BUCKET = 'kelimat-media';
const SIGNED_URL_TTL_SECONDS = 60 * 60 * 6; // 6 hours

interface EntryRow {
  id: string;
  user_id: string;
  word: string;
  word_plain: string;
  meaning: string;
  nuance: string;
  date_key: string;
  created_at: number;
  type_tags: unknown;
  morphology: unknown;
  preposition_usages: unknown;
  synonyms: unknown;
  antonyms: unknown;
  contexts: unknown;
  youtube_clips: unknown;
  srs: unknown;
  image_url: string | null;
  image_credit: string | null;
  image_path: string | null;
  audio_path: string | null;
  updated_at?: string;
}

function getFileExtensionForBlob(blob: Blob, fallback: string): string {
  const mime = (blob.type || '').toLowerCase();
  if (mime.includes('jpeg') || mime.includes('jpg')) return 'jpg';
  if (mime.includes('png')) return 'png';
  if (mime.includes('webp')) return 'webp';
  if (mime.includes('webm')) return 'webm';
  if (mime.includes('ogg')) return 'ogg';
  if (mime.includes('mpeg') || mime.includes('mp3')) return 'mp3';
  if (mime.includes('mp4') || mime.includes('m4a')) return 'm4a';
  if (mime.includes('wav')) return 'wav';
  return fallback;
}

async function uploadMediaBlob(
  userId: string,
  entryId: string,
  kind: 'audio' | 'image',
  blob: Blob
): Promise<{ path: string; signedUrl?: string }> {
  const sb = getSupabaseClient();
  if (!sb) throw new Error('Supabase bağlantısı kurulu değil.');
  const ext = getFileExtensionForBlob(blob, kind === 'image' ? 'jpg' : 'webm');
  const safeId = entryId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const objectPath = `${userId}/${kind}/${safeId}.${ext}`;

  const { error } = await sb.storage.from(MEDIA_BUCKET).upload(objectPath, blob, {
    upsert: true,
    contentType: blob.type || (kind === 'image' ? 'image/jpeg' : 'audio/webm'),
  });
  if (error) {
    throw new Error(`Medya yüklenemedi: ${error.message}`);
  }

  const { data: signed } = await sb.storage
    .from(MEDIA_BUCKET)
    .createSignedUrl(objectPath, SIGNED_URL_TTL_SECONDS);

  return {
    path: objectPath,
    signedUrl: signed?.signedUrl,
  };
}

function rowToWordEntry(
  row: EntryRow,
  signedUrlMap: Map<string, string>
): WordEntry {
  const morph = (row.morphology && typeof row.morphology === 'object'
    ? row.morphology
    : {}) as Record<string, unknown>;
  const rawSrs = (row.srs && typeof row.srs === 'object' ? row.srs : {}) as Record<string, unknown>;

  const resolvedAudioUrl = row.audio_path ? signedUrlMap.get(row.audio_path) : undefined;
  const resolvedImageUrl = row.image_path
    ? signedUrlMap.get(row.image_path) || row.image_url || undefined
    : row.image_url || undefined;

  const resolvedSenses = sanitizeWordSenses(morph.__senses);

  return {
    id: row.id,
    word: row.word,
    wordPlain: row.word_plain || stripHarakat(row.word),
    meaning: row.meaning || '',
    nuance: row.nuance || '',
    dateKey: row.date_key || getTodayDateKey(),
    createdAt: Number(row.created_at) || Date.now(),
    typeTags: Array.isArray(row.type_tags) ? normalizeTypeTags(row.type_tags) : [],
    domainTags: [],
    morphology: {
      root: typeof morph.root === 'string' ? morph.root : '',
      forms: typeof morph.forms === 'string' ? morph.forms : '',
      preposition: typeof morph.preposition === 'string' ? morph.preposition : '',
    },
    prepositionUsages: Array.isArray(row.preposition_usages) ? row.preposition_usages : [],
    synonyms: Array.isArray(row.synonyms) ? row.synonyms.map(String) : [],
    antonyms: Array.isArray(row.antonyms) ? row.antonyms.map(String) : [],
    contexts: sanitizeEntryContexts(row.contexts),
    senses: resolvedSenses,
    youtubeClips: Array.isArray(row.youtube_clips) ? row.youtube_clips : [],
    audioUrl: resolvedAudioUrl,
    audioPath: row.audio_path || undefined,
    imageUrl: resolvedImageUrl,
    imagePath: row.image_path || undefined,
    imageCredit: row.image_credit || undefined,
    srs: normalizeSRS(rawSrs as Partial<WordEntry['srs']>),
  };
}

function entryToRow(userId: string, entry: WordEntry): EntryRow {
  const createdAtNum = Number(entry.createdAt);
  const safeCreatedAt =
    Number.isFinite(createdAtNum) && createdAtNum > 0 ? Math.floor(createdAtNum) : Date.now();

  const cleanSenses = sanitizeWordSenses(entry.senses);
  const baseMorph = entry.morphology || { root: '', forms: '', preposition: '' };
  const storedMorph =
    cleanSenses && cleanSenses.length > 0
      ? {
          root: baseMorph.root || '',
          forms: baseMorph.forms || '',
          preposition: baseMorph.preposition || '',
          __senses: cleanSenses,
        }
      : {
          root: baseMorph.root || '',
          forms: baseMorph.forms || '',
          preposition: baseMorph.preposition || '',
        };

  return {
    id: entry.id,
    user_id: userId,
    word: entry.word,
    word_plain: entry.wordPlain || stripHarakat(entry.word),
    meaning: entry.meaning,
    nuance: entry.nuance || '',
    date_key: entry.dateKey || getTodayDateKey(),
    created_at: safeCreatedAt,
    type_tags: Array.isArray(entry.typeTags) ? entry.typeTags : [],
    morphology: storedMorph,
    preposition_usages: Array.isArray(entry.prepositionUsages) ? entry.prepositionUsages : [],
    synonyms: Array.isArray(entry.synonyms) ? entry.synonyms : [],
    antonyms: Array.isArray(entry.antonyms) ? entry.antonyms : [],
    contexts: sanitizeEntryContexts(entry.contexts),
    youtube_clips: Array.isArray(entry.youtubeClips) ? entry.youtubeClips : [],
    srs: normalizeSRS(entry.srs),
    image_url: entry.imagePath ? null : entry.imageUrl || null,
    image_credit: entry.imageCredit || null,
    image_path: entry.imagePath || null,
    audio_path: entry.audioPath || null,
    updated_at: new Date().toISOString(),
  };
}

export async function downloadCloudMediaBlob(
  path?: string,
  fallbackUrl?: string
): Promise<Blob | null> {
  if (path) {
    const sb = getSupabaseClient();
    if (sb) {
      try {
        const { data, error } = await sb.storage.from(MEDIA_BUCKET).download(path);
        if (!error && data) return data;
      } catch {
        // fall back to signed URL fetch below
      }
    }
  }
  if (fallbackUrl && /^https?:\/\//i.test(fallbackUrl)) {
    try {
      const resp = await fetch(fallbackUrl);
      if (resp.ok) return await resp.blob();
    } catch {
      return null;
    }
  }
  return null;
}

export async function fetchCloudEntries(userId: string): Promise<WordEntry[]> {
  const sb = getSupabaseClient();
  if (!sb) throw new Error('Supabase bağlantısı kurulu değil.');

  const { data, error } = await sb
    .from('entries')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });

  if (error) {
    throw new Error(`Bulut kayıtları alınamadı: ${error.message}`);
  }

  const rows = (data || []) as EntryRow[];
  const mediaPaths: string[] = [];
  for (const r of rows) {
    if (r.audio_path) mediaPaths.push(r.audio_path);
    if (r.image_path) mediaPaths.push(r.image_path);
  }

  const signedUrlMap = new Map<string, string>();
  if (mediaPaths.length > 0) {
    // Batch create signed URLs (chunks of 80)
    for (let i = 0; i < mediaPaths.length; i += 80) {
      const chunk = mediaPaths.slice(i, i + 80);
      const { data: signedList } = await sb.storage
        .from(MEDIA_BUCKET)
        .createSignedUrls(chunk, SIGNED_URL_TTL_SECONDS);
      if (Array.isArray(signedList)) {
        for (const item of signedList) {
          if (item.path && item.signedUrl) {
            signedUrlMap.set(item.path, item.signedUrl);
          }
        }
      }
    }
  }

  return rows.map((r) => rowToWordEntry(r, signedUrlMap));
}

export async function upsertCloudEntry(userId: string, entry: WordEntry): Promise<WordEntry> {
  const sb = getSupabaseClient();
  if (!sb) throw new Error('Supabase bağlantısı kurulu değil.');

  let nextEntry: WordEntry = {
    ...entry,
    wordPlain: stripHarakat(entry.word),
  };

  // Upload new local audio blob to private Supabase Storage if present
  if (nextEntry.audioBlob) {
    try {
      const uploaded = await uploadMediaBlob(userId, nextEntry.id, 'audio', nextEntry.audioBlob);
      nextEntry = {
        ...nextEntry,
        audioBlob: uploaded.signedUrl ? undefined : nextEntry.audioBlob,
        audioPath: uploaded.path,
        audioUrl: uploaded.signedUrl || nextEntry.audioUrl,
      };
    } catch (mediaErr) {
      console.warn('Audio upload skipped:', mediaErr);
    }
  } else if (!nextEntry.audioUrl && nextEntry.audioPath) {
    // User explicitly removed audio
    await sb.storage.from(MEDIA_BUCKET).remove([nextEntry.audioPath]).catch(() => {});
    nextEntry = { ...nextEntry, audioPath: undefined };
  }

  // Upload new local image blob to private Supabase Storage if present
  if (nextEntry.imageBlob) {
    try {
      const uploaded = await uploadMediaBlob(userId, nextEntry.id, 'image', nextEntry.imageBlob);
      nextEntry = {
        ...nextEntry,
        imageBlob: uploaded.signedUrl ? undefined : nextEntry.imageBlob,
        imagePath: uploaded.path,
        imageUrl: uploaded.signedUrl || nextEntry.imageUrl,
      };
    } catch (mediaErr) {
      console.warn('Image upload skipped:', mediaErr);
    }
  } else if (!nextEntry.imageUrl && nextEntry.imagePath) {
    await sb.storage.from(MEDIA_BUCKET).remove([nextEntry.imagePath]).catch(() => {});
    nextEntry = { ...nextEntry, imagePath: undefined };
  }

  const { data: sessionData } = await sb.auth.getSession();
  const activeUserId = sessionData.session?.user?.id || userId;
  if (!sessionData.session) {
    throw new Error('Oturumunuz sona ermiş. Lütfen çıkış yapıp tekrar giriş yapın.');
  }

  const row = entryToRow(activeUserId, nextEntry);
  const { data: upsertedRows, error } = await sb
    .from('entries')
    .upsert(row, { onConflict: 'user_id,id' })
    .select('id');

  if (error) {
    // Fallback to direct update in case the table constraint differs from (user_id,id)
    const { id: _rowId, user_id: _rowUserId, ...updateFields } = row;
    const { data: updatedRows, error: updateErr } = await sb
      .from('entries')
      .update(updateFields)
      .eq('user_id', activeUserId)
      .eq('id', row.id)
      .select('id');

    if (updateErr || !updatedRows || updatedRows.length === 0) {
      const detail = error.message || updateErr?.message || 'Bilinmeyen veritabanı hatası';
      throw new Error(`Kayıt buluta kaydedilemedi: ${detail}`);
    }
  } else if (!upsertedRows || upsertedRows.length === 0) {
    throw new Error(
      'Kayıt güncellenemedi (RLS update yetkisi eksik olabilir — Supabase SQL şemasını kontrol edin).'
    );
  }

  return nextEntry;
}

export async function upsertCloudEntriesBatch(
  userId: string,
  entries: WordEntry[]
): Promise<WordEntry[]> {
  const sb = getSupabaseClient();
  if (!sb) throw new Error('Supabase bağlantısı kurulu değil.');
  if (entries.length === 0) return [];

  const prepared: WordEntry[] = [];
  for (const entry of entries) {
    let next = { ...entry, wordPlain: stripHarakat(entry.word) };
    if (next.audioBlob) {
      try {
        const up = await uploadMediaBlob(userId, next.id, 'audio', next.audioBlob);
        next = {
          ...next,
          audioBlob: up.signedUrl ? undefined : next.audioBlob,
          audioPath: up.path,
          audioUrl: up.signedUrl || next.audioUrl,
        };
      } catch {
        // continue even if storage bucket is not yet created
      }
    }
    if (next.imageBlob) {
      try {
        const up = await uploadMediaBlob(userId, next.id, 'image', next.imageBlob);
        next = {
          ...next,
          imageBlob: up.signedUrl ? undefined : next.imageBlob,
          imagePath: up.path,
          imageUrl: up.signedUrl || next.imageUrl,
        };
      } catch {
        // continue
      }
    }
    prepared.push(next);
  }

  // Upsert in chunks of 50 rows
  for (let i = 0; i < prepared.length; i += 50) {
    const chunkRows = prepared.slice(i, i + 50).map((e) => entryToRow(userId, e));
    const { error } = await sb.from('entries').upsert(chunkRows, { onConflict: 'user_id,id' });
    if (error) {
      throw new Error(`Toplu bulut aktarımı başarısız: ${error.message}`);
    }
  }

  return prepared;
}

export async function deleteCloudEntry(userId: string, entry: WordEntry): Promise<void> {
  const sb = getSupabaseClient();
  if (!sb) throw new Error('Supabase bağlantısı kurulu değil.');

  const { error } = await sb
    .from('entries')
    .delete()
    .eq('user_id', userId)
    .eq('id', entry.id);

  if (error) {
    throw new Error(`Kayıt silinemedi: ${error.message}`);
  }

  const mediaToRemove = [entry.audioPath, entry.imagePath].filter(Boolean) as string[];
  if (mediaToRemove.length > 0) {
    await sb.storage.from(MEDIA_BUCKET).remove(mediaToRemove).catch(() => {});
  }
}

export async function fetchCloudPressSources(userId: string): Promise<PressSource[]> {
  const sb = getSupabaseClient();
  if (!sb) return [];
  const { data, error } = await sb
    .from('user_settings')
    .select('custom_press_sources')
    .eq('user_id', userId)
    .maybeSingle();

  if (error || !data) return [];
  return Array.isArray(data.custom_press_sources) ? (data.custom_press_sources as PressSource[]) : [];
}

export async function saveCloudPressSources(
  userId: string,
  sources: PressSource[]
): Promise<void> {
  const sb = getSupabaseClient();
  if (!sb) return;
  await sb.from('user_settings').upsert(
    {
      user_id: userId,
      custom_press_sources: sources,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'user_id' }
  );
}
