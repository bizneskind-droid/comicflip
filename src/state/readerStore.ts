import { create } from 'zustand';
import { upsertGlossaryEntry } from '../ai';
import type {
  BookRecord,
  DetectedBubble,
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

export type FitMode = 'contain' | 'width';
export type LetteringStyle = 'auto' | 'hand' | 'classic';
export type BubbleShape = 'original' | 'adaptive' | 'comfort';

interface ReaderPrefs {
  mode?: ReaderMode;
  upscaleQuality?: UpscaleQuality;
  fitMode?: FitMode;
  autoTranslate?: boolean;
  upscalePrefetch?: boolean;
  letteringStyle?: LetteringStyle;
  bubbleShape?: BubbleShape;
}

function readPrefs(): ReaderPrefs {
  try {
    const raw = globalThis.localStorage?.getItem(PREFS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null) return {};
    const p = parsed as Record<string, unknown>;
    const mode =
      p.mode === 'single' ||
      p.mode === 'spread' ||
      p.mode === 'webtoon' ||
      p.mode === 'curl' ||
      p.mode === 'panel' ||
      p.mode === 'bubble'
        ? p.mode
        : undefined;
    const upscaleQuality =
      p.upscaleQuality === 'off' ||
      p.upscaleQuality === 'quick' ||
      p.upscaleQuality === 'hd' ||
      p.upscaleQuality === 'neural'
        ? p.upscaleQuality
        : undefined;
    const fitMode =
      p.fitMode === 'contain' || p.fitMode === 'width' ? p.fitMode : undefined;
    const autoTranslate =
      typeof p.autoTranslate === 'boolean' ? p.autoTranslate : undefined;
    const upscalePrefetch =
      typeof p.upscalePrefetch === 'boolean' ? p.upscalePrefetch : undefined;
    const letteringStyle =
      p.letteringStyle === 'auto' ||
      p.letteringStyle === 'hand' ||
      p.letteringStyle === 'classic'
        ? p.letteringStyle
        : undefined;
    const bubbleShape =
      p.bubbleShape === 'original' ||
      p.bubbleShape === 'adaptive' ||
      p.bubbleShape === 'comfort'
        ? p.bubbleShape
        : undefined;
    return {
      mode,
      upscaleQuality,
      fitMode,
      autoTranslate,
      upscalePrefetch,
      letteringStyle,
      bubbleShape,
    };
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

function snapshotPrefs(state: ReaderState): ReaderPrefs {
  return {
    mode: state.mode,
    upscaleQuality: state.upscaleQuality,
    fitMode: state.fitMode,
    autoTranslate: state.autoTranslate,
    upscalePrefetch: state.upscalePrefetch,
    letteringStyle: state.letteringStyle,
    bubbleShape: state.bubbleShape,
  };
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function persistCvAnalysis(
  bookId: string,
  page: number,
  analysis: PageCvAnalysis,
): void {
  void comicFlipDb
    .putCvCache({
      key: cvCacheKey(bookId, page),
      bookId,
      page,
      analysis,
      updatedAt: Date.now(),
    })
    .catch(() => undefined);
}

async function analyzeImageElement(
  img: HTMLImageElement,
  rtl: boolean,
  client?: CvWorkerClient,
): Promise<PageCvAnalysis | null> {
  if (!img.naturalWidth || !img.naturalHeight) return null;
  const maxDim = 960;
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(16, Math.round(img.naturalWidth * scale));
  const h = Math.max(16, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, w, h);
  const imageData = ctx.getImageData(0, 0, w, h);
  const activeClient = client ?? getDefaultCvClient();
  return activeClient.analyzePage(w, h, imageData.data, { rtl });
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
  fitMode: FitMode;
  activePanelIndex: number;
  activeBubbleIndex: number;
  editingBubbles: boolean;
  autoTranslate: boolean;
  upscalePrefetch: boolean;
  letteringStyle: LetteringStyle;
  bubbleShape: BubbleShape;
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
  nextPanel: () => void;
  prevPanel: () => void;
  nextBubble: () => void;
  prevBubble: () => void;
  setActivePanelIndex: (index: number) => void;
  setActiveBubbleIndex: (index: number) => void;
  setMode: (mode: ReaderMode) => void;
  setFitMode: (fitMode: FitMode) => void;
  toggleFitMode: () => void;
  setAutoTranslate: (enabled: boolean) => void;
  setUpscalePrefetch: (enabled: boolean) => void;
  setLetteringStyle: (style: LetteringStyle) => void;
  setBubbleShape: (shape: BubbleShape) => void;
  setEditingBubbles: (editing: boolean) => void;
  toggleEditingBubbles: () => void;
  addBubbleRegion: (page: number) => void;
  deleteBubbleRegion: (page: number, idx: number) => void;
  moveBubbleOrder: (page: number, idx: number, delta: number) => void;
  resizeBubbleRegion: (page: number, idx: number, factor: number) => void;
  resetAutoBubbles: (
    page: number,
    img?: HTMLImageElement | null,
    client?: CvWorkerClient,
  ) => Promise<PageCvAnalysis | null>;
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
  fitMode: initialPrefs.fitMode ?? 'contain',
  activePanelIndex: 0,
  activeBubbleIndex: 0,
  editingBubbles: false,
  autoTranslate: initialPrefs.autoTranslate ?? false,
  upscalePrefetch: initialPrefs.upscalePrefetch ?? false,
  letteringStyle: initialPrefs.letteringStyle ?? 'auto',
  bubbleShape: initialPrefs.bubbleShape ?? 'original',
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
    set({
      currentPage: next,
      zoom: 1,
      peekingOriginal: false,
      activePanelIndex: 0,
      activeBubbleIndex: 0,
    });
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

  nextPanel() {
    const { book, currentPage, activePanelIndex, cvByPage } = get();
    if (!book) return;
    const panels = cvByPage[currentPage]?.panels ?? [];
    if (activePanelIndex + 1 < panels.length) {
      set({ activePanelIndex: activePanelIndex + 1 });
      return;
    }
    if (currentPage + 1 < book.pageCount) {
      get().setPage(currentPage + 1);
      set({ activePanelIndex: 0 });
    }
  },

  prevPanel() {
    const { book, currentPage, activePanelIndex, cvByPage } = get();
    if (!book) return;
    if (activePanelIndex > 0) {
      set({ activePanelIndex: activePanelIndex - 1 });
      return;
    }
    if (currentPage > 0) {
      const targetPage = currentPage - 1;
      const prevPanels = cvByPage[targetPage]?.panels ?? [];
      get().setPage(targetPage);
      set({ activePanelIndex: Math.max(0, prevPanels.length - 1) });
    }
  },

  nextBubble() {
    const { book, currentPage, activeBubbleIndex, cvByPage } = get();
    if (!book) return;
    const bubbles = cvByPage[currentPage]?.bubbles ?? [];
    if (activeBubbleIndex + 1 < bubbles.length) {
      set({ activeBubbleIndex: activeBubbleIndex + 1 });
      return;
    }
    if (currentPage + 1 < book.pageCount) {
      get().setPage(currentPage + 1);
      set({ activeBubbleIndex: 0 });
    }
  },

  prevBubble() {
    const { book, currentPage, activeBubbleIndex, cvByPage } = get();
    if (!book) return;
    if (activeBubbleIndex > 0) {
      set({ activeBubbleIndex: activeBubbleIndex - 1 });
      return;
    }
    if (currentPage > 0) {
      const targetPage = currentPage - 1;
      const prevBubbles = cvByPage[targetPage]?.bubbles ?? [];
      get().setPage(targetPage);
      set({ activeBubbleIndex: Math.max(0, prevBubbles.length - 1) });
    }
  },

  setActivePanelIndex(index) {
    set({ activePanelIndex: Math.max(0, Math.trunc(index)) });
  },

  setActiveBubbleIndex(index) {
    set({ activeBubbleIndex: Math.max(0, Math.trunc(index)) });
  },

  setMode(mode) {
    set({ mode, zoom: 1, editingBubbles: mode === 'bubble' ? get().editingBubbles : false });
    writePrefs(snapshotPrefs(get()));
    const { currentPage } = get();
    get().prefetchAround(currentPage, mode === 'webtoon' ? 4 : 2);
  },

  setFitMode(fitMode) {
    set({ fitMode, zoom: 1 });
    writePrefs(snapshotPrefs(get()));
  },

  toggleFitMode() {
    get().setFitMode(get().fitMode === 'contain' ? 'width' : 'contain');
  },

  setAutoTranslate(autoTranslate) {
    set({ autoTranslate });
    writePrefs(snapshotPrefs(get()));
  },

  setUpscalePrefetch(upscalePrefetch) {
    set({ upscalePrefetch });
    writePrefs(snapshotPrefs(get()));
  },

  setLetteringStyle(letteringStyle) {
    set({ letteringStyle });
    writePrefs(snapshotPrefs(get()));
  },

  setBubbleShape(bubbleShape) {
    set({ bubbleShape });
    writePrefs(snapshotPrefs(get()));
  },

  setEditingBubbles(editingBubbles) {
    set({ editingBubbles });
  },

  toggleEditingBubbles() {
    set((s) => ({ editingBubbles: !s.editingBubbles }));
  },

  addBubbleRegion(page) {
    const { book, cvByPage, activeBubbleIndex } = get();
    if (!book) return;
    const existing: PageCvAnalysis = cvByPage[page] ?? {
      detectorVersion: 1,
      panelVersion: 1,
      bubbles: [],
      panels: [],
    };
    const nextId = existing.bubbles.reduce((max, b) => Math.max(max, b.id), 0) + 1;
    const ref = existing.bubbles[activeBubbleIndex];
    const w = 0.28;
    const h = 0.14;
    const x = clamp01(ref ? ref.x + 0.04 : 0.36);
    const y = clamp01(ref ? ref.y + 0.06 : 0.43);
    const region: DetectedBubble = {
      id: nextId,
      manual: true,
      source: 'manual',
      x: Math.min(x, 1 - w),
      y: Math.min(y, 1 - h),
      w,
      h,
      lineBoxes: [],
      letters: 0,
    };
    const bubbles = [...existing.bubbles, region];
    const updated: PageCvAnalysis = { ...existing, bubbles };
    set((s) => ({
      cvByPage: { ...s.cvByPage, [page]: updated },
      activeBubbleIndex: bubbles.length - 1,
    }));
    persistCvAnalysis(book.id, page, updated);
  },

  deleteBubbleRegion(page, idx) {
    const { book, cvByPage, activeBubbleIndex } = get();
    const existing = cvByPage[page];
    if (!book || !existing || idx < 0 || idx >= existing.bubbles.length) return;
    const bubbles = existing.bubbles.filter((_, i) => i !== idx);
    const updated: PageCvAnalysis = { ...existing, bubbles };
    const nextActive = bubbles.length === 0 ? 0 : Math.min(activeBubbleIndex, bubbles.length - 1);
    set((s) => ({
      cvByPage: { ...s.cvByPage, [page]: updated },
      activeBubbleIndex: nextActive,
    }));
    persistCvAnalysis(book.id, page, updated);
  },

  moveBubbleOrder(page, idx, delta) {
    const { book, cvByPage } = get();
    const existing = cvByPage[page];
    if (!book || !existing) return;
    const targetIdx = idx + delta;
    if (idx < 0 || idx >= existing.bubbles.length || targetIdx < 0 || targetIdx >= existing.bubbles.length) {
      return;
    }
    const bubbles = [...existing.bubbles];
    const [moved] = bubbles.splice(idx, 1);
    if (!moved) return;
    bubbles.splice(targetIdx, 0, moved);
    const updated: PageCvAnalysis = { ...existing, bubbles };
    set((s) => ({
      cvByPage: { ...s.cvByPage, [page]: updated },
      activeBubbleIndex: targetIdx,
    }));
    persistCvAnalysis(book.id, page, updated);
  },

  resizeBubbleRegion(page, idx, factor) {
    const { book, cvByPage } = get();
    const existing = cvByPage[page];
    if (!book || !existing || idx < 0 || idx >= existing.bubbles.length) return;
    if (!Number.isFinite(factor) || factor <= 0) return;
    const bubbles = existing.bubbles.map((b, i) => {
      if (i !== idx) return b;
      const cx = b.x + b.w / 2;
      const cy = b.y + b.h / 2;
      const w = Math.max(0.05, Math.min(0.98, b.w * factor));
      const h = Math.max(0.04, Math.min(0.98, b.h * factor));
      const x = Math.max(0, Math.min(1 - w, cx - w / 2));
      const y = Math.max(0, Math.min(1 - h, cy - h / 2));
      return { ...b, x, y, w, h, manual: true };
    });
    const updated: PageCvAnalysis = { ...existing, bubbles };
    set((s) => ({
      cvByPage: { ...s.cvByPage, [page]: updated },
    }));
    persistCvAnalysis(book.id, page, updated);
  },

  async resetAutoBubbles(page, img, client) {
    const { book, cvLoading } = get();
    if (!book || !img || cvLoading[page]) return null;
    set((s) => ({ cvLoading: { ...s.cvLoading, [page]: true } }));
    try {
      const analysis = await analyzeImageElement(img, get().direction === 'rtl', client);
      if (!analysis) {
        if (get().book?.id === book.id) {
          set((s) => ({ cvLoading: { ...s.cvLoading, [page]: false } }));
        }
        return null;
      }
      if (get().book?.id === book.id) {
        set((s) => ({
          cvByPage: { ...s.cvByPage, [page]: analysis },
          cvLoading: { ...s.cvLoading, [page]: false },
          activeBubbleIndex: 0,
        }));
      }
      persistCvAnalysis(book.id, page, analysis);
      return analysis;
    } catch {
      if (get().book?.id === book.id) {
        set((s) => ({ cvLoading: { ...s.cvLoading, [page]: false } }));
      }
      return null;
    }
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
    writePrefs(snapshotPrefs(get()));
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
      const analysis = await analyzeImageElement(img, get().direction === 'rtl', client);
      if (!analysis) {
        set((s) => ({ cvLoading: { ...s.cvLoading, [page]: false } }));
        return null;
      }
      if (get().book?.id === book.id) {
        set((s) => ({
          cvByPage: { ...s.cvByPage, [page]: analysis },
          cvLoading: { ...s.cvLoading, [page]: false },
        }));
      }
      persistCvAnalysis(book.id, page, analysis);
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
