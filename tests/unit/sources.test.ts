import { describe, expect, it, vi } from 'vitest';
import type { HttpRequestOptions, HttpResponse, HttpTransport } from '../../src/core/types';
import {
  MANGADEX_COVERS_BASE,
  createMangaDexSource,
  getOnlineSource,
  getOnlineSources,
} from '../../src/engines/sources';

function createMockHttp(responder: (req: HttpRequestOptions) => HttpResponse) {
  const calls: HttpRequestOptions[] = [];
  const http: HttpTransport = {
    request: vi.fn(async (options: HttpRequestOptions) => {
      calls.push(options);
      return responder(options);
    }),
  };
  return { http, calls };
}

function jsonResponse(data: unknown, status = 200): HttpResponse {
  return {
    status,
    body: JSON.stringify(data),
    headers: { 'content-type': 'application/json' },
  };
}

describe('MangaDex source', () => {
  it('registers mangadex in the online source registry', () => {
    const { http } = createMockHttp(() => jsonResponse({}));
    const sources = getOnlineSources(http);
    expect(sources.map((s) => s.id)).toEqual(['mangadex']);
    expect(getOnlineSource('mangadex', http)?.name).toBe('MangaDex');
    expect(getOnlineSource('unknown', http)).toBeUndefined();
  });

  it('searches popular manga when query is empty and builds cover URLs', async () => {
    const { http, calls } = createMockHttp(() =>
      jsonResponse({
        result: 'ok',
        total: 1,
        offset: 0,
        limit: 24,
        data: [
          {
            id: 'manga-1',
            type: 'manga',
            attributes: {
              title: { en: 'Chainsaw Man' },
              altTitles: [{ ru: 'Человек-бензопила' }],
              description: { en: 'Devil hunter story' },
              status: 'ongoing',
              year: 2018,
              tags: [{ id: 't1', type: 'tag', attributes: { name: { en: 'Action' } } }],
            },
            relationships: [
              { id: 'c1', type: 'cover_art', attributes: { fileName: 'cover-abc.jpg' } },
            ],
          },
        ],
      }),
    );

    const source = createMangaDexSource(http);
    const res = await source.search('', { lang: 'all', offset: 0, limit: 24 });

    expect(calls).toHaveLength(1);
    const reqUrl = new URL(calls[0]!.url);
    expect(reqUrl.pathname).toBe('/manga');
    expect(reqUrl.searchParams.get('order[followedCount]')).toBe('desc');
    expect(reqUrl.searchParams.get('title')).toBeNull();
    expect(reqUrl.searchParams.getAll('includes[]')).toContain('cover_art');
    expect(reqUrl.searchParams.getAll('contentRating[]')).toEqual(['safe', 'suggestive']);
    expect(reqUrl.searchParams.getAll('availableTranslatedLanguage[]')).toEqual([]);
    expect(calls[0]!.useProxy).toBe(true);

    expect(res.total).toBe(1);
    expect(res.items[0]).toEqual({
      id: 'manga-1',
      sourceId: 'mangadex',
      title: 'Chainsaw Man',
      altTitle: 'Человек-бензопила',
      coverUrl: `${MANGADEX_COVERS_BASE}/manga-1/cover-abc.jpg.256.jpg`,
      status: 'ongoing',
      year: 2018,
      tags: ['Action'],
      description: 'Devil hunter story',
      author: undefined,
    });
  });

  it('passes title query and language filter when searching', async () => {
    const { http, calls } = createMockHttp(() =>
      jsonResponse({ result: 'ok', total: 0, offset: 24, limit: 12, data: [] }),
    );

    const source = createMangaDexSource(http);
    await source.search('  Berserk  ', { lang: 'ru', offset: 24, limit: 12 });

    const reqUrl = new URL(calls[0]!.url);
    expect(reqUrl.searchParams.get('title')).toBe('Berserk');
    expect(reqUrl.searchParams.get('order[followedCount]')).toBeNull();
    expect(reqUrl.searchParams.getAll('availableTranslatedLanguage[]')).toEqual(['ru']);
    expect(reqUrl.searchParams.get('offset')).toBe('24');
    expect(reqUrl.searchParams.get('limit')).toBe('12');
  });

  it('fetches manga details with cover_art and author', async () => {
    const { http, calls } = createMockHttp(() =>
      jsonResponse({
        result: 'ok',
        data: {
          id: 'manga-2',
          type: 'manga',
          attributes: {
            title: { en: 'Vagabond' },
            description: { ru: 'История о Миямото Мусаси', en: 'Story of Musashi' },
            status: 'hiatus',
            year: 1998,
            tags: [{ id: 't2', type: 'tag', attributes: { name: { en: 'Samurai' } } }],
          },
          relationships: [
            { id: 'c2', type: 'cover_art', attributes: { fileName: 'vaga.png' } },
            { id: 'a1', type: 'author', attributes: { name: 'Takehiko Inoue' } },
          ],
        },
      }),
    );

    const source = createMangaDexSource(http);
    const manga = await source.getManga('manga-2');

    const reqUrl = new URL(calls[0]!.url);
    expect(reqUrl.pathname).toBe('/manga/manga-2');
    expect(reqUrl.searchParams.getAll('includes[]')).toEqual(['cover_art', 'author']);
    expect(manga.author).toBe('Takehiko Inoue');
    expect(manga.description).toBe('История о Миямото Мусаси');
    expect(manga.coverUrl).toBe(`${MANGADEX_COVERS_BASE}/manga-2/vaga.png.256.jpg`);
  });

  it('fetches chapters in ascending order and filters out external-only chapters', async () => {
    const { http, calls } = createMockHttp(() =>
      jsonResponse({
        result: 'ok',
        total: 3,
        offset: 0,
        limit: 100,
        data: [
          {
            id: 'ch-1',
            type: 'chapter',
            attributes: {
              volume: '1',
              chapter: '1',
              title: 'Prologue',
              translatedLanguage: 'ru',
              pages: 20,
              externalUrl: null,
              publishAt: '2024-01-01T00:00:00Z',
            },
            relationships: [
              { id: 'g1', type: 'scanlation_group', attributes: { name: 'Team Alpha' } },
            ],
          },
          {
            id: 'ch-ext',
            type: 'chapter',
            attributes: {
              volume: '1',
              chapter: '2',
              title: 'External Only',
              translatedLanguage: 'en',
              pages: 0,
              externalUrl: 'https://example.com/read/2',
            },
            relationships: [],
          },
          {
            id: 'ch-3',
            type: 'chapter',
            attributes: {
              volume: null,
              chapter: '3',
              title: null,
              translatedLanguage: 'ru',
              pages: 15,
            },
            relationships: [],
          },
        ],
      }),
    );

    const source = createMangaDexSource(http);
    const res = await source.getChapters('manga-1', { lang: 'ru' });

    const reqUrl = new URL(calls[0]!.url);
    expect(reqUrl.pathname).toBe('/manga/manga-1/feed');
    expect(reqUrl.searchParams.get('order[chapter]')).toBe('asc');
    expect(reqUrl.searchParams.getAll('includes[]')).toContain('scanlation_group');
    expect(reqUrl.searchParams.getAll('translatedLanguage[]')).toEqual(['ru']);

    expect(res.items.map((c) => c.id)).toEqual(['ch-1', 'ch-3']);
    expect(res.items[0]).toEqual({
      id: 'ch-1',
      mangaId: 'manga-1',
      sourceId: 'mangadex',
      chapter: '1',
      volume: '1',
      title: 'Prologue',
      language: 'ru',
      pages: 20,
      scanlationGroup: 'Team Alpha',
      publishedAt: '2024-01-01T00:00:00Z',
    });
  });

  it('constructs full-res and data-saver page URLs from at-home server', async () => {
    const { http, calls } = createMockHttp(() =>
      jsonResponse({
        result: 'ok',
        baseUrl: 'https://uploads.example.org/',
        chapter: {
          hash: 'abc123',
          data: ['1-full.jpg', '2-full.png'],
          dataSaver: ['1-saver.jpg', '2-saver.jpg'],
        },
      }),
    );

    const source = createMangaDexSource(http);
    const pages = await source.getChapterPages('ch-42');

    expect(new URL(calls[0]!.url).pathname).toBe('/at-home/server/ch-42');
    expect(pages).toEqual({
      baseUrl: 'https://uploads.example.org',
      urls: [
        'https://uploads.example.org/data/abc123/1-full.jpg',
        'https://uploads.example.org/data/abc123/2-full.png',
      ],
      dataSaverUrls: [
        'https://uploads.example.org/data-saver/abc123/1-saver.jpg',
        'https://uploads.example.org/data-saver/abc123/2-saver.jpg',
      ],
    });
  });

  it('throws ComicFlipError on non-2xx responses', async () => {
    const { http } = createMockHttp(() => jsonResponse({ errors: [] }, 503));
    const source = createMangaDexSource(http);
    await expect(source.getManga('missing')).rejects.toMatchObject({
      code: 'HTTP_STATUS_ERROR',
    });
  });

  it('prefers Russian altTitles and tag names when lang is ru', async () => {
    const { http } = createMockHttp(() =>
      jsonResponse({
        result: 'ok',
        total: 1,
        offset: 0,
        limit: 24,
        data: [
          {
            id: 'manga-ru-1',
            type: 'manga',
            attributes: {
              title: { en: 'Dungeon Meshi', 'ja-ro': 'Dungeon Meshi' },
              altTitles: [
                { ja: 'ダンジョン飯' },
                { ru: 'Подземелье вкусностей' },
              ],
              description: { en: 'Fantasy cooking' },
              status: 'completed',
              year: 2014,
              tags: [
                {
                  id: 't1',
                  type: 'tag',
                  attributes: { name: { en: 'Fantasy', ru: 'Фэнтези' } },
                },
                {
                  id: 't2',
                  type: 'tag',
                  attributes: { name: { en: 'Cooking' } },
                },
              ],
            },
            relationships: [],
          },
        ],
      }),
    );

    const source = createMangaDexSource(http);
    const res = await source.search('', { lang: 'ru' });

    expect(res.items[0]?.title).toBe('Подземелье вкусностей');
    expect(res.items[0]?.altTitle).toBe('ダンジョン飯');
    expect(res.items[0]?.tags).toEqual(['Фэнтези', 'Cooking']);
  });

  it('strips Markdown and BBCode markup from description', async () => {
    const { http } = createMockHttp(() =>
      jsonResponse({
        result: 'ok',
        data: {
          id: 'manga-md',
          type: 'manga',
          attributes: {
            title: { en: 'Marked Up' },
            description: {
              en: [
                '> **Epic** *tale* with [Official Site](https://example.com) and `magic`.',
                '---',
                '[b]Volume 1[/b] [url=https://example.org]Read here[/url] [spoiler]secret[/spoiler]',
              ].join('\n'),
            },
          },
          relationships: [],
        },
      }),
    );

    const source = createMangaDexSource(http);
    const manga = await source.getManga('manga-md');

    expect(manga.description).toBe(
      'Epic tale with Official Site and magic.\n\nVolume 1 Read here secret',
    );
  });
});
