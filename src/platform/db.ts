import type {
  BookRecord,
  PageCvAnalysis,
  PageTranslationResult,
  ReadingHistoryEntry,
  ReadingStatus,
  SeriesGlossary,
} from '../core/types';

export const DB_NAME = 'ComicFlipDB';
export const DB_VERSION = 1;

export interface CvCacheRecord {
  key: string;
  bookId: string;
  page: number;
  analysis: PageCvAnalysis;
  updatedAt: number;
}

export interface AiCacheRecord {
  key: string;
  bookId: string;
  page: number;
  result: PageTranslationResult;
  created: number;
}

export interface CoverRecord {
  key: string;
  bookId?: string;
  blob: Blob;
  updatedAt: number;
}

function reqToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

function deleteByIndexKey(index: IDBIndex, key: IDBValidKey): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const req = index.openCursor(IDBKeyRange.only(key));
    req.onerror = () => reject(req.error ?? new Error('Cursor failed'));
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve();
        return;
      }
      cursor.delete();
      cursor.continue();
    };
  });
}

let dbPromise: Promise<IDBDatabase> | null = null;

export function openComicFlipDB(name = DB_NAME): Promise<IDBDatabase> {
  if (name === DB_NAME && dbPromise) return dbPromise;

  const promise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = globalThis.indexedDB.open(name, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('books')) {
        const books = db.createObjectStore('books', { keyPath: 'id' });
        books.createIndex('seriesKey', 'seriesKey', { unique: false });
        books.createIndex('status', 'status', { unique: false });
        books.createIndex('lastReadAt', 'lastReadAt', { unique: false });
      }
      if (!db.objectStoreNames.contains('history')) {
        const history = db.createObjectStore('history', { autoIncrement: true });
        history.createIndex('bookId', 'bookId', { unique: false });
        history.createIndex('timestamp', 'timestamp', { unique: false });
      }
      if (!db.objectStoreNames.contains('glossaries')) {
        db.createObjectStore('glossaries', { keyPath: 'seriesKey' });
      }
      if (!db.objectStoreNames.contains('cv_cache')) {
        const cv = db.createObjectStore('cv_cache', { keyPath: 'key' });
        cv.createIndex('bookId', 'bookId', { unique: false });
      }
      if (!db.objectStoreNames.contains('ai_cache')) {
        const ai = db.createObjectStore('ai_cache', { keyPath: 'key' });
        ai.createIndex('bookId', 'bookId', { unique: false });
        ai.createIndex('created', 'created', { unique: false });
      }
      if (!db.objectStoreNames.contains('covers')) {
        db.createObjectStore('covers', { keyPath: 'key' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      if (name === DB_NAME) dbPromise = null;
      reject(request.error ?? new Error('Failed to open ComicFlipDB'));
    };
  });

  if (name === DB_NAME) dbPromise = promise;
  return promise;
}

export function closeComicFlipDB(): void {
  if (!dbPromise) return;
  const current = dbPromise;
  dbPromise = null;
  void current.then((db) => db.close());
}

export const comicFlipDb = {
  async putBook(book: BookRecord): Promise<void> {
    const db = await openComicFlipDB();
    const tx = db.transaction('books', 'readwrite');
    tx.objectStore('books').put(book);
    await txDone(tx);
  },

  async getBook(id: string): Promise<BookRecord | undefined> {
    const db = await openComicFlipDB();
    const tx = db.transaction('books', 'readonly');
    return reqToPromise(tx.objectStore('books').get(id)) as Promise<BookRecord | undefined>;
  },

  async getAllBooks(): Promise<BookRecord[]> {
    const db = await openComicFlipDB();
    const tx = db.transaction('books', 'readonly');
    return reqToPromise(tx.objectStore('books').getAll()) as Promise<BookRecord[]>;
  },

  async getBooksBySeries(seriesKey: string): Promise<BookRecord[]> {
    const db = await openComicFlipDB();
    const tx = db.transaction('books', 'readonly');
    return reqToPromise(
      tx.objectStore('books').index('seriesKey').getAll(IDBKeyRange.only(seriesKey)),
    ) as Promise<BookRecord[]>;
  },

  async getBooksByStatus(status: ReadingStatus): Promise<BookRecord[]> {
    const db = await openComicFlipDB();
    const tx = db.transaction('books', 'readonly');
    return reqToPromise(
      tx.objectStore('books').index('status').getAll(IDBKeyRange.only(status)),
    ) as Promise<BookRecord[]>;
  },

  async addHistory(entry: ReadingHistoryEntry): Promise<void> {
    const db = await openComicFlipDB();
    const tx = db.transaction('history', 'readwrite');
    tx.objectStore('history').add(entry);
    await txDone(tx);
  },

  async getHistoryForBook(bookId: string): Promise<ReadingHistoryEntry[]> {
    const db = await openComicFlipDB();
    const tx = db.transaction('history', 'readonly');
    return reqToPromise(
      tx.objectStore('history').index('bookId').getAll(IDBKeyRange.only(bookId)),
    ) as Promise<ReadingHistoryEntry[]>;
  },

  async putGlossary(glossary: SeriesGlossary): Promise<void> {
    const db = await openComicFlipDB();
    const tx = db.transaction('glossaries', 'readwrite');
    tx.objectStore('glossaries').put(glossary);
    await txDone(tx);
  },

  async getGlossary(seriesKey: string): Promise<SeriesGlossary | undefined> {
    const db = await openComicFlipDB();
    const tx = db.transaction('glossaries', 'readonly');
    return reqToPromise(
      tx.objectStore('glossaries').get(seriesKey),
    ) as Promise<SeriesGlossary | undefined>;
  },

  async putCvCache(record: CvCacheRecord): Promise<void> {
    const db = await openComicFlipDB();
    const tx = db.transaction('cv_cache', 'readwrite');
    tx.objectStore('cv_cache').put(record);
    await txDone(tx);
  },

  async getCvCache(key: string): Promise<CvCacheRecord | undefined> {
    const db = await openComicFlipDB();
    const tx = db.transaction('cv_cache', 'readonly');
    return reqToPromise(
      tx.objectStore('cv_cache').get(key),
    ) as Promise<CvCacheRecord | undefined>;
  },

  async putAiCache(record: AiCacheRecord): Promise<void> {
    const db = await openComicFlipDB();
    const tx = db.transaction('ai_cache', 'readwrite');
    tx.objectStore('ai_cache').put(record);
    await txDone(tx);
  },

  async getAiCache(key: string): Promise<AiCacheRecord | undefined> {
    const db = await openComicFlipDB();
    const tx = db.transaction('ai_cache', 'readonly');
    return reqToPromise(
      tx.objectStore('ai_cache').get(key),
    ) as Promise<AiCacheRecord | undefined>;
  },

  async putCover(record: CoverRecord): Promise<void> {
    const db = await openComicFlipDB();
    const tx = db.transaction('covers', 'readwrite');
    tx.objectStore('covers').put(record);
    await txDone(tx);
  },

  async getCover(key: string): Promise<CoverRecord | undefined> {
    const db = await openComicFlipDB();
    const tx = db.transaction('covers', 'readonly');
    return reqToPromise(tx.objectStore('covers').get(key)) as Promise<CoverRecord | undefined>;
  },

  async deleteBookCascade(bookId: string): Promise<void> {
    const db = await openComicFlipDB();
    const tx = db.transaction(
      ['books', 'history', 'cv_cache', 'ai_cache', 'covers'],
      'readwrite',
    );
    const booksStore = tx.objectStore('books');
    const existing = (await reqToPromise(booksStore.get(bookId))) as BookRecord | undefined;
    booksStore.delete(bookId);
    if (existing?.coverKey) {
      tx.objectStore('covers').delete(existing.coverKey);
    }
    await Promise.all([
      deleteByIndexKey(tx.objectStore('history').index('bookId'), bookId),
      deleteByIndexKey(tx.objectStore('cv_cache').index('bookId'), bookId),
      deleteByIndexKey(tx.objectStore('ai_cache').index('bookId'), bookId),
    ]);
    await txDone(tx);
  },
};
