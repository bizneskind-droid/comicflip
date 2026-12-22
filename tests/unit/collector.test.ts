import { describe, expect, it } from 'vitest';
import {
  buildReadingCalendar,
  computeAchievements,
  computeReadingBreakdown,
  computeReadingStreak,
} from '../../src/core/collector';
import type { BookRecord, ReadingHistoryEntry } from '../../src/core/types';

function localTs(year: number, month1Based: number, day: number, hour = 12): number {
  return new Date(year, month1Based - 1, day, hour, 0, 0).getTime();
}

function makeBook(overrides: Partial<BookRecord> = {}): BookRecord {
  return {
    id: 'book-1',
    title: 'Saga 001',
    series: 'Saga',
    seriesKey: 'saga',
    issue: '001',
    format: 'zip',
    pageCount: 24,
    currentPage: 0,
    furthestPage: 0,
    status: 'planned',
    favorite: false,
    bookmarks: [],
    direction: 'ltr',
    metadata: { title: 'Saga 001', series: 'Saga', issue: '001' },
    addedAt: 1000,
    ...overrides,
  };
}

describe('collector reading calendar', () => {
  it('returns 28 chronological daily buckets ending today', () => {
    const now = localTs(2026, 6, 28, 18);
    const calendar = buildReadingCalendar([], 28, now);

    expect(calendar).toHaveLength(28);
    expect(calendar[0]?.dateKey).toBe('2026-06-01');
    expect(calendar[27]?.dateKey).toBe('2026-06-28');
    expect(calendar.every((b) => b.pages === 0 && b.minutes === 0 && b.intensity === 0)).toBe(true);
  });

  it('scales intensity buckets from 0 to 4 relative to the peak day', () => {
    const now = localTs(2026, 6, 28, 18);
    const history: ReadingHistoryEntry[] = [
      // 1 page (ratio 0.25 -> intensity 1)
      { bookId: 'b1', page: 0, timestamp: localTs(2026, 6, 25), durationSec: 60 },
      // 2 pages (ratio 0.50 -> intensity 2)
      { bookId: 'b1', page: 1, timestamp: localTs(2026, 6, 26), durationSec: 60 },
      { bookId: 'b1', page: 2, timestamp: localTs(2026, 6, 26), durationSec: 60 },
      // 3 pages (ratio 0.75 -> intensity 3)
      { bookId: 'b1', page: 3, timestamp: localTs(2026, 6, 27), durationSec: 40 },
      { bookId: 'b1', page: 4, timestamp: localTs(2026, 6, 27), durationSec: 40 },
      { bookId: 'b1', page: 5, timestamp: localTs(2026, 6, 27), durationSec: 40 },
      // 4 pages (ratio 1.00 -> intensity 4)
      { bookId: 'b1', page: 6, timestamp: localTs(2026, 6, 28), durationSec: 90 },
      { bookId: 'b1', page: 7, timestamp: localTs(2026, 6, 28), durationSec: 90 },
      { bookId: 'b1', page: 8, timestamp: localTs(2026, 6, 28), durationSec: 90 },
      { bookId: 'b1', page: 9, timestamp: localTs(2026, 6, 28), durationSec: 90 },
      // Out of range (ignored)
      { bookId: 'b1', page: 0, timestamp: localTs(2026, 4, 1), durationSec: 300 },
    ];

    const calendar = buildReadingCalendar(history, 28, now);
    expect(calendar[23]?.intensity).toBe(0);
    expect(calendar[24]).toEqual({ dateKey: '2026-06-25', pages: 1, minutes: 1, intensity: 1 });
    expect(calendar[25]).toEqual({ dateKey: '2026-06-26', pages: 2, minutes: 2, intensity: 2 });
    expect(calendar[26]).toEqual({ dateKey: '2026-06-27', pages: 3, minutes: 2, intensity: 3 });
    expect(calendar[27]).toEqual({ dateKey: '2026-06-28', pages: 4, minutes: 6, intensity: 4 });
  });
});

describe('collector reading streak', () => {
  it('returns zeroes for empty history', () => {
    expect(computeReadingStreak([], localTs(2026, 6, 28))).toEqual({
      currentDays: 0,
      longestDays: 0,
      totalPagesRead: 0,
      totalMinutes: 0,
    });
  });

  it('tracks consecutive days and preserves longest streak across gaps', () => {
    const now = localTs(2026, 6, 28, 20);
    const history: ReadingHistoryEntry[] = [
      // Earlier 4-day streak: June 10–13
      { bookId: 'b1', page: 0, timestamp: localTs(2026, 6, 10), durationSec: 60 },
      { bookId: 'b1', page: 1, timestamp: localTs(2026, 6, 11), durationSec: 60 },
      { bookId: 'b1', page: 2, timestamp: localTs(2026, 6, 12), durationSec: 60 },
      { bookId: 'b1', page: 3, timestamp: localTs(2026, 6, 13), durationSec: 60 },
      // Gap, then current 2-day streak ending today: June 27–28
      { bookId: 'b1', page: 4, timestamp: localTs(2026, 6, 27), durationSec: 120 },
      { bookId: 'b1', page: 5, timestamp: localTs(2026, 6, 28), durationSec: 180 },
      { bookId: 'b1', page: 6, timestamp: localTs(2026, 6, 28, 21), durationSec: 60 },
    ];

    expect(computeReadingStreak(history, now)).toEqual({
      currentDays: 2,
      longestDays: 4,
      totalPagesRead: 7,
      totalMinutes: 10,
    });
  });

  it('resets current streak after a missed day', () => {
    const now = localTs(2026, 6, 28, 20);
    const history: ReadingHistoryEntry[] = [
      { bookId: 'b1', page: 0, timestamp: localTs(2026, 6, 24), durationSec: 60 },
      { bookId: 'b1', page: 1, timestamp: localTs(2026, 6, 25), durationSec: 60 },
      { bookId: 'b1', page: 2, timestamp: localTs(2026, 6, 26), durationSec: 60 },
    ];

    const streak = computeReadingStreak(history, now);
    expect(streak.currentDays).toBe(0);
    expect(streak.longestDays).toBe(3);
    expect(streak.totalPagesRead).toBe(3);
    expect(streak.totalMinutes).toBe(3);
  });

  it('keeps current streak alive when last activity was yesterday', () => {
    const now = localTs(2026, 6, 28, 9);
    const history: ReadingHistoryEntry[] = [
      { bookId: 'b1', page: 0, timestamp: localTs(2026, 6, 26), durationSec: 60 },
      { bookId: 'b1', page: 1, timestamp: localTs(2026, 6, 27), durationSec: 60 },
    ];

    expect(computeReadingStreak(history, now).currentDays).toBe(2);
  });
});

describe('collector reading breakdown', () => {
  it('computes status counts, completed pages, and average rating', () => {
    const books: BookRecord[] = [
      makeBook({ id: '1', status: 'reading', pageCount: 30, rating: 4 }),
      makeBook({ id: '2', status: 'completed', pageCount: 100, rating: 5 }),
      makeBook({ id: '3', status: 'completed', pageCount: 50, rating: 3 }),
      makeBook({ id: '4', status: 'planned', pageCount: 20 }),
      makeBook({ id: '5', status: 'on_hold', pageCount: 40, rating: undefined }),
      makeBook({ id: '6', status: 'dropped', pageCount: 10 }),
    ];

    expect(computeReadingBreakdown(books)).toEqual({
      total: 6,
      reading: 1,
      planned: 1,
      completed: 2,
      on_hold: 1,
      dropped: 1,
      completedPages: 150,
      averageRating: 4,
      ratedCount: 3,
    });
  });

  it('returns null averageRating when no books are rated', () => {
    const breakdown = computeReadingBreakdown([makeBook({ id: '1', status: 'planned' })]);
    expect(breakdown.averageRating).toBeNull();
    expect(breakdown.ratedCount).toBe(0);
    expect(breakdown.completedPages).toBe(0);
  });
});

describe('collector achievements', () => {
  it('returns all achievements locked with zero progress for empty library and history', () => {
    const achievements = computeAchievements([], [], localTs(2026, 6, 28));
    expect(achievements).toEqual([
      { id: 'first_issue', current: 0, target: 1, unlocked: false },
      { id: 'pages_100', current: 0, target: 100, unlocked: false },
      { id: 'streak_7', current: 0, target: 7, unlocked: false },
      { id: 'series_completed', current: 0, target: 1, unlocked: false },
      { id: 'collector_10', current: 0, target: 10, unlocked: false },
    ]);
  });

  it('unlocks achievements accurately and caps current at target', () => {
    const now = localTs(2026, 6, 28, 12);
    const books: BookRecord[] = [
      ...Array.from({ length: 10 }, (_, idx) =>
        makeBook({
          id: `saga-${idx + 1}`,
          series: 'Saga',
          seriesKey: 'saga',
          issue: String(idx + 1).padStart(3, '0'),
          status: idx === 0 ? 'completed' : 'reading',
        }),
      ),
      makeBook({
        id: 'standalone-1',
        series: 'One Shot',
        seriesKey: 'one-shot',
        status: 'completed',
      }),
    ];

    const history: ReadingHistoryEntry[] = [
      ...Array.from({ length: 7 }, (_, dayOffset) => ({
        bookId: 'saga-1',
        page: dayOffset,
        timestamp: localTs(2026, 6, 22 + dayOffset),
        durationSec: 60,
      })),
      ...Array.from({ length: 98 }, (_, i) => ({
        bookId: 'saga-1',
        page: i % 24,
        timestamp: localTs(2026, 6, 28),
        durationSec: 10,
      })),
    ];

    const achievements = computeAchievements(books, history, now);
    expect(achievements).toEqual([
      { id: 'first_issue', current: 1, target: 1, unlocked: true },
      { id: 'pages_100', current: 100, target: 100, unlocked: true },
      { id: 'streak_7', current: 7, target: 7, unlocked: true },
      { id: 'series_completed', current: 1, target: 1, unlocked: true },
      { id: 'collector_10', current: 10, target: 10, unlocked: true },
    ]);
  });

  it('keeps series_completed locked when a series still has unfinished issues', () => {
    const books: BookRecord[] = [
      makeBook({ id: 'b1', seriesKey: 'saga', status: 'completed' }),
      makeBook({ id: 'b2', seriesKey: 'saga', status: 'reading' }),
    ];
    const achievements = computeAchievements(books, [], localTs(2026, 6, 28));
    const seriesAch = achievements.find((a) => a.id === 'series_completed');
    expect(seriesAch).toEqual({ id: 'series_completed', current: 0, target: 1, unlocked: false });
  });
});
