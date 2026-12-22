import { describe, expect, it } from 'vitest';
import {
  advanceReadingProgress,
  buildImportMetadata,
  cleanTitle,
  computeFurthestPage,
  computeLibraryStats,
  computeProgress,
  deriveReadingStatus,
  detectSeriesGaps,
  inferFromFilename,
  isValidReadingStatus,
  isWishOwned,
  normalizeBookmarks,
  normalizeSeriesKey,
  parseIssueNumber,
  planPageChunks,
  repairLegacyMetadata,
  toggleBookmark,
} from '../../src/core/collection';
import type { BookRecord } from '../../src/core/types';

function makeBook(overrides: Partial<BookRecord> = {}): BookRecord {
  return {
    id: 'book-1',
    title: 'Saga 001',
    series: 'Saga',
    seriesKey: 'saga',
    issue: '001',
    format: 'zip',
    pageCount: 20,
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

describe('collection metadata helpers', () => {
  it('cleans filenames and release tags while preserving editions', () => {
    expect(cleanTitle('Batman_012_(2023)_(Digital)_(Zone-Empire).cbz')).toBe('Batman 012');
    expect(cleanTitle('Berserk_Vol._03_(RUS).cbr')).toBe('Berserk Vol. 03');
    expect(cleanTitle('Saga 004 (of 6) (Web-Rip).cbz')).toBe('Saga 004 (of 6)');
  });

  it('infers series and issue numbers accurately', () => {
    expect(inferFromFilename('Invincible_#045_(2007).cbz')).toMatchObject({
      title: 'Invincible #045',
      series: 'Invincible',
      issue: '045',
    });
    expect(inferFromFilename('Akira 1988.cbz')).toMatchObject({
      series: 'Akira 1988',
      issue: '',
    });
    expect(inferFromFilename('One Piece Vol. 12.cbz')).toMatchObject({
      series: 'One Piece Vol. 12',
      issue: '',
    });
    expect(inferFromFilename('Человек-Паук №012 (из 24).cbz')).toMatchObject({
      series: 'Человек-Паук',
      issue: '012',
    });
  });

  it('repairs legacy auto metadata without overriding manual series', () => {
    const repaired = repairLegacyMetadata({
      title: 'Saga 005.cbz',
      series: 'Saga 005.cbz',
      issue: '5',
      archiveTitle: 'Saga 005 (Digital).cbz',
    });
    expect(repaired.series).toBe('Saga');
    expect(repaired.issue).toBe('5');

    const manual = repairLegacyMetadata({
      title: 'Saga 005.cbz',
      series: 'Custom Series',
      issue: '5',
      manualSeries: true,
    });
    expect(manual.series).toBe('Custom Series');
  });

  it('merges ComicInfo metadata with filename fallback', () => {
    const merged = buildImportMetadata('Saga_002_(Digital).cbz', {
      title: 'Chapter Two',
      publisher: 'Image',
    });
    expect(merged.series).toBe('Saga');
    expect(merged.issue).toBe('002');
    expect(merged.title).toBe('Chapter Two');
    expect(merged.publisher).toBe('Image');
  });

  it('normalizes series keys and parses integer issues only', () => {
    expect(normalizeSeriesKey('  The__Walking   Dead ')).toBe('the walking dead');
    expect(parseIssueNumber('007')).toBe(7);
    expect(parseIssueNumber('12.5')).toBeNull();
    expect(parseIssueNumber('Annual 1')).toBeNull();
  });
});

describe('collection reading state and bookmarks', () => {
  it('normalizes and toggles bookmarks within page bounds', () => {
    expect(normalizeBookmarks([5, -1, 20, 2, 5, 1.5], 10)).toEqual([2, 5]);
    expect(toggleBookmark([2, 5], 10, 4)).toEqual([2, 4, 5]);
    expect(toggleBookmark([2, 5], 10, 5)).toEqual([2]);
    expect(toggleBookmark([2, 5], 10, 10)).toEqual([2, 5]);
  });

  it('computes furthest page, progress, and Anixart reading status', () => {
    const planned = makeBook({ lastReadAt: undefined, status: 'planned' });
    expect(computeFurthestPage(planned)).toBe(-1);
    expect(computeProgress(planned)).toBe(0);
    expect(deriveReadingStatus(planned)).toBe('planned');

    const reading = advanceReadingProgress(planned, 9, 2000);
    expect(reading.currentPage).toBe(9);
    expect(reading.furthestPage).toBe(9);
    expect(reading.status).toBe('reading');
    expect(computeProgress(reading)).toBe(50);

    const backRead = advanceReadingProgress(reading, 2, 3000);
    expect(backRead.currentPage).toBe(2);
    expect(backRead.furthestPage).toBe(9);
    expect(deriveReadingStatus(backRead)).toBe('reading');

    const done = advanceReadingProgress(backRead, 19, 4000);
    expect(done.status).toBe('completed');
    expect(computeProgress(done)).toBe(100);

    expect(deriveReadingStatus(makeBook({ status: 'on_hold', lastReadAt: 1000 }))).toBe('on_hold');
    expect(deriveReadingStatus(makeBook({ status: 'dropped', lastReadAt: 1000 }))).toBe('dropped');
    expect(isValidReadingStatus('on_hold')).toBe(true);
    expect(isValidReadingStatus('unread')).toBe(false);
  });

  it('plans page chunks for full book and bookmarks-only views', () => {
    const full = planPageChunks(40, [3, 19, 35], false, 20, 18);
    expect(full.total).toBe(3);
    expect(full.initial).toBe(1);
    expect(full.slice(2)).toEqual([36, 37, 38, 39]);

    const marks = planPageChunks(40, [3, 19, 35], true, 19, 2);
    expect(marks.total).toBe(2);
    expect(marks.initial).toBe(0);
    expect(marks.slice(1)).toEqual([35]);
  });
});

describe('series gaps, stats, and wishlist helpers', () => {
  it('detects internal gaps per edition and ignores non-integer specials', () => {
    const books = [
      makeBook({ id: '1', series: 'Saga', issue: '1', volume: '1' }),
      makeBook({ id: '2', series: 'Saga', issue: '4', volume: '1' }),
      makeBook({ id: '3', series: 'Saga', issue: '2.5', volume: '1' }),
      makeBook({ id: '4', series: 'Saga', issue: '10', volume: '2' }),
    ];
    expect(detectSeriesGaps(books)).toEqual([
      {
        series: 'Saga · Том 1',
        owned: 2,
        from: 1,
        to: 4,
        count: 2,
        missing: [2, 3],
      },
    ]);
  });

  it('computes library stats and checks wishlist ownership', () => {
    const books = [
      makeBook({ id: '1', status: 'reading', pageCount: 20, bookmarks: [0, 5], favorite: true }),
      makeBook({
        id: '2',
        series: 'Akira',
        seriesKey: 'akira',
        issue: '2',
        status: 'completed',
        pageCount: 30,
        bookmarks: [1],
      }),
    ];
    expect(computeLibraryStats(books)).toEqual({
      total: 2,
      series: 2,
      planned: 0,
      reading: 1,
      completed: 1,
      on_hold: 0,
      dropped: 0,
      pages: 50,
      bookmarks: 3,
      favorite: 1,
    });
    expect(isWishOwned({ series: 'Saga', issue: '1' }, books)).toBe(true);
    expect(isWishOwned({ series: 'Saga', issue: '2' }, books)).toBe(false);
  });
});
