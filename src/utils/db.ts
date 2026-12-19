import type { WordEntry } from '../types/kelimat';

const DB_NAME = 'mufredat_ar_swiss_db';
const DB_VERSION = 1;

let cachedDbPromise: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  if (cachedDbPromise) return cachedDbPromise;

  cachedDbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const database = (e.target as IDBOpenDBRequest).result;
      if (!database.objectStoreNames.contains('entries')) {
        database.createObjectStore('entries', { keyPath: 'id' });
      }
      if (!database.objectStoreNames.contains('meta')) {
        database.createObjectStore('meta', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => {
      const database = req.result;
      database.onclose = () => {
        cachedDbPromise = null;
      };
      resolve(database);
    };
    req.onerror = () => {
      cachedDbPromise = null;
      reject(req.error);
    };
  });

  return cachedDbPromise;
}

export const db = {
  async getAllEntries(): Promise<WordEntry[]> {
    const database = await openDatabase();
    return new Promise<WordEntry[]>((resolve, reject) => {
      const tx = database.transaction('entries', 'readonly');
      const req = tx.objectStore('entries').getAll();
      req.onsuccess = () => resolve((req.result as WordEntry[]) || []);
      req.onerror = () => reject(req.error);
    });
  },

  async putEntry(entry: WordEntry): Promise<WordEntry> {
    const database = await openDatabase();
    return new Promise<WordEntry>((resolve, reject) => {
      const tx = database.transaction('entries', 'readwrite');
      tx.objectStore('entries').put(entry);
      tx.oncomplete = () => resolve(entry);
      tx.onerror = () => reject(tx.error);
    });
  },

  async putEntriesBatch(entries: WordEntry[]): Promise<void> {
    const database = await openDatabase();
    return new Promise<void>((resolve, reject) => {
      const tx = database.transaction('entries', 'readwrite');
      const store = tx.objectStore('entries');
      for (const item of entries) {
        store.put(item);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },

  async replaceAllEntries(entries: WordEntry[]): Promise<void> {
    const database = await openDatabase();
    return new Promise<void>((resolve, reject) => {
      const tx = database.transaction('entries', 'readwrite');
      const store = tx.objectStore('entries');
      store.clear();
      for (const item of entries) {
        store.put(item);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },

  async deleteEntry(id: string): Promise<void> {
    const database = await openDatabase();
    return new Promise<void>((resolve, reject) => {
      const tx = database.transaction('entries', 'readwrite');
      tx.objectStore('entries').delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },

  async getMeta<T = unknown>(key: string): Promise<T | null> {
    const database = await openDatabase();
    return new Promise<T | null>((resolve, reject) => {
      const tx = database.transaction('meta', 'readonly');
      const req = tx.objectStore('meta').get(key);
      req.onsuccess = () => resolve(req.result ? (req.result.value as T) : null);
      req.onerror = () => reject(req.error);
    });
  },

  async setMeta<T = unknown>(key: string, value: T): Promise<void> {
    const database = await openDatabase();
    return new Promise<void>((resolve, reject) => {
      const tx = database.transaction('meta', 'readwrite');
      tx.objectStore('meta').put({ key, value });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },
};

export function compressImageToBlob(file: File, maxWidth = 1200, quality = 0.82): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let { width, height } = img;
      if (width > maxWidth) {
        height = Math.round((height * maxWidth) / width);
        width = maxWidth;
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas bağlamı oluşturulamadı.'));
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error('Görsel sıkıştırılamadı.'));
        },
        'image/jpeg',
        quality
      );
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function base64ToBlob(base64: string): Promise<Blob> {
  const res = await fetch(base64);
  return await res.blob();
}
