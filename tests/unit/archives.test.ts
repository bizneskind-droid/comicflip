import 'fake-indexeddb/auto';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { ComicFlipError } from '../../src/core/errors';
import { ARCHIVE_LIMITS, type BookRecord } from '../../src/core/types';
import {
  computeDigest,
  openArchive,
  parseComicInfoXml,
  sniffArchiveFormat,
  sniffArchiveMagic,
} from '../../src/engines/archives';
import { closeComicFlipDB, comicFlipDb } from '../../src/platform/db';
import { blobStorage } from '../../src/platform/storage';

describe('archive magic-byte sniffing', () => {
  it('identifies ZIP, RAR4, RAR5, PDF, and 7z signatures', () => {
    expect(sniffArchiveMagic(new Uint8Array([0x50, 0x4b, 0x03, 0x04]))).toBe('zip');
    expect(sniffArchiveMagic(new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00]))).toBe('rar');
    expect(sniffArchiveMagic(new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00]))).toBe('rar');
    expect(sniffArchiveMagic(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]))).toBe('pdf');
    expect(sniffArchiveMagic(new Uint8Array([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]))).toBe('7z');
    expect(sniffArchiveMagic(new Uint8Array([0x00, 0x01, 0x02, 0x03]))).toBeNull();
  });

  it('rejects 7z and unknown formats with ARCHIVE_UNSUPPORTED_FORMAT', async () => {
    const sevenZ = new Blob([new Uint8Array([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0x00, 0x00])]);
    await expect(sniffArchiveFormat(sevenZ)).rejects.toMatchObject({
      name: 'ComicFlipError',
      code: 'ARCHIVE_UNSUPPORTED_FORMAT',
    });

    const garbage = new Blob([new Uint8Array([1, 2, 3, 4])]);
    await expect(sniffArchiveFormat(garbage)).rejects.toBeInstanceOf(ComicFlipError);
  });

  it('rejects oversized blobs without reading them', async () => {
    const fakeLarge = {
      size: ARCHIVE_LIMITS.MAX_BYTES + 1,
      slice: () => new Blob([]),
    } as unknown as Blob;
    await expect(sniffArchiveFormat(fakeLarge)).rejects.toMatchObject({
      code: 'ARCHIVE_TOO_LARGE',
    });
  });
});

describe('ComicInfo.xml parser', () => {
  it('parses tags, entities, CDATA, characters, and manga flags without DOM', () => {
    const xml = `<?xml version="1.0"?>
      <!-- comment -->
      <ComicInfo>
        <Title>A &amp; B</Title>
        <Series><![CDATA[Berserk]]></Series>
        <Number>012</Number>
        <Volume>4</Volume>
        <StoryArc>Golden Age</StoryArc>
        <Publisher>Hakusensha</Publisher>
        <Writer>Kentaro Miura</Writer>
        <Year>1992</Year>
        <Genre>Dark Fantasy</Genre>
        <Characters>Guts, Griffith, Casca</Characters>
        <Summary>Test &lt;summary&gt; &#33;</Summary>
        <Manga>YesAndRightToLeft</Manga>
      </ComicInfo>`;

    expect(parseComicInfoXml(xml)).toEqual({
      title: 'A & B',
      series: 'Berserk',
      issue: '012',
      volume: '4',
      storyArc: 'Golden Age',
      publisher: 'Hakusensha',
      writer: 'Kentaro Miura',
      year: 1992,
      genre: 'Dark Fantasy',
      characters: ['Guts', 'Griffith', 'Casca'],
      summary: 'Test <summary> !',
      manga: true,
    });
  });
});

describe('JSZip CBZ import and digest', () => {
  it('opens an in-memory CBZ, ignores junk, sorts naturally, and reads pages lazily', async () => {
    const zip = new JSZip();
    zip.file('__MACOSX/._01.jpg', new Uint8Array([1]));
    zip.file('.DS_Store', new Uint8Array([2]));
    zip.file('page10.png', new Uint8Array([10, 10]));
    zip.file('page2.jpg', new Uint8Array([2, 2, 2]));
    zip.file('ComicInfo.xml', '<ComicInfo><Series>Test Series</Series><Number>3</Number></ComicInfo>');

    const buffer = await zip.generateAsync({ type: 'uint8array' });
    const blob = new Blob([buffer as BlobPart], { type: 'application/octet-stream' });

    const source = await openArchive(blob, 'Test_Series_003_(Digital).cbz');
    expect(source.format).toBe('zip');
    expect(source.count).toBe(2);
    expect(source.metadata?.series).toBe('Test Series');
    expect(source.metadata?.issue).toBe('3');

    const p0 = await source.getPageBlob(0);
    const p1 = await source.getPageBlob(1);
    expect(p0.type).toBe('image/jpeg');
    expect(new Uint8Array(await p0.arrayBuffer())).toEqual(new Uint8Array([2, 2, 2]));
    expect(p1.type).toBe('image/png');
    expect(new Uint8Array(await p1.arrayBuffer())).toEqual(new Uint8Array([10, 10]));

    source.dispose();
    await expect(source.getPageBlob(0)).rejects.toMatchObject({ code: 'ARCHIVE_CORRUPT' });
  });

  it('rejects ZIP archives with no images', async () => {
    const zip = new JSZip();
    zip.file('readme.txt', 'hello');
    const buffer = await zip.generateAsync({ type: 'uint8array' });
    const blob = new Blob([buffer as BlobPart]);
    await expect(openArchive(blob)).rejects.toMatchObject({ code: 'ARCHIVE_NO_IMAGES' });
  });

  it('computes a stable SHA-256 hex digest', async () => {
    const digest = await computeDigest(new Blob(['comicflip']));
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(await computeDigest(new Blob(['comicflip']))).toBe(digest);
  });
});

describe('ComicFlipDB and web blobStorage', () => {
  it('supports CRUD, indexes, and cascade delete without orphans', async () => {
    const book: BookRecord = {
      id: 'b-1',
      title: 'Issue 1',
      series: 'Dune',
      seriesKey: 'dune',
      issue: '1',
      format: 'zip',
      pageCount: 10,
      currentPage: 2,
      furthestPage: 4,
      status: 'reading',
      favorite: true,
      bookmarks: [1],
      direction: 'ltr',
      metadata: { title: 'Issue 1', series: 'Dune', issue: '1' },
      coverKey: 'cover-b-1',
      addedAt: 100,
      lastReadAt: 200,
    };

    await comicFlipDb.putBook(book);
    await comicFlipDb.addHistory({ bookId: 'b-1', page: 2, timestamp: 200, durationSec: 30 });
    await comicFlipDb.putGlossary({ seriesKey: 'dune', entries: [], updatedAt: 200 });
    await comicFlipDb.putCover({ key: 'cover-b-1', bookId: 'b-1', blob: new Blob(['c']), updatedAt: 200 });
    await comicFlipDb.putCvCache({
      key: 'b-1:0',
      bookId: 'b-1',
      page: 0,
      analysis: { detectorVersion: 1, panelVersion: 1, bubbles: [], panels: [] },
      updatedAt: 200,
    });
    await comicFlipDb.putAiCache({
      key: 'b-1:0:ru',
      bookId: 'b-1',
      page: 0,
      result: {
        items: [],
        review: [],
        mangaAnchored: false,
        uncertain: false,
        pipeline: '1-step-vision',
        providerId: 'openai',
        modelId: 'gpt-4o',
      },
      created: 200,
    });

    expect((await comicFlipDb.getBooksBySeries('dune')).length).toBe(1);
    expect((await comicFlipDb.getBooksByStatus('reading')).length).toBe(1);
    expect((await comicFlipDb.getHistoryForBook('b-1')).length).toBe(1);
    expect(await comicFlipDb.getGlossary('dune')).toBeDefined();

    await comicFlipDb.deleteBookCascade('b-1');

    expect(await comicFlipDb.getBook('b-1')).toBeUndefined();
    expect(await comicFlipDb.getHistoryForBook('b-1')).toEqual([]);
    expect(await comicFlipDb.getCvCache('b-1:0')).toBeUndefined();
    expect(await comicFlipDb.getAiCache('b-1:0:ru')).toBeUndefined();
    expect(await comicFlipDb.getCover('cover-b-1')).toBeUndefined();
    expect(await comicFlipDb.getGlossary('dune')).toBeDefined();

    closeComicFlipDB();
  });

  it('stores, reads, and deletes page blobs and files via IndexedDB fallback', async () => {
    await blobStorage.savePageBlob('b-2', 0, new Blob(['page0'], { type: 'image/jpeg' }));
    const read = await blobStorage.getPageBlob('b-2', 0);
    expect(read).not.toBeNull();
    expect(await read?.text()).toBe('page0');

    await blobStorage.deleteBookPages('b-2');
    expect(await blobStorage.getPageBlob('b-2', 0)).toBeNull();

    await blobStorage.saveFile('models/test.bin', new Blob(['weights']));
    expect(await (await blobStorage.getFile('models/test.bin'))?.text()).toBe('weights');
    await blobStorage.deleteFile('models/test.bin');
    expect(await blobStorage.getFile('models/test.bin')).toBeNull();
  });
});
