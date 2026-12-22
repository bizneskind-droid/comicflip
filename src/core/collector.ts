// Pure TS reading stats & collector helpers — zero DOM/React imports.
import type { BookRecord, ReadingHistoryEntry } from './types';

export type HeatmapIntensity = 0 | 1 | 2 | 3 | 4;

export interface ReadingCalendarBucket {
  dateKey: string;
  pages: number;
  minutes: number;
  intensity: HeatmapIntensity;
}

export interface ReadingStreak {
  currentDays: number;
  longestDays: number;
  totalPagesRead: number;
  totalMinutes: number;
}

export interface ReadingBreakdown {
  total: number;
  reading: number;
  planned: number;
  completed: number;
  on_hold: number;
  dropped: number;
  completedPages: number;
  averageRating: number | null;
  ratedCount: number;
}

export type AchievementId =
  | 'first_issue'
  | 'pages_100'
  | 'streak_7'
  | 'series_completed'
  | 'collector_10';

export interface Achievement {
  id: AchievementId;
  current: number;
  target: number;
  unlocked: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function toLocalDayIndex(timestamp: number): number {
  const d = new Date(timestamp);
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS);
}

function dayIndexToDateKey(dayIndex: number): string {
  const d = new Date(dayIndex * DAY_MS);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function toIntensity(pages: number, maxPages: number): HeatmapIntensity {
  if (pages <= 0 || maxPages <= 0) return 0;
  const ratio = pages / maxPages;
  if (ratio <= 0.25) return 1;
  if (ratio <= 0.5) return 2;
  if (ratio <= 0.75) return 3;
  return 4;
}

export function buildReadingCalendar(
  history: readonly ReadingHistoryEntry[],
  days = 28,
  now = Date.now(),
): ReadingCalendarBucket[] {
  const count = Math.max(1, Math.floor(days));
  const todayIndex = toLocalDayIndex(now);
  const startIndex = todayIndex - (count - 1);

  const totals = new Map<number, { pages: number; durationSec: number }>();
  for (const entry of history) {
    if (!Number.isFinite(entry.timestamp)) continue;
    const idx = toLocalDayIndex(entry.timestamp);
    if (idx < startIndex || idx > todayIndex) continue;
    const sec = Number.isFinite(entry.durationSec) ? Math.max(0, entry.durationSec) : 0;
    const bucket = totals.get(idx);
    if (bucket) {
      bucket.pages += 1;
      bucket.durationSec += sec;
    } else {
      totals.set(idx, { pages: 1, durationSec: sec });
    }
  }

  let maxPages = 0;
  for (const bucket of totals.values()) {
    if (bucket.pages > maxPages) maxPages = bucket.pages;
  }

  const result: ReadingCalendarBucket[] = [];
  for (let i = 0; i < count; i++) {
    const idx = startIndex + i;
    const bucket = totals.get(idx);
    const pages = bucket?.pages ?? 0;
    const minutes = Math.round((bucket?.durationSec ?? 0) / 60);
    result.push({
      dateKey: dayIndexToDateKey(idx),
      pages,
      minutes,
      intensity: toIntensity(pages, maxPages),
    });
  }

  return result;
}

export function computeReadingStreak(
  history: readonly ReadingHistoryEntry[],
  now = Date.now(),
): ReadingStreak {
  const activeDays = new Set<number>();
  let totalPagesRead = 0;
  let totalDurationSec = 0;

  for (const entry of history) {
    if (!Number.isFinite(entry.timestamp)) continue;
    activeDays.add(toLocalDayIndex(entry.timestamp));
    totalPagesRead += 1;
    if (Number.isFinite(entry.durationSec) && entry.durationSec > 0) {
      totalDurationSec += entry.durationSec;
    }
  }

  if (activeDays.size === 0) {
    return {
      currentDays: 0,
      longestDays: 0,
      totalPagesRead: 0,
      totalMinutes: 0,
    };
  }

  const sorted = [...activeDays].sort((a, b) => a - b);
  let longestDays = 1;
  let run = 1;
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    if (prev !== undefined && curr !== undefined && curr === prev + 1) {
      run += 1;
      if (run > longestDays) longestDays = run;
    } else {
      run = 1;
    }
  }

  const todayIndex = toLocalDayIndex(now);
  let cursor = activeDays.has(todayIndex)
    ? todayIndex
    : activeDays.has(todayIndex - 1)
      ? todayIndex - 1
      : -1;

  let currentDays = 0;
  while (cursor !== -1 && activeDays.has(cursor)) {
    currentDays += 1;
    cursor -= 1;
  }

  return {
    currentDays,
    longestDays,
    totalPagesRead,
    totalMinutes: Math.round(totalDurationSec / 60),
  };
}

export function computeReadingBreakdown(books: readonly BookRecord[]): ReadingBreakdown {
  const breakdown: ReadingBreakdown = {
    total: books.length,
    reading: 0,
    planned: 0,
    completed: 0,
    on_hold: 0,
    dropped: 0,
    completedPages: 0,
    averageRating: null,
    ratedCount: 0,
  };

  let ratingSum = 0;
  for (const book of books) {
    breakdown[book.status] += 1;
    if (book.status === 'completed') {
      breakdown.completedPages += Math.max(0, Number(book.pageCount) || 0);
    }
    if (
      typeof book.rating === 'number' &&
      Number.isFinite(book.rating) &&
      book.rating >= 1 &&
      book.rating <= 5
    ) {
      ratingSum += book.rating;
      breakdown.ratedCount += 1;
    }
  }

  if (breakdown.ratedCount > 0) {
    breakdown.averageRating = Math.round((ratingSum / breakdown.ratedCount) * 100) / 100;
  }

  return breakdown;
}

export function computeAchievements(
  books: readonly BookRecord[],
  history: readonly ReadingHistoryEntry[],
  now = Date.now(),
): Achievement[] {
  const breakdown = computeReadingBreakdown(books);
  const streak = computeReadingStreak(history, now);

  const seriesTotals = new Map<string, { total: number; completed: number }>();
  for (const book of books) {
    const key = (book.seriesKey || book.series || book.id).trim().toLocaleLowerCase();
    const bucket = seriesTotals.get(key);
    const isCompleted = book.status === 'completed' ? 1 : 0;
    if (bucket) {
      bucket.total += 1;
      bucket.completed += isCompleted;
    } else {
      seriesTotals.set(key, { total: 1, completed: isCompleted });
    }
  }

  let completedSeriesCount = 0;
  for (const bucket of seriesTotals.values()) {
    if (bucket.total > 0 && bucket.completed === bucket.total) {
      completedSeriesCount += 1;
    }
  }

  return [
    {
      id: 'first_issue',
      current: Math.min(breakdown.completed, 1),
      target: 1,
      unlocked: breakdown.completed >= 1,
    },
    {
      id: 'pages_100',
      current: Math.min(streak.totalPagesRead, 100),
      target: 100,
      unlocked: streak.totalPagesRead >= 100,
    },
    {
      id: 'streak_7',
      current: Math.min(streak.longestDays, 7),
      target: 7,
      unlocked: streak.longestDays >= 7,
    },
    {
      id: 'series_completed',
      current: Math.min(completedSeriesCount, 1),
      target: 1,
      unlocked: completedSeriesCount >= 1,
    },
    {
      id: 'collector_10',
      current: Math.min(books.length, 10),
      target: 10,
      unlocked: books.length >= 10,
    },
  ];
}
