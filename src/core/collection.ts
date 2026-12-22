// Pure TS port of ComicFlip v1 collection.js — zero DOM/React imports.
import type { BookRecord, ComicMetadata, ReadingStatus } from './types';

export interface InferredMetadata {
  title: string;
  series: string;
  issue: string;
  arc: string;
  characters: string;
}

export interface LegacyRepairInput {
  title: string;
  series?: string;
  issue?: string;
  archiveTitle?: string;
  demo?: boolean;
  manualSeries?: boolean;
}

export interface SeriesGap {
  series: string;
  owned: number;
  from: number;
  to: number;
  count: number;
  missing: number[];
}

export interface LibraryStats {
  total: number;
  series: number;
  planned: number;
  reading: number;
  completed: number;
  on_hold: number;
  dropped: number;
  pages: number;
  bookmarks: number;
  favorite: number;
}

export interface PageChunkPlan {
  all: number[];
  total: number;
  initial: number;
  slice(chunkIndex: number): number[];
}

export interface WishItem {
  series: string;
  issue?: string;
}

export const READING_STATUSES: readonly ReadingStatus[] = [
  'reading',
  'planned',
  'completed',
  'on_hold',
  'dropped',
];

const RELEASE_TAG_RE =
  /\s*[([](?:digital(?: edition)?|web(?:[- .][^\])]+)?|scan(?:ned)?|c2c|fixed|retail|empire|dcp|[\w-]+-(?:empire|dcp)|\d+\s+covers?|(?:rus|eng|russian|english)(?: translation)?)[)\]]\s*$/i;
const NUMBER_AT_END_RE =
  /(?:\s*[-–—]\s*|\s+|#)(?:#\s*|№\s*|issue\s*)?(\d{1,4}(?:\.\d+)?[a-z]?)\s*(?:(?:of|из)\s+\d{1,4}|\(\s*(?:of|из)\s+\d{1,4}\s*\))?\s*$/i;
const YEAR_RE = /^(19|20)\d{2}$/;
const VOL_END_RE = /\b(?:vol(?:ume)?|том)\.?$/i;
const KEEP_TAG_RE = /^(?:vol(?:ume)?\b|том\b|annual\b|special\b|part\b|часть\b)/i;
const RELEASE_NOTE_PREFIX_RE =
  /^(?:web|scan|translat|перевод|digital|retail|release|rip|rus\b|eng\b)/i;
const ARCHIVE_EXT_RE = /\.(?:cbz|cbr|zip|rar|pdf)$/i;
const LEGACY_NUMBER_RE =
  /(?:\s*[-–—_]\s*|\s+|#)(?:#\s*|№\s*|issue\s*)?(\d{1,4}(?:\.\d+)?[a-z]?)\s*$/i;

export function cleanText(value: unknown): string {
  return String(value ?? '')
    .replace(/_+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function matchIssue(input: string): RegExpMatchArray | null {
  const m = input.match(NUMBER_AT_END_RE);
  if (!m || m.index === undefined) return null;
  const num = m[1] ?? '';
  if (YEAR_RE.test(num)) return null;
  const prefix = input.slice(0, m.index).trim();
  if (!prefix || VOL_END_RE.test(prefix)) return null;
  return m;
}

export function cleanTitle(value: unknown): string {
  let s = cleanText(value).replace(ARCHIVE_EXT_RE, '').trim();
  let prev: string;
  do {
    prev = s;
    s = s
      .replace(/\s*\((?:19|20)\d{2}\)\s*$/, '')
      .replace(RELEASE_TAG_RE, '')
      .trim();
    const tag = s.match(/\s*[([]([^()[\]]+)[)\]]\s*$/);
    if (tag && tag.index !== undefined) {
      const inner = (tag[1] ?? '').trim();
      if (!KEEP_TAG_RE.test(inner)) {
        const stem = s.slice(0, tag.index).trim();
        if (matchIssue(stem) && RELEASE_NOTE_PREFIX_RE.test(inner)) {
          s = stem;
        }
      }
    }
  } while (prev !== s);
  return s || cleanText(value) || 'Untitled';
}

export function inferFromFilename(value: unknown): InferredMetadata {
  const raw = cleanTitle(value);
  const m = matchIssue(raw);
  return {
    title: raw,
    series: m && m.index !== undefined ? raw.slice(0, m.index).trim() : raw,
    issue: m ? (m[1] ?? '') : '',
    arc: '',
    characters: '',
  };
}

function legacyInfer(value: string): { series: string; issue: string } {
  const raw = value.trim();
  const m = raw.match(LEGACY_NUMBER_RE);
  return {
    series: m && m.index !== undefined ? raw.slice(0, m.index).trim() || raw : raw,
    issue: m ? (m[1] ?? '') : '',
  };
}

const sameText = (a: unknown, b: unknown): boolean =>
  cleanText(a).toLocaleLowerCase() === cleanText(b).toLocaleLowerCase();

const sameIssue = (a: unknown, b: unknown): boolean =>
  !a ||
  String(a).replace(/^0+(?=\d)/, '').toLowerCase() ===
    String(b).replace(/^0+(?=\d)/, '').toLowerCase();

export function repairLegacyMetadata<T extends LegacyRepairInput>(book: T): T {
  if (book.demo || book.manualSeries) return book;
  const archiveTitle = book.archiveTitle ?? book.title;
  const old = legacyInfer(book.title);
  const nu = inferFromFilename(archiveTitle);
  const fromSeries = inferFromFilename(book.series ?? '');
  const looksAuto =
    !book.series ||
    sameText(book.series, book.title) ||
    sameText(book.series, archiveTitle) ||
    sameText(book.series, old.series);
  const canRepair = Boolean(nu.issue) && looksAuto && sameIssue(book.issue, nu.issue);
  const numberedSeries =
    Boolean(fromSeries.issue) &&
    sameIssue(book.issue, fromSeries.issue) &&
    sameIssue(nu.issue, fromSeries.issue) &&
    sameText(nu.series, fromSeries.series);

  if (canRepair || numberedSeries) {
    const next = canRepair ? nu : fromSeries;
    return {
      ...book,
      title: sameText(book.title, archiveTitle) ? nu.title : book.title,
      series: next.series,
      issue: book.issue || next.issue,
    };
  }
  return book;
}

export function buildImportMetadata(
  filename: string,
  meta: Partial<ComicMetadata> = {},
): ComicMetadata & { archiveTitle: string } {
  const f = inferFromFilename(filename);
  const merged = {
    title: meta.title || f.title,
    series: meta.series || f.series,
    issue: meta.issue || (f.issue || undefined),
    volume: meta.volume,
    storyArc: meta.storyArc,
    publisher: meta.publisher,
    writer: meta.writer,
    year: meta.year,
    genre: meta.genre,
    characters: meta.characters,
    summary: meta.summary,
    manga: meta.manga,
    archiveTitle: filename,
  };
  return repairLegacyMetadata(merged);
}

export function normalizeSeriesKey(value: unknown): string {
  return cleanText(value).toLocaleLowerCase();
}

export function parseIssueNumber(value: unknown): number | null {
  const s = String(value ?? '').trim();
  return /^\d{1,4}$/.test(s) ? Number(s) : null;
}

export function normalizeBookmarks(
  bookmarks: readonly number[] | undefined,
  pageCount: number,
): number[] {
  const cap = Math.max(0, Number(pageCount) || 0);
  const raw = Array.isArray(bookmarks) ? bookmarks : [];
  return [...new Set(raw.filter((n) => Number.isInteger(n) && n >= 0 && n < cap))].sort(
    (a, b) => a - b,
  );
}

export function toggleBookmark(
  bookmarks: readonly number[] | undefined,
  pageCount: number,
  page: number,
): number[] {
  const marks = normalizeBookmarks(bookmarks, pageCount);
  if (!Number.isInteger(page) || page < 0 || page >= pageCount) return marks;
  return marks.includes(page)
    ? marks.filter((x) => x !== page)
    : [...marks, page].sort((a, b) => a - b);
}

export function computeFurthestPage(
  book: Pick<BookRecord, 'pageCount' | 'currentPage' | 'furthestPage' | 'lastReadAt'>,
): number {
  if (!book.lastReadAt) return -1;
  const maxIndex = Math.max(0, (book.pageCount || 1) - 1);
  const raw = Number.isFinite(book.furthestPage)
    ? Math.max(book.furthestPage, Number(book.currentPage) || 0)
    : Number(book.currentPage) || 0;
  return Math.max(0, Math.min(maxIndex, raw));
}

export function computeProgress(
  book: Pick<BookRecord, 'pageCount' | 'currentPage' | 'furthestPage' | 'lastReadAt'>,
): number {
  const furthest = computeFurthestPage(book);
  if (furthest < 0) return 0;
  return Math.min(100, Math.round(((furthest + 1) / Math.max(1, book.pageCount)) * 100));
}

export function deriveReadingStatus(
  book: Pick<BookRecord, 'pageCount' | 'currentPage' | 'furthestPage' | 'lastReadAt' | 'status'>,
): ReadingStatus {
  if (book.status === 'on_hold' || book.status === 'dropped') return book.status;
  const furthest = computeFurthestPage(book);
  if (furthest < 0) return 'planned';
  if (furthest >= book.pageCount - 1) return 'completed';
  return 'reading';
}

export function isValidReadingStatus(value: unknown): value is ReadingStatus {
  return typeof value === 'string' && (READING_STATUSES as readonly string[]).includes(value);
}

export function advanceReadingProgress<
  T extends Pick<BookRecord, 'pageCount' | 'currentPage' | 'furthestPage' | 'lastReadAt' | 'status'>,
>(book: T, page: number, now = Date.now()): T {
  const maxIndex = Math.max(0, (book.pageCount || 1) - 1);
  const clamped = Math.max(0, Math.min(maxIndex, Math.floor(page)));
  const furthestPage = Math.max(book.lastReadAt ? book.furthestPage : 0, clamped);
  const nextStatus: ReadingStatus =
    furthestPage >= maxIndex
      ? 'completed'
      : book.status === 'planned'
        ? 'reading'
        : book.status;
  return {
    ...book,
    currentPage: clamped,
    furthestPage,
    lastReadAt: now,
    status: nextStatus,
  };
}

export function planPageChunks(
  pageCount: number,
  marks: readonly number[],
  onlyBookmarks: boolean,
  currentPage: number,
  chunkSize = 18,
): PageChunkPlan {
  const size = Math.max(1, chunkSize);
  const all = onlyBookmarks
    ? [...marks]
    : Array.from({ length: Math.max(0, pageCount) }, (_, i) => i);
  const total = Math.max(1, Math.ceil(all.length / size));
  const at = all.indexOf(currentPage);
  return {
    all,
    total,
    initial: at >= 0 ? Math.floor(at / size) : 0,
    slice: (index: number) => all.slice(index * size, (index + 1) * size),
  };
}

export function detectSeriesGaps(
  books: ReadonlyArray<Pick<BookRecord, 'series' | 'issue' | 'volume' | 'metadata'>>,
  limit = 200,
): SeriesGap[] {
  const groups = new Map<string, { series: string; owned: Set<number> }>();
  for (const b of books) {
    const n = parseIssueNumber(b.issue);
    const key = normalizeSeriesKey(b.series);
    if (n === null || !key) continue;
    const edition = `${key}|${cleanText(b.volume ?? '')}|${cleanText(b.metadata.publisher ?? '')}`;
    let group = groups.get(edition);
    if (!group) {
      group = {
        series: b.series + (b.volume ? ` · Том ${b.volume}` : ''),
        owned: new Set<number>(),
      };
      groups.set(edition, group);
    }
    group.owned.add(n);
  }

  return [...groups.values()]
    .flatMap((group) => {
      const nums = [...group.owned].sort((a, b) => a - b);
      const first = nums[0];
      const last = nums[nums.length - 1];
      if (first === undefined || last === undefined || nums.length < 2) return [];
      const count = last - first + 1 - nums.length;
      if (count <= 0) return [];
      const missing: number[] = [];
      for (let i = first + 1; i < last && missing.length < limit; i++) {
        if (!group.owned.has(i)) missing.push(i);
      }
      return [{ series: group.series, owned: nums.length, from: first, to: last, count, missing }];
    })
    .sort((a, b) => a.series.localeCompare(b.series, 'ru', { numeric: true }));
}

export function computeLibraryStats(books: readonly BookRecord[]): LibraryStats {
  const stats: LibraryStats = {
    total: books.length,
    series: new Set(books.map((b) => b.seriesKey || normalizeSeriesKey(b.series)).filter(Boolean))
      .size,
    planned: 0,
    reading: 0,
    completed: 0,
    on_hold: 0,
    dropped: 0,
    pages: 0,
    bookmarks: 0,
    favorite: 0,
  };
  for (const b of books) {
    stats[b.status] += 1;
    stats.pages += Math.max(0, Number(b.pageCount) || 0);
    stats.bookmarks += normalizeBookmarks(b.bookmarks, b.pageCount).length;
    if (b.favorite) stats.favorite += 1;
  }
  return stats;
}

export function wishKey(series: string, issue?: string): string {
  const num = parseIssueNumber(issue);
  return `${normalizeSeriesKey(series)}|${num === null ? cleanText(issue ?? '').toLocaleLowerCase() : num}`;
}

export function isWishOwned(
  wish: WishItem,
  books: ReadonlyArray<Pick<BookRecord, 'series' | 'title' | 'issue'>>,
): boolean {
  const target = wishKey(wish.series, wish.issue);
  return books.some((b) => wishKey(b.series || b.title, b.issue) === target);
}
