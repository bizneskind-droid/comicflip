import type { HttpTransport } from '../../core/types';
import { createMangaDexSource } from './mangadex';
import type { OnlineMangaSource } from './types';

export function getOnlineSources(http: HttpTransport): OnlineMangaSource[] {
  return [createMangaDexSource(http)];
}

export function getOnlineSource(id: string, http: HttpTransport): OnlineMangaSource | undefined {
  return getOnlineSources(http).find((source) => source.id === id);
}
