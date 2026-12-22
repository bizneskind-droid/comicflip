// Separate IndexedDB 'ComicFlipUpscaleCache' v2 with indexes on 'used' and 'bookId'
// so LRU eviction and per-book cleanup avoid full-table getAll() scans.

import type { UpscaleCacheStats, UpscaleQuality } from '../../core/types';

export type UpscaleCacheQuality = Exclude<UpscaleQuality, 'off'>;

export const MIB = 1024 * 1024;
export const CACHE_DB_NAME = 'ComicFlipUpscaleCache';
export const CACHE_DB_VERSION = 2;
export const CACHE_LIMITS_MIB = [256, 512, 1024, 2048] as const;
export const DEFAULT_LIMIT_MIB = 1024;
export const MAX_ENTRIES = 3000;
export const TOUCH_DEBOUNCE_MS = 60_000;

export const CACHE_VERSIONS: Record<UpscaleCacheQuality, string> = {
  neural: 'animevideov3-548a36f9-fp32-2x-v1',
  hd: 'canvas-hd-v1',
  quick: 'canvas-hq-v1',
};

export interface UpscaleCacheRow {
  id: string;
  bookId: string;
  q: UpscaleCacheQuality;
  sourceW: number;
  sourceH: number;
  width: number;
  height: number;
  bytes: number;
  used: number;
}

export interface UpscaleCacheEntry {
  id: string;
  blob: Blob;
  width: number;
  height: number;
}

export interface EvictionPlan {
  drop: string[];
  bytes: number;
  count: number;
}

const LIMIT_STORAGE_KEY = 'cf2-upscaleDiskLimit';

export function cacheKey(
  bookId: string,
  pageIndex: number,
  quality: UpscaleCacheQuality,
  sourceW: number,
  sourceH: number,
): string {
  return JSON.stringify([CACHE_VERSIONS[quality], bookId, pageIndex, quality, sourceW, sourceH]);
}

export function clampCacheLimit(mib: number): number {
  const n = Number(mib);
  return (CACHE_LIMITS_MIB as readonly number[]).includes(n) ? n : DEFAULT_LIMIT_MIB;
}

/** Deterministic LRU eviction plan: oldest `used` first, tie-broken by lexicographic `id`. */
export function planEviction(
  rows: readonly Pick<UpscaleCacheRow, 'id' | 'bytes' | 'used'>[],
  byteLimit: number,
  maxEntries = MAX_ENTRIES,
): EvictionPlan {
  const sorted = rows
    .slice()
    .sort((a, b) => a.used - b.used || String(a.id).localeCompare(String(b.id)));
  let bytes = sorted.reduce((sum, r) => sum + (Number(r.bytes) || 0), 0);
  let count = sorted.length;
  const drop: string[] = [];

  for (const row of sorted) {
    if (bytes <= byteLimit && count <= maxEntries) break;
    drop.push(row.id);
    bytes -= Number(row.bytes) || 0;
    count--;
  }
  return { drop, bytes, count };
}

function readStoredLimit(): number {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_LIMIT_MIB;
    const raw = localStorage.getItem(LIMIT_STORAGE_KEY);
    return raw ? clampCacheLimit(JSON.parse(raw) as number) : DEFAULT_LIMIT_MIB;
  } catch {
    return DEFAULT_LIMIT_MIB;
  }
}

function writeStoredLimit(limitMib: number): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(LIMIT_STORAGE_KEY, JSON.stringify(limitMib));
  } catch {
    // Ignore storage failures (e.g. private browsing quota).
  }
}

function ensureStoreAndIndexes(db: IDBDatabase, tx: IDBTransaction | null): void {
  const entries = db.objectStoreNames.contains('entries')
    ? tx?.objectStore('entries')
    : db.createObjectStore('entries', { keyPath: 'id' });
  if (entries) {
    if (!entries.indexNames.contains('used')) {
      entries.createIndex('used', 'used', { unique: false });
    }
    if (!entries.indexNames.contains('bookId')) {
      entries.createIndex('bookId', 'bookId', { unique: false });
    }
  }
  if (!db.objectStoreNames.contains('images')) {
    db.createObjectStore('images', { keyPath: 'id' });
  }
}

function deleteIds(meta: IDBObjectStore, images: IDBObjectStore, ids: readonly string[]): void {
  for (const id of ids) {
    meta.delete(id);
    images.delete(id);
  }
}

/**
 * Walk the `used` index in ascending LRU order without materializing full row objects
 * or image blobs, then evict oldest entries until byte and count limits are satisfied.
 */
function evictByUsedIndex(
  meta: IDBObjectStore,
  images: IDBObjectStore,
  byteLimit: number,
  maxEntries: number,
  extraRow: Pick<UpscaleCacheRow, 'id' | 'bytes' | 'used'> | null,
  onDone: (plan: EvictionPlan) => void,
): void {
  const rows: Array<Pick<UpscaleCacheRow, 'id' | 'bytes' | 'used'>> = [];
  const usedIdx = meta.index('used');
  const cursorReq = usedIdx.openCursor(null, 'next');

  cursorReq.onsuccess = () => {
    const cursor = cursorReq.result;
    if (cursor) {
      const value = cursor.value as UpscaleCacheRow;
      if (!extraRow || value.id !== extraRow.id) {
        rows.push({ id: value.id, bytes: value.bytes, used: value.used });
      }
      cursor.continue();
      return;
    }
    if (extraRow) rows.push(extraRow);
    const plan = planEviction(rows, byteLimit, maxEntries);
    deleteIds(meta, images, plan.drop);
    onDone(plan);
  };
}

export class UpscaleDiskCache {
  private readonly dbName: string;
  private connection: IDBDatabase | null = null;
  private opening: Promise<IDBDatabase> | null = null;
  private epoch = 0;
  private readonly deleted = new Set<string>();
  private limitMib: number;

  constructor(options?: { dbName?: string; limitMib?: number }) {
    this.dbName = options?.dbName ?? CACHE_DB_NAME;
    this.limitMib = options?.limitMib !== undefined ? clampCacheLimit(options.limitMib) : readStoredLimit();
  }

  getLimitMib(): number {
    return this.limitMib;
  }

  setLimitMib(limitMib: number): void {
    this.limitMib = clampCacheLimit(limitMib);
    writeStoredLimit(this.limitMib);
  }

  close(): void {
    this.connection?.close();
    this.connection = null;
    this.opening = null;
  }

  private open(): Promise<IDBDatabase> {
    if (this.connection) return Promise.resolve(this.connection);
    if (this.opening) return this.opening;

    this.opening = new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB is unavailable'));
        return;
      }
      const req = indexedDB.open(this.dbName, CACHE_DB_VERSION);
      req.onupgradeneeded = () => {
        ensureStoreAndIndexes(req.result, req.transaction);
      };
      req.onsuccess = () => {
        this.connection = req.result;
        this.connection.onversionchange = () => {
          this.close();
        };
        resolve(this.connection);
      };
      req.onerror = () => reject(req.error ?? new Error('Failed to open upscale cache'));
      req.onblocked = () => reject(new Error('Upscale cache database is blocked'));
    }).finally(() => {
      this.opening = null;
    });

    return this.opening;
  }

  private async runTx<T>(
    mode: IDBTransactionMode,
    action: (meta: IDBObjectStore, images: IDBObjectStore, setResult: (v: T) => void) => void,
  ): Promise<T> {
    const db = await this.open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(['entries', 'images'], mode);
      const meta = tx.objectStore('entries');
      const images = tx.objectStore('images');
      let value: T;

      tx.oncomplete = () => resolve(value);
      tx.onerror = () => reject(tx.error ?? new Error('Upscale cache transaction failed'));
      tx.onabort = () => reject(tx.error ?? new Error('Upscale cache transaction aborted'));

      try {
        action(meta, images, (v) => {
          value = v;
        });
      } catch (err) {
        try {
          tx.abort();
        } catch {
          // Transaction may already be finished.
        }
        reject(err);
      }
    });
  }

  async get(
    bookId: string,
    pageIndex: number,
    quality: UpscaleCacheQuality,
    sourceW: number,
    sourceH: number,
  ): Promise<UpscaleCacheEntry | null> {
    if (this.deleted.has(bookId)) return null;
    const id = cacheKey(bookId, pageIndex, quality, sourceW, sourceH);
    const currentEpoch = this.epoch;

    const entry = await this.runTx<UpscaleCacheEntry | null>('readwrite', (meta, images, set) => {
      const req = meta.get(id);
      req.onsuccess = () => {
        const row = req.result as UpscaleCacheRow | undefined;
        if (
          !row ||
          row.sourceW !== sourceW ||
          row.sourceH !== sourceH ||
          row.q !== quality ||
          currentEpoch !== this.epoch ||
          this.deleted.has(bookId)
        ) {
          set(null);
          return;
        }
        const blobReq = images.get(id);
        blobReq.onsuccess = () => {
          const rec = blobReq.result as { id: string; blob?: Blob } | undefined;
          const image = rec?.blob;
          if (!image || image.type !== 'image/png' || image.size !== row.bytes) {
            deleteIds(meta, images, [id]);
            set(null);
            return;
          }
          const now = Date.now();
          if (now - row.used > TOUCH_DEBOUNCE_MS) {
            row.used = now;
            meta.put(row);
          }
          set({ id, blob: image, width: row.width, height: row.height });
        };
      };
    });

    if (currentEpoch !== this.epoch || this.deleted.has(bookId)) return null;
    return entry ?? null;
  }

  async saveBlob(
    bookId: string,
    pageIndex: number,
    quality: UpscaleCacheQuality,
    sourceW: number,
    sourceH: number,
    width: number,
    height: number,
    blob: Blob,
  ): Promise<UpscaleCacheStats | null> {
    if (this.deleted.has(bookId)) return null;
    const limitBytes = this.limitMib * MIB;
    if (blob.type !== 'image/png' || !blob.size || blob.size > limitBytes) return null;

    const currentEpoch = this.epoch;
    const id = cacheKey(bookId, pageIndex, quality, sourceW, sourceH);

    return this.runTx<UpscaleCacheStats | null>('readwrite', (meta, images, set) => {
      if (currentEpoch !== this.epoch || this.deleted.has(bookId)) {
        set(null);
        return;
      }
      const row: UpscaleCacheRow = {
        id,
        bookId,
        q: quality,
        sourceW,
        sourceH,
        width,
        height,
        bytes: blob.size,
        used: Date.now(),
      };
      evictByUsedIndex(meta, images, limitBytes, MAX_ENTRIES, row, (plan) => {
        if (currentEpoch !== this.epoch || this.deleted.has(bookId)) {
          set(null);
          return;
        }
        if (!plan.drop.includes(id)) {
          meta.put(row);
          images.put({ id, blob });
          set({ entries: plan.count, bytes: plan.bytes, limitBytes });
        } else {
          set(null);
        }
      });
    });
  }

  async save(
    bookId: string,
    pageIndex: number,
    quality: UpscaleCacheQuality,
    sourceW: number,
    sourceH: number,
    canvas: HTMLCanvasElement,
  ): Promise<UpscaleCacheStats | null> {
    if (this.deleted.has(bookId) || typeof canvas?.toBlob !== 'function') return null;
    const currentEpoch = this.epoch;
    const width = canvas.width;
    const height = canvas.height;
    const blob = await new Promise<Blob | null>((resolve) => {
      try {
        canvas.toBlob(resolve, 'image/png');
      } catch {
        resolve(null);
      }
    });
    if (!blob || currentEpoch !== this.epoch || this.deleted.has(bookId)) return null;
    return this.saveBlob(bookId, pageIndex, quality, sourceW, sourceH, width, height, blob);
  }

  async stats(): Promise<UpscaleCacheStats> {
    const limitBytes = this.limitMib * MIB;
    return this.runTx<UpscaleCacheStats>('readonly', (meta, _images, set) => {
      let bytes = 0;
      let entries = 0;
      const cursorReq = meta.index('used').openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor) {
          const row = cursor.value as UpscaleCacheRow;
          bytes += Number(row.bytes) || 0;
          entries++;
          cursor.continue();
          return;
        }
        set({ entries, bytes, limitBytes });
      };
    });
  }

  async trim(limitMib: number): Promise<UpscaleCacheStats> {
    this.setLimitMib(limitMib);
    const limitBytes = this.limitMib * MIB;
    return this.runTx<UpscaleCacheStats>('readwrite', (meta, images, set) => {
      evictByUsedIndex(meta, images, limitBytes, MAX_ENTRIES, null, (plan) => {
        set({ entries: plan.count, bytes: plan.bytes, limitBytes });
      });
    });
  }

  async removeId(id: string): Promise<void> {
    await this.runTx<void>('readwrite', (meta, images, set) => {
      deleteIds(meta, images, [id]);
      set(undefined);
    });
  }

  async removeBook(bookId: string): Promise<void> {
    this.deleted.add(bookId);
    await this.runTx<void>('readwrite', (meta, images, set) => {
      const keysReq = meta.index('bookId').getAllKeys(IDBKeyRange.only(bookId));
      keysReq.onsuccess = () => {
        const ids = keysReq.result.map((k) => String(k));
        deleteIds(meta, images, ids);
        set(undefined);
      };
    });
  }

  async clear(): Promise<void> {
    this.epoch++;
    this.deleted.clear();
    await this.runTx<void>('readwrite', (meta, images, set) => {
      meta.clear();
      images.clear();
      set(undefined);
    });
  }
}
