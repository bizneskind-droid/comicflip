import { create } from 'zustand';
import {
  advanceReadingProgress,
  buildImportMetadata,
  normalizeBookmarks,
  normalizeSeriesKey,
  toggleBookmark as toggleBookmarkPure,
} from '../core/collection';
import { ComicFlipError, type ErrorCode } from '../core/errors';
import {
  ARCHIVE_LIMITS,
  type BookRecord,
  type ReadingHistoryEntry,
  type ReadingStatus,
  type SeriesGlossary,
} from '../core/types';
import { computeDigest, openArchive } from '../engines/archives';
import { comicFlipDb, openComicFlipDB } from '../platform/db';
import { blobStorage } from '../platform/storage';

export interface ImportProgress {
  currentFile: string;
  fileIndex: number;
  totalFiles: number;
  page: number;
  totalPages: number;
}

export interface ImportErrorItem {
  id: string;
  filename: string;
  code: ErrorCode;
  duplicate?: boolean;
}

export interface ImportResult {
  imported: BookRecord[];
  skipped: number;
  failed: number;
}

interface LibraryState {
  books: BookRecord[];
  history: ReadingHistoryEntry[];
  glossaries: Record<string, SeriesGlossary>;
  coverUrls: Record<string, string>;
  loaded: boolean;
  loading: boolean;
  importing: boolean;
  importProgress: ImportProgress | null;
  importErrors: ImportErrorItem[];

  loadLibrary: () => Promise<void>;
  ensureCoverUrl: (coverKey: string) => Promise<string | undefined>;
  revokeCoverUrl: (coverKey: string) => void;
  revokeAllCoverUrls: () => void;

  importFiles: (files: File[] | FileList) => Promise<ImportResult>;
  clearImportErrors: () => void;

  setStatus: (bookId: string, status: ReadingStatus) => Promise<void>;
  setRating: (bookId: string, rating: number | undefined) => Promise<void>;
  toggleFavorite: (bookId: string) => Promise<void>;
  toggleBookmark: (bookId: string, page: number) => Promise<void>;
  updateProgress: (bookId: string, page: number, durationSec?: number) => Promise<void>;
  deleteBook: (bookId: string) => Promise<void>;

  loadGlossary: (seriesKey: string) => Promise<SeriesGlossary>;
  saveGlossary: (glossary: SeriesGlossary) => Promise<void>;
}

const inflightCovers = new Map<string, Promise<string | undefined>>();

function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `cf-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function readAllHistory(): Promise<ReadingHistoryEntry[]> {
  const db = await openComicFlipDB();
  return new Promise<ReadingHistoryEntry[]>((resolve, reject) => {
    const tx = db.transaction('history', 'readonly');
    const req = tx.objectStore('history').getAll();
    req.onsuccess = () => {
      const rows = (req.result as ReadingHistoryEntry[]) ?? [];
      rows.sort((a, b) => b.timestamp - a.timestamp);
      resolve(rows);
    };
    req.onerror = () => reject(req.error ?? new Error('Failed to load reading history'));
  });
}

function toErrorCode(err: unknown): ErrorCode {
  if (err instanceof ComicFlipError) return err.code;
  return 'ARCHIVE_CORRUPT';
}

export const useLibraryStore = create<LibraryState>((set, get) => {
  async function persistBook(next: BookRecord): Promise<void> {
    await comicFlipDb.putBook(next);
    set((state) => ({
      books: state.books.map((b) => (b.id === next.id ? next : b)),
    }));
  }

  return {
    books: [],
    history: [],
    glossaries: {},
    coverUrls: {},
    loaded: false,
    loading: false,
    importing: false,
    importProgress: null,
    importErrors: [],

    async loadLibrary() {
      if (get().loading) return;
      set({ loading: true });
      try {
        const [books, history] = await Promise.all([
          comicFlipDb.getAllBooks(),
          readAllHistory(),
        ]);
        const normalized = books.map((book) => ({
          ...book,
          seriesKey: book.seriesKey || normalizeSeriesKey(book.series || book.title),
          bookmarks: normalizeBookmarks(book.bookmarks, book.pageCount),
        }));
        set({ books: normalized, history, loaded: true, loading: false });

        // Warm cover object URLs for loaded books without blocking initial paint.
        void Promise.all(
          normalized.map((b) => (b.coverKey ? get().ensureCoverUrl(b.coverKey) : undefined)),
        );
      } catch {
        set({ loading: false, loaded: true });
      }
    },

    async ensureCoverUrl(coverKey: string) {
      const existing = get().coverUrls[coverKey];
      if (existing) return existing;

      const inflight = inflightCovers.get(coverKey);
      if (inflight) return inflight;

      const task = (async () => {
        try {
          const record = await comicFlipDb.getCover(coverKey);
          if (!record?.blob) return undefined;
          const url = URL.createObjectURL(record.blob);
          set((state) => {
            if (state.coverUrls[coverKey]) {
              URL.revokeObjectURL(url);
              return state;
            }
            return { coverUrls: { ...state.coverUrls, [coverKey]: url } };
          });
          return get().coverUrls[coverKey];
        } catch {
          return undefined;
        } finally {
          inflightCovers.delete(coverKey);
        }
      })();

      inflightCovers.set(coverKey, task);
      return task;
    },

    revokeCoverUrl(coverKey: string) {
      const url = get().coverUrls[coverKey];
      if (!url) return;
      URL.revokeObjectURL(url);
      set((state) => {
        const next = { ...state.coverUrls };
        delete next[coverKey];
        return { coverUrls: next };
      });
    },

    revokeAllCoverUrls() {
      const current = get().coverUrls;
      for (const url of Object.values(current)) {
        URL.revokeObjectURL(url);
      }
      set({ coverUrls: {} });
    },

    clearImportErrors() {
      set({ importErrors: [] });
    },

    async importFiles(input: File[] | FileList): Promise<ImportResult> {
      const files = Array.from(input);
      if (files.length === 0) return { imported: [], skipped: 0, failed: 0 };

      set({ importing: true, importErrors: [] });
      const imported: BookRecord[] = [];
      const errors: ImportErrorItem[] = [];
      let skipped = 0;
      let failed = 0;

      const knownDigests = new Set(
        get()
          .books.map((b) => b.sourceDigest)
          .filter((d): d is string => Boolean(d)),
      );

      for (let fileIndex = 0; fileIndex < files.length; fileIndex++) {
        const file = files[fileIndex];
        if (!file) continue;

        set({
          importProgress: {
            currentFile: file.name,
            fileIndex: fileIndex + 1,
            totalFiles: files.length,
            page: 0,
            totalPages: 0,
          },
        });

        let bookId = '';
        let source: Awaited<ReturnType<typeof openArchive>> | null = null;
        let savedPages = false;

        try {
          if (file.size > ARCHIVE_LIMITS.MAX_BYTES) {
            throw new ComicFlipError('ARCHIVE_TOO_LARGE', 'Archive exceeds size limit');
          }

          const digest = await computeDigest(file);
          if (knownDigests.has(digest)) {
            skipped += 1;
            errors.push({
              id: createId(),
              filename: file.name,
              code: 'ARCHIVE_CORRUPT',
              duplicate: true,
            });
            continue;
          }

          source = await openArchive(file, file.name);
          if (source.count <= 0) {
            throw new ComicFlipError('ARCHIVE_NO_IMAGES', 'Archive has no images');
          }
          if (source.count > ARCHIVE_LIMITS.MAX_PAGES) {
            throw new ComicFlipError('ARCHIVE_TOO_MANY_PAGES', 'Archive exceeds page limit');
          }

          bookId = createId();
          const coverKey = `cover:${bookId}`;
          let coverBlob: Blob | null = null;

          for (let page = 0; page < source.count; page++) {
            const blob = await source.getPageBlob(page);
            if (page === 0) coverBlob = blob;
            await blobStorage.savePageBlob(bookId, page, blob);
            savedPages = true;
            set({
              importProgress: {
                currentFile: file.name,
                fileIndex: fileIndex + 1,
                totalFiles: files.length,
                page: page + 1,
                totalPages: source.count,
              },
            });
          }

          if (coverBlob) {
            await comicFlipDb.putCover({
              key: coverKey,
              bookId,
              blob: coverBlob,
              updatedAt: Date.now(),
            });
          }

          const metadata = buildImportMetadata(file.name, source.metadata);
          const series = metadata.series || metadata.title;
          const record: BookRecord = {
            id: bookId,
            title: metadata.title,
            series,
            seriesKey: normalizeSeriesKey(series),
            issue: metadata.issue,
            volume: metadata.volume,
            format: source.format,
            pageCount: source.count,
            currentPage: 0,
            furthestPage: 0,
            status: 'planned',
            favorite: false,
            bookmarks: [],
            direction: metadata.manga ? 'rtl' : 'ltr',
            metadata,
            coverKey: coverBlob ? coverKey : undefined,
            sourceDigest: digest,
            addedAt: Date.now(),
          };

          await comicFlipDb.putBook(record);
          if (coverBlob) {
            const url = URL.createObjectURL(coverBlob);
            set((state) => ({ coverUrls: { ...state.coverUrls, [coverKey]: url } }));
          }
          knownDigests.add(digest);
          imported.push(record);
          set((state) => ({ books: [record, ...state.books] }));
        } catch (err) {
          failed += 1;
          if (savedPages && bookId) {
            void blobStorage.deleteBookPages(bookId);
          }
          errors.push({
            id: createId(),
            filename: file.name,
            code: toErrorCode(err),
          });
        } finally {
          source?.dispose();
        }
      }

      set({ importing: false, importProgress: null, importErrors: errors });
      return { imported, skipped, failed };
    },

    async setStatus(bookId, status) {
      const book = get().books.find((b) => b.id === bookId);
      if (!book || book.status === status) return;
      await persistBook({ ...book, status });
    },

    async setRating(bookId, rating) {
      const book = get().books.find((b) => b.id === bookId);
      if (!book) return;
      const clamped =
        rating === undefined ? undefined : Math.max(1, Math.min(5, Math.round(rating)));
      await persistBook({ ...book, rating: clamped });
    },

    async toggleFavorite(bookId) {
      const book = get().books.find((b) => b.id === bookId);
      if (!book) return;
      await persistBook({ ...book, favorite: !book.favorite });
    },

    async toggleBookmark(bookId, page) {
      const book = get().books.find((b) => b.id === bookId);
      if (!book) return;
      const bookmarks = toggleBookmarkPure(book.bookmarks, book.pageCount, page);
      await persistBook({ ...book, bookmarks });
    },

    async updateProgress(bookId, page, durationSec = 0) {
      const book = get().books.find((b) => b.id === bookId);
      if (!book) return;
      const now = Date.now();
      const next = advanceReadingProgress(book, page, now);
      const entry: ReadingHistoryEntry = {
        bookId,
        page: next.currentPage,
        timestamp: now,
        durationSec: Math.max(0, Math.round(durationSec)),
      };
      await Promise.all([comicFlipDb.putBook(next), comicFlipDb.addHistory(entry)]);
      set((state) => ({
        books: state.books.map((b) => (b.id === bookId ? next : b)),
        history: [entry, ...state.history],
      }));
    },

    async deleteBook(bookId) {
      const existing = get().books.find((b) => b.id === bookId);
      await Promise.all([
        comicFlipDb.deleteBookCascade(bookId),
        blobStorage.deleteBookPages(bookId),
      ]);
      if (existing?.coverKey) {
        get().revokeCoverUrl(existing.coverKey);
      }
      set((state) => ({
        books: state.books.filter((b) => b.id !== bookId),
        history: state.history.filter((h) => h.bookId !== bookId),
      }));
    },

    async loadGlossary(seriesKey) {
      const key = normalizeSeriesKey(seriesKey);
      const cached = get().glossaries[key];
      if (cached) return cached;
      const stored = await comicFlipDb.getGlossary(key);
      const glossary: SeriesGlossary = stored ?? {
        seriesKey: key,
        entries: [],
        updatedAt: Date.now(),
      };
      set((state) => ({ glossaries: { ...state.glossaries, [key]: glossary } }));
      return glossary;
    },

    async saveGlossary(glossary) {
      const normalized: SeriesGlossary = {
        ...glossary,
        seriesKey: normalizeSeriesKey(glossary.seriesKey),
        updatedAt: Date.now(),
      };
      await comicFlipDb.putGlossary(normalized);
      set((state) => ({
        glossaries: { ...state.glossaries, [normalized.seriesKey]: normalized },
      }));
    },
  };
});
