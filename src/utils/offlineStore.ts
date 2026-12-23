import type { PressSource, WordEntry } from '../types/kelimat';
import { sanitizeEntryContexts } from './normalizeEntry';

const OFFLINE_DB_NAME = 'kelimat_offline_v1';
const OFFLINE_DB_VERSION = 1;

export interface OfflineSnapshot {
  userId: string;
  entries: WordEntry[];
  customSources: PressSource[];
  updatedAt: number;
}

export interface OfflineOutboxItem {
  key: string; // `${userId}:${entryId}`
  userId: string;
  entryId: string;
  op: 'upsert' | 'delete';
  entry?: WordEntry;
  deletedAudioPath?: string;
  deletedImagePath?: string;
  updatedAt: number;
}

let cachedPromise: Promise<IDBDatabase> | null = null;

function openOfflineDB(): Promise<IDBDatabase> {
  if (cachedPromise) return cachedPromise;

  cachedPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(OFFLINE_DB_NAME, OFFLINE_DB_VERSION);
    req.onupgradeneeded = (e) => {
      const database = (e.target as IDBOpenDBRequest).result;
      if (!database.objectStoreNames.contains('snapshots')) {
        database.createObjectStore('snapshots', { keyPath: 'userId' });
      }
      if (!database.objectStoreNames.contains('outbox')) {
        const store = database.createObjectStore('outbox', { keyPath: 'key' });
        store.createIndex('byUser', 'userId', { unique: false });
      }
    };
    req.onsuccess = () => {
      const database = req.result;
      database.onclose = () => {
        cachedPromise = null;
      };
      resolve(database);
    };
    req.onerror = () => {
      cachedPromise = null;
      reject(req.error);
    };
  });

  return cachedPromise;
}

function outboxKey(userId: string, entryId: string): string {
  return `${userId}:${entryId}`;
}

export async function loadOfflineSnapshot(userId: string): Promise<OfflineSnapshot | null> {
  try {
    const database = await openOfflineDB();
    return await new Promise<OfflineSnapshot | null>((resolve, reject) => {
      const tx = database.transaction('snapshots', 'readonly');
      const req = tx.objectStore('snapshots').get(userId);
      req.onsuccess = () => {
        const snap = (req.result as OfflineSnapshot) || null;
        if (!snap) {
          resolve(null);
          return;
        }
        resolve({
          ...snap,
          entries: Array.isArray(snap.entries)
            ? snap.entries.map((e) => ({
                ...e,
                contexts: sanitizeEntryContexts(e.contexts),
              }))
            : [],
        });
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function saveOfflineSnapshot(
  userId: string,
  entries: WordEntry[],
  customSources: PressSource[]
): Promise<void> {
  try {
    const database = await openOfflineDB();
    const snapshot: OfflineSnapshot = {
      userId,
      entries,
      customSources,
      updatedAt: Date.now(),
    };
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction('snapshots', 'readwrite');
      tx.objectStore('snapshots').put(snapshot);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore storage quota/privacy mode failures gracefully
  }
}

export async function getOfflineOutbox(userId: string): Promise<OfflineOutboxItem[]> {
  try {
    const database = await openOfflineDB();
    return await new Promise<OfflineOutboxItem[]>((resolve, reject) => {
      const tx = database.transaction('outbox', 'readonly');
      const idx = tx.objectStore('outbox').index('byUser');
      const req = idx.getAll(IDBKeyRange.only(userId));
      req.onsuccess = () => {
        const list = ((req.result as OfflineOutboxItem[]) || []).sort(
          (a, b) => a.updatedAt - b.updatedAt
        );
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function enqueueOfflineUpsert(userId: string, entry: WordEntry): Promise<void> {
  try {
    const database = await openOfflineDB();
    const item: OfflineOutboxItem = {
      key: outboxKey(userId, entry.id),
      userId,
      entryId: entry.id,
      op: 'upsert',
      entry,
      updatedAt: Date.now(),
    };
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction('outbox', 'readwrite');
      tx.objectStore('outbox').put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function enqueueOfflineDelete(userId: string, entry: WordEntry): Promise<void> {
  try {
    const database = await openOfflineDB();
    const item: OfflineOutboxItem = {
      key: outboxKey(userId, entry.id),
      userId,
      entryId: entry.id,
      op: 'delete',
      deletedAudioPath: entry.audioPath,
      deletedImagePath: entry.imagePath,
      updatedAt: Date.now(),
    };
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction('outbox', 'readwrite');
      tx.objectStore('outbox').put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function removeOfflineOutboxItem(userId: string, entryId: string): Promise<void> {
  try {
    const database = await openOfflineDB();
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction('outbox', 'readwrite');
      tx.objectStore('outbox').delete(outboxKey(userId, entryId));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

/**
 * Overlays pending local offline changes (upserts & deletes) onto a base list of entries
 * so unsynced offline edits/reviews are NEVER lost when refreshing from cache or cloud.
 */
export function applyOutboxToEntries(
  baseEntries: WordEntry[],
  outbox: OfflineOutboxItem[]
): WordEntry[] {
  if (outbox.length === 0) return baseEntries;
  const map = new Map<string, WordEntry>(baseEntries.map((e) => [e.id, e]));
  for (const item of outbox) {
    if (item.op === 'delete') {
      map.delete(item.entryId);
    } else if (item.op === 'upsert' && item.entry) {
      map.set(item.entryId, item.entry);
    }
  }
  return Array.from(map.values()).sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * Flushes all pending offline changes for a user to Supabase in chronological order.
 * Any item that succeeds is removed from the outbox; items that fail stay queued for retry.
 */
export async function flushOfflineOutbox(
  userId: string,
  upsertFn: (uid: string, entry: WordEntry) => Promise<WordEntry>,
  deleteFn: (uid: string, entry: WordEntry) => Promise<void>
): Promise<{
  flushedCount: number;
  remainingOutbox: OfflineOutboxItem[];
}> {
  const queue = await getOfflineOutbox(userId);
  if (queue.length === 0) {
    return { flushedCount: 0, remainingOutbox: [] };
  }

  let flushedCount = 0;
  const remainingOutbox: OfflineOutboxItem[] = [];

  for (const item of queue) {
    try {
      if (item.op === 'upsert' && item.entry) {
        await upsertFn(userId, item.entry);
      } else if (item.op === 'delete') {
        await deleteFn(userId, {
          id: item.entryId,
          word: '',
          wordPlain: '',
          meaning: '',
          nuance: '',
          dateKey: '',
          createdAt: 0,
          typeTags: [],
          domainTags: [],
          morphology: { root: '', forms: '', preposition: '' },
          synonyms: [],
          antonyms: [],
          contexts: [],
          audioPath: item.deletedAudioPath,
          imagePath: item.deletedImagePath,
          srs: {
            status: 'new',
            nextReview: 0,
            interval: 0,
            easeFactor: 2.5,
            reps: 0,
            lapses: 0,
          },
        });
      }
      await removeOfflineOutboxItem(userId, item.entryId);
      flushedCount++;
    } catch {
      remainingOutbox.push(item);
    }
  }

  return { flushedCount, remainingOutbox };
}
