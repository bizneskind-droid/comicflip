// Modular online manga source contracts.
// Pure TypeScript — zero DOM or React imports.

export type OnlineMangaLanguage = 'all' | 'ru' | 'en' | 'ja';

export interface OnlineMangaSummary {
  id: string;
  sourceId: string;
  title: string;
  altTitle?: string;
  coverUrl?: string;
  status?: string;
  year?: number;
  tags: string[];
  description?: string;
  author?: string;
}

export interface OnlineChapter {
  id: string;
  mangaId: string;
  sourceId: string;
  chapter: string;
  volume?: string;
  title?: string;
  language: string;
  pages: number;
  scanlationGroup?: string;
  publishedAt?: string;
}

export interface OnlineChapterPages {
  baseUrl: string;
  urls: string[];
  dataSaverUrls?: string[];
}

export interface OnlineSearchOptions {
  lang?: string;
  offset?: number;
  limit?: number;
  signal?: AbortSignal;
}

export interface OnlineSearchResult {
  items: OnlineMangaSummary[];
  total: number;
  offset: number;
  limit: number;
}

export interface OnlineChaptersOptions {
  lang?: string;
  offset?: number;
  limit?: number;
  signal?: AbortSignal;
}

export interface OnlineChaptersResult {
  items: OnlineChapter[];
  total: number;
  offset: number;
  limit: number;
}

export interface OnlineMangaSource {
  readonly id: string;
  readonly name: string;
  search(query: string, options?: OnlineSearchOptions): Promise<OnlineSearchResult>;
  getManga(id: string, signal?: AbortSignal): Promise<OnlineMangaSummary>;
  getChapters(mangaId: string, options?: OnlineChaptersOptions): Promise<OnlineChaptersResult>;
  getChapterPages(chapterId: string, signal?: AbortSignal): Promise<OnlineChapterPages>;
}
