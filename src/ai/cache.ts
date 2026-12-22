import type { NormRect, ReadingDirection } from '../core/types';

export interface PersistentCacheStore {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
  clear?(): Promise<void>;
}

export class LruCache<V> {
  private readonly map = new Map<string, { value: V; expiresAt?: number }>();

  constructor(
    private readonly maxEntries: number,
    private readonly ttlMs?: number,
  ) {}

  get(key: string): V | undefined {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt !== undefined && Date.now() >= entry.expiresAt) {
      this.map.delete(key);
      return undefined;
    }
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  set(key: string, value: V, ttlMs?: number): void {
    this.map.delete(key);
    const effectiveTtl = ttlMs ?? this.ttlMs;
    const expiresAt = effectiveTtl !== undefined ? Date.now() + effectiveTtl : undefined;
    this.map.set(key, { value, expiresAt });
    while (this.map.size > this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey === undefined) break;
      this.map.delete(oldestKey);
    }
  }

  has(key: string): boolean {
    return this.get(key) !== undefined;
  }

  delete(key: string): boolean {
    return this.map.delete(key);
  }

  clear(): void {
    this.map.clear();
  }

  get size(): number {
    return this.map.size;
  }
}

export class TranslationCache {
  private readonly memory: LruCache<unknown>;
  private readonly misses: LruCache<true>;

  constructor(
    private readonly persistent?: PersistentCacheStore,
    options?: { maxMemoryEntries?: number; maxMissEntries?: number; missTtlMs?: number },
  ) {
    this.memory = new LruCache<unknown>(options?.maxMemoryEntries ?? 96);
    this.misses = new LruCache<true>(
      options?.maxMissEntries ?? 256,
      options?.missTtlMs ?? 30_000,
    );
  }

  async get<T>(key: string): Promise<T | undefined> {
    const mem = this.memory.get(key);
    if (mem !== undefined) return mem as T;
    if (this.misses.has(key)) return undefined;
    if (!this.persistent) return undefined;

    const stored = await this.persistent.get<T>(key);
    if (stored !== undefined) {
      this.memory.set(key, stored);
      return stored;
    }
    this.misses.set(key, true);
    return undefined;
  }

  async set<T>(key: string, value: T, persist = true): Promise<void> {
    this.misses.delete(key);
    this.memory.set(key, value);
    if (persist && this.persistent) {
      await this.persistent.set(key, value);
    }
  }

  async delete(key: string): Promise<void> {
    this.memory.delete(key);
    this.misses.delete(key);
    if (this.persistent) {
      await this.persistent.delete(key);
    }
  }

  clearMemory(): void {
    this.memory.clear();
    this.misses.clear();
  }
}

export function pageCacheKey(bookId: string, page: number, direction: ReadingDirection): string {
  return `page|${bookId}|${page}|${direction}`;
}

export function bubbleCacheKey(bookId: string, page: number, rect: NormRect): string {
  const fmt = (n: number) => n.toFixed(5);
  return `trans|${bookId}|${page}|${fmt(rect.x)}:${fmt(rect.y)}:${fmt(rect.w)}:${fmt(rect.h)}`;
}

export function assistantCacheKey(
  bookId: string,
  question: string,
  context: Record<string, unknown>,
): string {
  return `ask|${bookId}|${JSON.stringify(context)}|${question.trim()}`;
}
