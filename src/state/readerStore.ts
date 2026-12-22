import { create } from 'zustand';
import { upsertGlossaryEntry } from '../ai';
import type {
  BookRecord,
  LocaleId,
  PageCvAnalysis,
  PageTranslationItem,
  PageTranslationResult,
  ReaderMode,
  ReadingDirection,
  UpscaleQuality,
} from '../core/types';
import { createCvWorkerClient, type CvWorkerClient } from '../engines/cv';
import { comicFlipDb } from '../platform/db';
import { blobStorage } from '../platform/storage';

const PREFS_KEY = 'comicflip.reader.prefs';
const MAX_LIVE_URLS = 24;

interface ReaderPrefs {
  mode?: ReaderMode;
  upscaleQuality?: UpscaleQuality;
}

function readPrefs(): ReaderPrefs {
  try {
    const raw = globalThis.localStorage?.getItem(PREFS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null) return {};
    const p = parsed as Record<string, unknown>;
    const mode =
      p.mode === 'single' || p.mode === 'spread' || p.mode === 'webtoon' || p.mode === 'curl'
        ? p.mode
        : undefined;
    const upscaleQuality =
      p.upscaleQuality === 'off' ||
      p.upscaleQuality === 'quick' ||
      p.upscaleQuality === 'hd' ||
      p.upscaleQuality === 'neural'
        ? p.upscaleQuality
        : undefined;
    return { mode, upscaleQuality };
  } catch {
    return {};
  }
}

function writePrefs(prefs: ReaderPrefs): void {
  try {
    globalThis.localStorage?.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage errors (private mode / quota).
  }
}

export function clampPage(page: number, pageCount: number): number {
  if (pageCount <= 0) return 0;
  return Math.max(0, Math.min(pageCount - 1, Math.trunc(page)));
}

export function cvCacheKey(bookId: string, page: number): string {
  return `${bookId}:cv:${page}`;
}

function aiCacheKey(bookId: string, page: number): string {
  return `${bookId}:ai:${page}`;
}

function revokeUrl(url: string | undefined): void {
  if (!url) return;
  try {
    URL.revokeObjectURL(url);
  } catch {
    // Ignore invalid/already-revoked object URLs.
  }
}

function revokeAllUrls(urls: Record<number, string>): void {
  for (const url of Object.values(urls)) revokeUrl(url);
}

const inFlightBlobs = new Map<string, Promise<string | null>>();
let sharedCvClient: CvWorkerClient | null = null;

function getDefaultCvClient(): CvWorkerClient {
  if (!sharedCvClient) sharedCvClient = createCvWorkerClient();
  return sharedCvClient;
}

const initialPrefs = readPrefs();

export interface ReaderState {
  book: BookRecord | null;
  bookLoading: boolean;
  bookError: string | null;
  currentPage: number;
  mode: ReaderMode;
  direction: ReadingDirection;
  zoom: number;
  hudVisible: boolean;
  upscaleQuality: UpscaleQuality;
  aiOverlayEnabled: boolean;
  peekingOriginal: boolean;
  sessionStartedAt: number;
  pageUrls: Record<number, string>;
  pageUrlOrder: number[];
  pageRatios: Record<number, number>;
  cvByPage: Record<number, PageCvAnalysis>;
  cvLoading: Record<number, boolean>;
  translationsByPage: Record<number, PageTranslationResult>;
  translationLoading: Record<number, boolean>;
  translationErrors: Record<number, string>;

  loadBook: (bookId: string, initialPage?: number) => Promise<void>;
  setBook: (book: BookRecord | null, initialPage?: number) => void;
  closeBook: () => void;
  setPage: (page: number) => void;
  nextPage: () => void;
  prevPage: () => void;
  setMode: (mode: ReaderMode) => void;
  setDirection: (direction: ReadingDirection) => void;
  toggleDirection: () => void;
  setZoom: (zoom: number) => void;
  setHudVisible: (visible: boolean) => void;
  toggleHud: () => void;
  setUpscaleQuality: (quality: UpscaleQuality) => void;
  setAiOverlayEnabled: (enabled: boolean) => void;
  toggleAiOverlay: () => void;
  setPeekingOriginal: (peeking: boolean) => void;
  toggleBookmark: (page?: number) => Promise<void>;
  recordPageRatio: (page: number, ratio: number) => void;

  ensurePageUrl: (page: number) => Promise<string | null>;
  prefetchAround: (page: number, radius?: number) => void;
  evictDistantUrls: (center: number, keepRadius?: number) => void;

  loadCvForPage: (
    page: number,
    img?: HTMLImageElement | null,
    client?: CvWorkerClient,
  ) => Promise<PageCvAnalysis | null>;
  setTranslationResult: (page: number, result: PageTranslationResult) => void;
  setTranslationLoading: (page: number, loading: boolean) => void;
  setTranslationError: (page: number, error: string | null) => void;
  loadCachedTranslation: (page: number) => Promise<PageTranslationResult | null>;
  updateTranslationItem: (
    page: number,
    itemId: number,
    patch: Partial<Pick<PageTranslationItem, 'translation' | 'source'>>,
    itemIndex?: number,
  ) => Promise<void>;
  addGlossaryTerm: (source: string, target: string, note?: string) => Promise<void>;
  persistProgress: (options?: { recordHistory?: boolean }) => Promise<void>;
}

let progressTimer: ReturnType<typeof setTimeout> | null = null;
let ratioTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleProgressSave(get: () => ReaderState): void {
  if (progressTimer !== null) clearTimeout(progressTimer);
  progressTimer = setTimeout(() => {
    progressTimer = null;
    void get().persistProgress();
  }, 400);
}

function scheduleRatioSave(get: () => ReaderState): void {
  if (ratioTimer !== null) clearTimeout(ratioTimer);
  ratioTimer = setTimeout(() => {
    ratioTimer = null;
    const { book, pageRatios } = get();
    if (!book) return;
    const nextBook: BookRecord = { ...book, pageRatios: { ...pageRatios } };
    void comicFlipDb.putBook(nextBook).catch(() => undefined);
  }, 900);
}

export const useReaderStore = create<ReaderState>((set, get) => ({
  book: null,
  bookLoading: false,
  bookError: null,
  currentPage: 0,
  mode: initialPrefs.mode ?? 'single',
  direction: 'ltr',
  zoom: 1,
  hudVisible: true,
  upscaleQuality: initialPrefs.upscaleQuality ?? 'off',
  aiOverlayEnabled: true,
  peekingOriginal: false,
  sessionStartedAt: Date.now(),
  pageUrls: {},
  pageUrlOrder: [],
  pageRatios: {},
  cvByPage: {},
  cvLoading: {},
  translationsByPage: {},
  translationLoading: {},
  translationErrors: {},

  async loadBook(bookId, initialPage) {
    const prev = get();
    if (prev.book && prev.book.id !== bookId) {
      revokeAllUrls(prev.pageUrls);
      inFlightBlobs.clear();
    }
    set({
      bookLoading: true,
      bookError: null,
      pageUrls: prev.book?.id === bookId ? prev.pageUrls : {},
      pageUrlOrder: prev.book?.id === bookId ? prev.pageUrlOrder : [],
      cvByPage: prev.book?.id === bookId ? prev.cvByPage : {},
      cvLoading: {},
      translationsByPage: prev.book?.id === bookId ? prev.translationsByPage : {},
      translationLoading: {},
      translationErrors: {},
      sessionStartedAt: Date.now(),
    });
    try {
      const book = await comicFlipDb.getBook(bookId);
      if (!book) {
        set({ book: null, bookLoading: false, bookError: 'STORAGE_NOT_FOUND' });
        return;
      }
      const startPage = clampPage(initialPage ?? book.currentPage ?? 0, book.pageCount);
      set({
        book,
        bookLoading: false,
        bookError: null,
        currentPage: startPage,
        direction: book.direction,
        pageRatios: { ...(book.pageRatios ?? {}) },
        zoom: 1,
        peekingOriginal: false,
      });
      void get().prefetchAround(startPage, get().mode === 'webtoon' ? 4 : 2);
      void get().loadCachedTranslation(startPage);
    } catch {
      set({ book: null, bookLoading: false, bookError: 'STORAGE_NOT_FOUND' });
    }
  },

  setBook(book, initialPage) {
    const prev = get();
    if (prev.book?.id !== book?.id) {
      revokeAllUrls(prev.pageUrls);
      inFlightBlobs.clear();
    }
    if (!book) {
      set({
        book: null,
        bookLoading: false,
        bookError: null,
        currentPage: 0,
        pageUrls: {},
        pageUrlOrder: [],
        pageRatios: {},
        cvByPage: {},
        cvLoading: {},
        translationsByPage: {},
        translationLoading: {},
        translationErrors: {},
      });
      return;
    }
    const startPage = clampPage(initialPage ?? book.currentPage ?? 0, book.pageCount);
    set({
      book,
      bookLoading: false,
      bookError: null,
      currentPage: startPage,
      direction: book.direction,
      pageRatios: { ...(book.pageRatios ?? {}) },
      zoom: 1,
      peekingOriginal: false,
      sessionStartedAt: Date.now(),
      pageUrls: prev.book?.id === book.id ? prev.pageUrls : {},
      pageUrlOrder: prev.book?.id === book.id ? prev.pageUrlOrder : [],
      cvByPage: prev.book?.id === book.id ? prev.cvByPage : {},
      translationsByPage: prev.book?.id === book.id ? prev.translationsByPage : {},
    });
  },

  closeBook() {
    if (progressTimer !== null) {
      clearTimeout(progressTimer);
      progressTimer = null;
    }
    if (ratioTimer !== null) {
      clearTimeout(ratioTimer);
      ratioTimer = null;
    }
    void get().persistProgress({ recordHistory: true });
    revokeAllUrls(get().pageUrls);
    inFlightBlobs.clear();
    set({
      book: null,
      bookLoading: false,
      bookError: null,
      pageUrls: {},
      pageUrlOrder: [],
      pageRatios: {},
      cvByPage: {},
      cvLoading: {},
      translationsByPage: {},
      translationLoading: {},
      translationErrors: {},
      zoom: 1,
      peekingOriginal: false,
    });
  },

  setPage(page) {
    const { book, currentPage, mode } = get();
    if (!book) return;
    const next = clampPage(page, book.pageCount);
    if (next === currentPage) return;
    set({ currentPage: next, zoom: 1, peekingOriginal: false });
    scheduleProgressSave(get);
    get().prefetchAround(next, mode === 'webtoon' ? 4 : 2);
    void get().loadCachedTranslation(next);
  },

  nextPage() {
    const { book, currentPage, mode } = get();
    if (!book) return;
    const step = mode === 'spread' ? 2 : 1;
    get().setPage(currentPage + step);
  },

  prevPage() {
    const { book, currentPage, mode } = get();
    if (!book) return;
    const step = mode === 'spread' ? 2 : 1;
    get().setPage(currentPage - step);
  },

  setMode(mode) {
    set({ mode, zoom: 1 });
    writePrefs({ mode, upscaleQuality: get().upscaleQuality });
    const { currentPage } = get();
    get().prefetchAround(currentPage, mode === 'webtoon' ? 4 : 2);
  },

  setDirection(direction) {
    const { book } = get();
    set({ direction });
    if (book && book.direction !== direction) {
      const updated: BookRecord = { ...book, direction };
      set({ book: updated });
      void comicFlipDb.putBook(updated).catch(() => undefined);
    }
  },

  toggleDirection() {
    get().setDirection(get().direction === 'rtl' ? 'ltr' : 'rtl');
  },

  setZoom(zoom) {
    const clamped = Math.max(1, Math.min(4, Number.isFinite(zoom) ? zoom : 1));
    set({ zoom: clamped });
  },

  setHudVisible(hudVisible) {
    set({ hudVisible });
  },

  toggleHud() {
    set((s) => ({ hudVisible: !s.hudVisible }));
  },

  setUpscaleQuality(upscaleQuality) {
    set({ upscaleQuality });
    writePrefs({ mode: get().mode, upscaleQuality });
  },

  setAiOverlayEnabled(aiOverlayEnabled) {
    set({ aiOverlayEnabled });
  },

  toggleAiOverlay() {
    set((s) => ({ aiOverlayEnabled: !s.aiOverlayEnabled }));
  },

  setPeekingOriginal(peekingOriginal) {
    set({ peekingOriginal });
  },

  async toggleBookmark(page) {
    const { book, currentPage } = get();
    if (!book) return;
    const target = clampPage(page ?? currentPage, book.pageCount);
    const exists = book.bookmarks.includes(target);
    const bookmarks = exists
      ? book.bookmarks.filter((p) => p !== target)
      : [...book.bookmarks, target].sort((a, b) => a - b);
    const updated: BookRecord = { ...book, bookmarks };
    set({ book: updated });
    await comicFlipDb.putBook(updated).catch(() => undefined);
  },

  recordPageRatio(page, ratio) {
    if (!Number.isFinite(ratio) || ratio <= 0.1 || ratio >= 10) return;
    const current = get().pageRatios[page];
    if (current !== undefined && Math.abs(current - ratio) < 0.01) return;
    set((s) => ({ pageRatios: { ...s.pageRatios, [page]: ratio } }));
    scheduleRatioSave(get);
  },

  async ensurePageUrl(page) {
    const { book, pageUrls } = get();
    if (!book || page < 0 || page >= book.pageCount) return null;
    const cached = pageUrls[page];
    if (cached) {
      set((s) => ({
        pageUrlOrder: [...s.pageUrlOrder.filter((p) => p !== page), page],
      }));
      return cached;
    }
    const inflightKey = `${book.id}:${page}`;
    const existing = inFlightBlobs.get(inflightKey);
    if (existing) return existing;

    const task = (async (): Promise<string | null> => {
      try {
        const blob = await blobStorage.getPageBlob(book.id, page);
        if (!blob) return null;
        // Guard against book change while awaiting IndexedDB/Filesystem.
        if (get().book?.id !== book.id) return null;
        const already = get().pageUrls[page];
        if (already) return already;
        const url = URL.createObjectURL(blob);
        set((s) => {
          const nextUrls: Record<number, string> = { ...s.pageUrls, [page]: url };
          const nextOrder = [...s.pageUrlOrder.filter((p) => p !== page), page];
          while (nextOrder.length > MAX_LIVE_URLS) {
            const evict = nextOrder.shift();
            if (evict !== undefined && Math.abs(evict - s.currentPage) > 4) {
              revokeUrl(nextUrls[evict]);
              delete nextUrls[evict];
            } else if (evict !== undefined) {
              nextOrder.push(evict);
              break;
            }
          }
          return { pageUrls: nextUrls, pageUrlOrder: nextOrder };
        });
        return url;
      } catch {
        return null;
      } finally {
        inFlightBlobs.delete(inflightKey);
      }
    })();

    inFlightBlobs.set(inflightKey, task);
    return task;
  },

  prefetchAround(page, radius = 2) {
    const { book } = get();
    if (!book) return;
    const start = Math.max(0, page - radius);
    const end = Math.min(book.pageCount - 1, page + radius);
    for (let i = start; i <= end; i++) {
      if (!get().pageUrls[i]) void get().ensurePageUrl(i);
    }
  },

  evictDistantUrls(center, keepRadius = 6) {
    const { pageUrls, pageUrlOrder } = get();
    let changed = false;
    const nextUrls: Record<number, string> = { ...pageUrls };
    const nextOrder: number[] = [];
    for (const p of pageUrlOrder) {
      if (Math.abs(p - center) > keepRadius) {
        revokeUrl(nextUrls[p]);
        delete nextUrls[p];
        changed = true;
      } else {
        nextOrder.push(p);
      }
    }
    if (changed) set({ pageUrls: nextUrls, pageUrlOrder: nextOrder });
  },

  async loadCvForPage(page, img, client) {
    const { book, cvByPage, cvLoading } = get();
    if (!book) return null;
    if (cvByPage[page]) return cvByPage[page] ?? null;
    if (cvLoading[page]) return null;

    set((s) => ({ cvLoading: { ...s.cvLoading, [page]: true } }));
    try {
      const cached = await comicFlipDb.getCvCache(cvCacheKey(book.id, page));
      if (cached) {
        if (get().book?.id === book.id) {
          set((s) => ({
            cvByPage: { ...s.cvByPage, [page]: cached.analysis },
            cvLoading: { ...s.cvLoading, [page]: false },
          }));
        }
        return cached.analysis;
      }
      if (!img || !img.naturalWidth || !img.naturalHeight) {
        set((s) => ({ cvLoading: { ...s.cvLoading, [page]: false } }));
        return null;
      }
      const maxDim = 960;
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(16, Math.round(img.naturalWidth * scale));
      const h = Math.max(16, Math.round(img.naturalHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        set((s) => ({ cvLoading: { ...s.cvLoading, [page]: false } }));
        return null;
      }
      ctx.drawImage(img, 0, 0, w, h);
      const imageData = ctx.getImageData(0, 0, w, h);
      const activeClient = client ?? getDefaultCvClient();
      const analysis = await activeClient.analyzePage(w, h, imageData.data, {
        rtl: get().direction === 'rtl',
      });
      if (get().book?.id === book.id) {
        set((s) => ({
          cvByPage: { ...s.cvByPage, [page]: analysis },
          cvLoading: { ...s.cvLoading, [page]: false },
        }));
      }
      await comicFlipDb
        .putCvCache({
          key: cvCacheKey(book.id, page),
          bookId: book.id,
          page,
          analysis,
          updatedAt: Date.now(),
        })
        .catch(() => undefined);
      return analysis;
    } catch {
      if (get().book?.id === book.id) {
        set((s) => ({ cvLoading: { ...s.cvLoading, [page]: false } }));
      }
      return null;
    }
  },

  setTranslationResult(page, result) {
    const { book } = get();
    set((s) => {
      const nextErrors = { ...s.translationErrors };
      delete nextErrors[page];
      return {
        translationsByPage: { ...s.translationsByPage, [page]: result },
        translationLoading: { ...s.translationLoading, [page]: false },
        translationErrors: nextErrors,
      };
    });
    if (book) {
      void comicFlipDb
        .putAiCache({
          key: aiCacheKey(book.id, page),
          bookId: book.id,
          page,
          result,
          created: Date.now(),
        })
        .catch(() => undefined);
    }
  },

  setTranslationLoading(page, loading) {
    set((s) => ({
      translationLoading: { ...s.translationLoading, [page]: loading },
    }));
  },

  setTranslationError(page, error) {
    set((s) => {
      const next = { ...s.translationErrors };
      if (error === null) delete next[page];
      else next[page] = error;
      return {
        translationErrors: next,
        translationLoading: { ...s.translationLoading, [page]: false },
      };
    });
  },

  async loadCachedTranslation(page) {
    const { book, translationsByPage } = get();
    if (!book) return null;
    if (translationsByPage[page]) return translationsByPage[page] ?? null;
    try {
      const cached = await comicFlipDb.getAiCache(aiCacheKey(book.id, page));
      if (!cached) return null;
      if (get().book?.id === book.id) {
        set((s) => ({
          translationsByPage: { ...s.translationsByPage, [page]: cached.result },
        }));
      }
      return cached.result;
    } catch {
      return null;
    }
  },

  async updateTranslationItem(page, itemId, patch, itemIndex) {
    const { book, translationsByPage } = get();
    const existing = translationsByPage[page];
    if (!existing) return;
    const updated: PageTranslationResult = {
      ...existing,
      items: existing.items.map((item, idx) => {
        const matches =
          itemIndex !== undefined ? idx === itemIndex : item.id === itemId;
        return matches ? { ...item, ...patch } : item;
      }),
    };
    set((s) => ({
      translationsByPage: { ...s.translationsByPage, [page]: updated },
    }));
    if (book) {
      await comicFlipDb
        .putAiCache({
          key: aiCacheKey(book.id, page),
          bookId: book.id,
          page,
          result: updated,
          created: Date.now(),
        })
        .catch(() => undefined);
    }
  },

  async addGlossaryTerm(source, target, note) {
    const { book } = get();
    if (!book || !source.trim() || !target.trim()) return;
    const existing = await comicFlipDb.getGlossary(book.seriesKey).catch(() => undefined);
    const base = existing ?? {
      seriesKey: book.seriesKey,
      entries: [],
      updatedAt: Date.now(),
    };
    const next = upsertGlossaryEntry(base, {
      source: source.trim(),
      target: target.trim(),
      note: note?.trim() || undefined,
      locked: true,
    });
    await comicFlipDb.putGlossary(next).catch(() => undefined);
  },

  async persistProgress(options) {
    const { book, currentPage, direction, pageRatios, sessionStartedAt } = get();
    if (!book) return;
    const now = Date.now();
    const furthestPage = Math.max(book.furthestPage, currentPage);
    const status =
      book.pageCount > 0 && furthestPage >= book.pageCount - 1 && book.status === 'reading'
        ? 'completed'
        : book.status;
    const updated: BookRecord = {
      ...book,
      currentPage,
      furthestPage,
      status,
      direction,
      lastReadAt: now,
      pageRatios: { ...pageRatios },
    };
    set({ book: updated });
    await comicFlipDb.putBook(updated).catch(() => undefined);
    if (options?.recordHistory) {
      const durationSec = Math.max(1, Math.round((now - sessionStartedAt) / 1000));
      await comicFlipDb
        .addHistory({
          bookId: book.id,
          page: currentPage,
          timestamp: now,
          durationSec,
        })
        .catch(() => undefined);
    }
  },
}));

export function getSavedLocale(): LocaleId {
  try {
    const stored = globalThis.localStorage?.getItem('comicflip.locale');
    return stored === 'en' || stored === 'ru' ? stored : 'ru';
  } catch {
    return 'ru';
  }
}

export function disposeSharedCvClient(): void {
  if (sharedCvClient) {
    sharedCvClient.dispose();
    sharedCvClient = null;
  }
}
