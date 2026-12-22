import { ComicFlipError } from '../../core/errors';
import type { HttpTransport } from '../../core/types';
import type {
  OnlineChapter,
  OnlineChapterPages,
  OnlineChaptersOptions,
  OnlineChaptersResult,
  OnlineMangaSource,
  OnlineMangaSummary,
  OnlineSearchOptions,
  OnlineSearchResult,
} from './types';

export const MANGADEX_API_BASE = 'https://api.mangadex.org';
export const MANGADEX_COVERS_BASE = 'https://uploads.mangadex.org/covers';
export const MANGADEX_SOURCE_ID = 'mangadex';

interface MangaDexRelationship {
  id: string;
  type: string;
  attributes?: Record<string, unknown>;
}

interface MangaDexTag {
  id: string;
  type: string;
  attributes?: {
    name?: Record<string, string>;
  };
}

interface MangaDexMangaAttributes {
  title?: Record<string, string>;
  altTitles?: Array<Record<string, string>>;
  description?: Record<string, string>;
  status?: string;
  year?: number | null;
  tags?: MangaDexTag[];
}

interface MangaDexMangaEntity {
  id: string;
  type: string;
  attributes?: MangaDexMangaAttributes;
  relationships?: MangaDexRelationship[];
}

interface MangaDexChapterAttributes {
  volume?: string | null;
  chapter?: string | null;
  title?: string | null;
  translatedLanguage?: string;
  externalUrl?: string | null;
  pages?: number;
  publishAt?: string;
}

interface MangaDexChapterEntity {
  id: string;
  type: string;
  attributes?: MangaDexChapterAttributes;
  relationships?: MangaDexRelationship[];
}

interface MangaDexListResponse<T> {
  result?: string;
  data?: T[];
  limit?: number;
  offset?: number;
  total?: number;
}

interface MangaDexSingleResponse<T> {
  result?: string;
  data?: T;
}

interface MangaDexAtHomeResponse {
  result?: string;
  baseUrl?: string;
  chapter?: {
    hash?: string;
    data?: string[];
    dataSaver?: string[];
  };
}

function pickLocalized(
  map: Record<string, string> | undefined,
  preferred: readonly string[],
): string | undefined {
  if (!map) return undefined;
  for (const key of preferred) {
    const val = map[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  for (const val of Object.values(map)) {
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return undefined;
}

function findAltTitleForLang(
  altTitles: Array<Record<string, string>> | undefined,
  lang: string,
): string | undefined {
  if (!Array.isArray(altTitles) || altTitles.length === 0) return undefined;
  for (const entry of altTitles) {
    const val = entry[lang]?.trim();
    if (val) return val;
  }
  return undefined;
}

function extractAltTitle(
  altTitles: Array<Record<string, string>> | undefined,
  primaryTitle: string,
  preferred: readonly string[],
): string | undefined {
  if (!Array.isArray(altTitles) || altTitles.length === 0) return undefined;
  for (const lang of preferred) {
    for (const entry of altTitles) {
      const val = entry[lang]?.trim();
      if (val && val !== primaryTitle) return val;
    }
  }
  for (const entry of altTitles) {
    for (const val of Object.values(entry)) {
      const trimmed = val?.trim();
      if (trimmed && trimmed !== primaryTitle) return trimmed;
    }
  }
  return undefined;
}

export function stripMarkup(input: string): string {
  return input
    // BBCode links with label -> keep label
    .replace(/\[url=[^\]]+\]([\s\S]*?)\[\/url\]/gi, '$1')
    // Bare BBCode url tags -> remove tags
    .replace(/\[\/?url\]/gi, '')
    // Remaining common BBCode tags
    .replace(/\[\/?(?:b|i|u|s|spoiler|quote|code|center|left|right|hr|list|\*|color=[^\]]*|size=[^\]]*|img)\]/gi, '')
    // Markdown links [label](url) -> label
    .replace(/\[([^\]]+)\]\((?:https?:\/\/|mailto:|\/)[^)]+\)/gi, '$1')
    // Inline formatting: **bold**, __bold__, *italic*, _italic_, ~~strike~~, `code`
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/(^|\s)_([^_\n]+)_(?=\s|$|[.,!?;:])/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    // Remove horizontal rules and blockquote/heading prefixes per line
    .split('\n')
    .map((line) => {
      const trimmed = line.trim();
      if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) return '';
      return line.replace(/^\s*(?:>\s*|#{1,6}\s+)/, '').trimEnd();
    })
    .join('\n')
    // Collapse 3+ consecutive newlines
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractCoverUrl(
  mangaId: string,
  relationships: MangaDexRelationship[] | undefined,
): string | undefined {
  if (!Array.isArray(relationships)) return undefined;
  const cover = relationships.find((rel) => rel.type === 'cover_art');
  const fileName = cover?.attributes?.fileName;
  if (typeof fileName !== 'string' || !fileName.trim()) return undefined;
  return `${MANGADEX_COVERS_BASE}/${mangaId}/${fileName}.256.jpg`;
}

function extractAuthor(relationships: MangaDexRelationship[] | undefined): string | undefined {
  if (!Array.isArray(relationships)) return undefined;
  const author = relationships.find((rel) => rel.type === 'author');
  const name = author?.attributes?.name;
  return typeof name === 'string' && name.trim().length > 0 ? name.trim() : undefined;
}

function extractScanlationGroup(
  relationships: MangaDexRelationship[] | undefined,
): string | undefined {
  if (!Array.isArray(relationships)) return undefined;
  const group = relationships.find((rel) => rel.type === 'scanlation_group');
  const name = group?.attributes?.name;
  return typeof name === 'string' && name.trim().length > 0 ? name.trim() : undefined;
}

function mapMangaEntity(
  entity: MangaDexMangaEntity,
  preferredLang = 'all',
): OnlineMangaSummary {
  const attrs = entity.attributes ?? {};
  const titleLangs =
    preferredLang !== 'all' ? [preferredLang, 'en', 'ru', 'ja-ro', 'ja'] : ['en', 'ru', 'ja-ro', 'ja'];
  const descLangs =
    preferredLang !== 'all' ? [preferredLang, 'ru', 'en'] : ['ru', 'en'];
  const altLangs =
    preferredLang !== 'all' ? [preferredLang, 'ru', 'en', 'ja-ro'] : ['ru', 'ja-ro', 'en'];
  const tagLangs = preferredLang === 'ru' ? ['ru', 'en'] : ['en', 'ru'];

  const directRuTitle =
    preferredLang === 'ru' ? attrs.title?.ru?.trim() : undefined;
  const altRuTitle =
    preferredLang === 'ru' && !directRuTitle
      ? findAltTitleForLang(attrs.altTitles, 'ru')
      : undefined;

  const title = directRuTitle || altRuTitle || pickLocalized(attrs.title, titleLangs) || entity.id;
  const rawDescription = pickLocalized(attrs.description, descLangs);
  const description = rawDescription ? stripMarkup(rawDescription) || undefined : undefined;

  const tags = Array.isArray(attrs.tags)
    ? attrs.tags
        .map((t) => pickLocalized(t.attributes?.name, tagLangs))
        .filter((name): name is string => Boolean(name))
    : [];

  return {
    id: entity.id,
    sourceId: MANGADEX_SOURCE_ID,
    title,
    altTitle: extractAltTitle(attrs.altTitles, title, altLangs),
    coverUrl: extractCoverUrl(entity.id, entity.relationships),
    status: attrs.status,
    year: typeof attrs.year === 'number' ? attrs.year : undefined,
    tags,
    description,
    author: extractAuthor(entity.relationships),
  };
}

function mapChapterEntity(mangaId: string, entity: MangaDexChapterEntity): OnlineChapter {
  const attrs = entity.attributes ?? {};
  return {
    id: entity.id,
    mangaId,
    sourceId: MANGADEX_SOURCE_ID,
    chapter: attrs.chapter?.trim() || '0',
    volume: attrs.volume?.trim() || undefined,
    title: attrs.title?.trim() || undefined,
    language: attrs.translatedLanguage || 'en',
    pages: typeof attrs.pages === 'number' ? attrs.pages : 0,
    scanlationGroup: extractScanlationGroup(entity.relationships),
    publishedAt: attrs.publishAt,
  };
}

async function fetchJson<T>(
  http: HttpTransport,
  url: string,
  signal?: AbortSignal,
): Promise<T> {
  const res = await http.request({
    url,
    method: 'GET',
    headers: { Accept: 'application/json' },
    useProxy: true,
    signal,
  });

  if (res.status < 200 || res.status >= 300) {
    throw new ComicFlipError(
      'HTTP_STATUS_ERROR',
      `MangaDex request failed with status ${res.status}`,
      { status: res.status, url },
    );
  }

  try {
    return JSON.parse(res.body) as T;
  } catch {
    throw new ComicFlipError('AI_INVALID_RESPONSE', 'MangaDex returned invalid JSON', { url });
  }
}

export function createMangaDexSource(http: HttpTransport): OnlineMangaSource {
  return {
    id: MANGADEX_SOURCE_ID,
    name: 'MangaDex',

    async search(query: string, options: OnlineSearchOptions = {}): Promise<OnlineSearchResult> {
      const lang = options.lang ?? 'all';
      const offset = Math.max(0, options.offset ?? 0);
      const limit = Math.max(1, Math.min(100, options.limit ?? 24));
      const trimmed = query.trim();

      const params = new URLSearchParams();
      params.set('limit', String(limit));
      params.set('offset', String(offset));
      params.append('includes[]', 'cover_art');
      params.append('contentRating[]', 'safe');
      params.append('contentRating[]', 'suggestive');

      if (trimmed.length > 0) {
        params.set('title', trimmed);
      } else {
        params.set('order[followedCount]', 'desc');
      }

      if (lang && lang !== 'all') {
        params.append('availableTranslatedLanguage[]', lang);
      }

      const url = `${MANGADEX_API_BASE}/manga?${params.toString()}`;
      const json = await fetchJson<MangaDexListResponse<MangaDexMangaEntity>>(
        http,
        url,
        options.signal,
      );

      const items = (json.data ?? []).map((item) => mapMangaEntity(item, lang));
      return {
        items,
        total: typeof json.total === 'number' ? json.total : items.length,
        offset: typeof json.offset === 'number' ? json.offset : offset,
        limit: typeof json.limit === 'number' ? json.limit : limit,
      };
    },

    async getManga(id: string, signal?: AbortSignal): Promise<OnlineMangaSummary> {
      const params = new URLSearchParams();
      params.append('includes[]', 'cover_art');
      params.append('includes[]', 'author');

      const url = `${MANGADEX_API_BASE}/manga/${encodeURIComponent(id)}?${params.toString()}`;
      const json = await fetchJson<MangaDexSingleResponse<MangaDexMangaEntity>>(http, url, signal);

      if (!json.data) {
        throw new ComicFlipError('STORAGE_NOT_FOUND', `Manga not found: ${id}`);
      }

      return mapMangaEntity(json.data);
    },

    async getChapters(
      mangaId: string,
      options: OnlineChaptersOptions = {},
    ): Promise<OnlineChaptersResult> {
      const lang = options.lang ?? 'all';
      const offset = Math.max(0, options.offset ?? 0);
      const limit = Math.max(1, Math.min(500, options.limit ?? 100));

      const params = new URLSearchParams();
      params.set('limit', String(limit));
      params.set('offset', String(offset));
      params.set('order[chapter]', 'asc');
      params.append('includes[]', 'scanlation_group');
      params.append('contentRating[]', 'safe');
      params.append('contentRating[]', 'suggestive');

      if (lang && lang !== 'all') {
        params.append('translatedLanguage[]', lang);
      }

      const url = `${MANGADEX_API_BASE}/manga/${encodeURIComponent(mangaId)}/feed?${params.toString()}`;
      const json = await fetchJson<MangaDexListResponse<MangaDexChapterEntity>>(
        http,
        url,
        options.signal,
      );

      const raw = json.data ?? [];
      const items = raw
        .filter((entity) => {
          const pages = entity.attributes?.pages ?? 0;
          const externalUrl = entity.attributes?.externalUrl;
          return !(pages === 0 && Boolean(externalUrl));
        })
        .map((entity) => mapChapterEntity(mangaId, entity));

      return {
        items,
        total: typeof json.total === 'number' ? json.total : items.length,
        offset: typeof json.offset === 'number' ? json.offset : offset,
        limit: typeof json.limit === 'number' ? json.limit : limit,
      };
    },

    async getChapterPages(chapterId: string, signal?: AbortSignal): Promise<OnlineChapterPages> {
      const url = `${MANGADEX_API_BASE}/at-home/server/${encodeURIComponent(chapterId)}`;
      const json = await fetchJson<MangaDexAtHomeResponse>(http, url, signal);

      const baseUrl = json.baseUrl?.replace(/\/+$/, '');
      const hash = json.chapter?.hash;
      const data = json.chapter?.data;
      const dataSaver = json.chapter?.dataSaver;

      if (!baseUrl || !hash || !Array.isArray(data)) {
        throw new ComicFlipError(
          'AI_INVALID_RESPONSE',
          `Invalid MangaDex at-home response for chapter ${chapterId}`,
        );
      }

      return {
        baseUrl,
        urls: data.map((file) => `${baseUrl}/data/${hash}/${file}`),
        dataSaverUrls: Array.isArray(dataSaver)
          ? dataSaver.map((file) => `${baseUrl}/data-saver/${hash}/${file}`)
          : undefined,
      };
    },
  };
}
