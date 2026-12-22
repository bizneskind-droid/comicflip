import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { ComicFlipError } from '../core/errors';

const PAGES_DB_NAME = 'ComicFlipPages';
const PAGES_DB_VERSION = 1;
const PAGES_STORE = 'pages';

interface StoredPageRecord {
  key: string;
  bookId: string;
  page?: number;
  blob: Blob;
}

let pagesDbPromise: Promise<IDBDatabase> | null = null;

function openPagesDb(): Promise<IDBDatabase> {
  if (!pagesDbPromise) {
    pagesDbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = globalThis.indexedDB.open(PAGES_DB_NAME, PAGES_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(PAGES_STORE)) {
          const store = db.createObjectStore(PAGES_STORE, { keyPath: 'key' });
          store.createIndex('bookId', 'bookId', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        pagesDbPromise = null;
        reject(req.error ?? new Error('Failed to open ComicFlipPages DB'));
      };
    });
  }
  return pagesDbPromise;
}

function pageKey(bookId: string, page: number): string {
  return `${bookId}:${page}`;
}

function nativePagePath(bookId: string, page: number): string {
  return `books/${encodeURIComponent(bookId)}/pages/${page}.bin`;
}

function nativeBookDir(bookId: string): string {
  return `books/${encodeURIComponent(bookId)}`;
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBlob(base64: string, mime = 'application/octet-stream'): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

function isQuotaError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'QuotaExceededError';
}

async function putWebRecord(record: StoredPageRecord): Promise<void> {
  const db = await openPagesDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(PAGES_STORE, 'readwrite');
    tx.objectStore(PAGES_STORE).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => {
      const err = tx.error;
      if (isQuotaError(err)) {
        reject(new ComicFlipError('STORAGE_QUOTA_EXCEEDED', 'Storage quota exceeded'));
      } else {
        reject(err ?? new Error('Failed to store page blob'));
      }
    };
  });
}

async function getWebRecord(key: string): Promise<Blob | null> {
  const db = await openPagesDb();
  return new Promise<Blob | null>((resolve, reject) => {
    const tx = db.transaction(PAGES_STORE, 'readonly');
    const req = tx.objectStore(PAGES_STORE).get(key);
    req.onsuccess = () => {
      const rec = req.result as StoredPageRecord | undefined;
      resolve(rec ? rec.blob : null);
    };
    req.onerror = () => reject(req.error ?? new Error('Failed to read page blob'));
  });
}

async function deleteWebKey(key: string): Promise<void> {
  const db = await openPagesDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(PAGES_STORE, 'readwrite');
    tx.objectStore(PAGES_STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to delete page blob'));
  });
}

async function deleteWebBook(bookId: string): Promise<void> {
  const db = await openPagesDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(PAGES_STORE, 'readwrite');
    const idx = tx.objectStore(PAGES_STORE).index('bookId');
    const req = idx.openCursor(IDBKeyRange.only(bookId));
    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor) {
        cursor.delete();
        cursor.continue();
      }
    };
    req.onerror = () => reject(req.error ?? new Error('Failed to delete book pages'));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to commit page deletion'));
  });
}

const isNative = (): boolean => Capacitor.isNativePlatform();

export const blobStorage = {
  async savePageBlob(bookId: string, page: number, blob: Blob): Promise<void> {
    if (isNative()) {
      const data = await blobToBase64(blob);
      await Filesystem.writeFile({
        path: nativePagePath(bookId, page),
        data,
        directory: Directory.Data,
        recursive: true,
      });
      return;
    }
    await putWebRecord({ key: pageKey(bookId, page), bookId, page, blob });
  },

  async getPageBlob(bookId: string, page: number): Promise<Blob | null> {
    if (isNative()) {
      try {
        const res = await Filesystem.readFile({
          path: nativePagePath(bookId, page),
          directory: Directory.Data,
        });
        if (res.data instanceof Blob) return res.data;
        return base64ToBlob(res.data);
      } catch {
        return null;
      }
    }
    return getWebRecord(pageKey(bookId, page));
  },

  async deleteBookPages(bookId: string): Promise<void> {
    if (isNative()) {
      try {
        await Filesystem.rmdir({
          path: nativeBookDir(bookId),
          directory: Directory.Data,
          recursive: true,
        });
      } catch {
        // Directory may not exist; ignore.
      }
      return;
    }
    await deleteWebBook(bookId);
  },

  async saveFile(path: string, blob: Blob): Promise<void> {
    if (isNative()) {
      const data = await blobToBase64(blob);
      await Filesystem.writeFile({
        path,
        data,
        directory: Directory.Data,
        recursive: true,
      });
      return;
    }
    await putWebRecord({ key: `file:${path}`, bookId: '__files__', blob });
  },

  async getFile(path: string): Promise<Blob | null> {
    if (isNative()) {
      try {
        const res = await Filesystem.readFile({ path, directory: Directory.Data });
        if (res.data instanceof Blob) return res.data;
        return base64ToBlob(res.data);
      } catch {
        return null;
      }
    }
    return getWebRecord(`file:${path}`);
  },

  async deleteFile(path: string): Promise<void> {
    if (isNative()) {
      try {
        await Filesystem.deleteFile({ path, directory: Directory.Data });
      } catch {
        // File may not exist; ignore.
      }
      return;
    }
    await deleteWebKey(`file:${path}`);
  },
};
