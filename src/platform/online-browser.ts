import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export type OnlineVisionMode = 'translate' | 'who' | 'explain';

export interface OnlineSiteSource {
  id: 'mangalib' | 'remanga' | 'comx' | 'mangadex';
  name: string;
  url: string;
  description: string;
  langBadge: string;
}

export const ONLINE_SOURCES: readonly OnlineSiteSource[] = [
  {
    id: 'mangalib',
    name: 'MangaLib',
    url: 'https://mangalib.me',
    description: 'Крупный русскоязычный каталог манги, манхвы и маньхуа.',
    langBadge: 'RU',
  },
  {
    id: 'remanga',
    name: 'ReManga',
    url: 'https://remanga.org',
    description: 'Комиксы, вебтуны и тайтлы с быстрым переводом.',
    langBadge: 'RU',
  },
  {
    id: 'comx',
    name: 'Com-X',
    url: 'https://com-x.life',
    description: 'Западные комиксы, манга и графические романы.',
    langBadge: 'RU',
  },
  {
    id: 'mangadex',
    name: 'MangaDex',
    url: 'https://mangadex.org',
    description: 'Международный архив с переводами на десятки языков.',
    langBadge: 'RU/EN',
  },
];

export interface OnlineBookmarkEvent {
  url: string;
  title: string;
}

export interface OnlineRecentEvent {
  url: string;
  title: string;
}

export interface OnlineVisionRequestEvent {
  requestId: string;
  imageDataUrl: string;
  title: string;
  mode: OnlineVisionMode;
}

export interface OnlineBrowserPlugin {
  open(options: { url: string; title?: string }): Promise<void>;
  deliverVisionResult(options: {
    requestId: string;
    text?: string;
    error?: string;
  }): Promise<void>;
  addListener(
    eventName: 'onlineBookmark',
    listenerFunc: (event: OnlineBookmarkEvent) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'onlineRecent',
    listenerFunc: (event: OnlineRecentEvent) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'onlineVisionRequest',
    listenerFunc: (event: OnlineVisionRequestEvent) => void,
  ): Promise<PluginListenerHandle>;
}

export interface OnlineBookmarkItem {
  url: string;
  title: string;
  host: string;
  addedAt: number;
}

export interface OnlineRecentItem {
  url: string;
  title: string;
  host: string;
  openedAt: number;
}

export const ONLINE_BOOKMARKS_STORAGE_KEY = 'cf2-online-bookmarks-v1';
export const ONLINE_RECENT_STORAGE_KEY = 'cf2-online-recent-v1';
const MAX_STORED_RECENT = 20;
const MAX_STORED_BOOKMARKS = 200;

export const OnlineBrowser = registerPlugin<OnlineBrowserPlugin>('OnlineBrowser');

export function isNativeOnlineBrowserAvailable(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('OnlineBrowser');
}

function extractHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

export async function openOnlineUrl(url: string, title?: string): Promise<void> {
  if (isNativeOnlineBrowserAvailable()) {
    await OnlineBrowser.open({ url, title });
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

export async function deliverOnlineVisionResult(
  requestId: string,
  text?: string,
  error?: string,
): Promise<void> {
  if (!isNativeOnlineBrowserAvailable()) return;
  await OnlineBrowser.deliverVisionResult({ requestId, text, error });
}

export interface OnlineEventHandlers {
  onBookmark?: (event: OnlineBookmarkEvent) => void;
  onRecent?: (event: OnlineRecentEvent) => void;
  onVisionRequest?: (event: OnlineVisionRequestEvent) => void;
}

export async function subscribeOnlineEvents(
  handlers: OnlineEventHandlers,
): Promise<() => void> {
  if (!isNativeOnlineBrowserAvailable()) {
    return () => undefined;
  }

  const handles: PluginListenerHandle[] = [];
  if (handlers.onBookmark) {
    handles.push(await OnlineBrowser.addListener('onlineBookmark', handlers.onBookmark));
  }
  if (handlers.onRecent) {
    handles.push(await OnlineBrowser.addListener('onlineRecent', handlers.onRecent));
  }
  if (handlers.onVisionRequest) {
    handles.push(
      await OnlineBrowser.addListener('onlineVisionRequest', handlers.onVisionRequest),
    );
  }

  return () => {
    for (const handle of handles) {
      void handle.remove();
    }
  };
}

function readStorageArray<T>(key: string): T[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function writeStorageArray<T>(key: string, items: T[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, JSON.stringify(items));
  } catch {
    // Ignore quota or storage restriction errors.
  }
}

export function loadOnlineBookmarks(): OnlineBookmarkItem[] {
  return readStorageArray<OnlineBookmarkItem>(ONLINE_BOOKMARKS_STORAGE_KEY).filter(
    (item) => typeof item?.url === 'string' && item.url.length > 0,
  );
}

export function saveOnlineBookmark(event: OnlineBookmarkEvent): OnlineBookmarkItem[] {
  const url = event.url.trim();
  if (!url) return loadOnlineBookmarks();

  const host = extractHost(url);
  const title = event.title.trim() || host || url;
  const nextItem: OnlineBookmarkItem = {
    url,
    title,
    host,
    addedAt: Date.now(),
  };

  const existing = loadOnlineBookmarks().filter((item) => item.url !== url);
  const updated = [nextItem, ...existing].slice(0, MAX_STORED_BOOKMARKS);
  writeStorageArray(ONLINE_BOOKMARKS_STORAGE_KEY, updated);
  return updated;
}

export function removeOnlineBookmark(url: string): OnlineBookmarkItem[] {
  const updated = loadOnlineBookmarks().filter((item) => item.url !== url);
  writeStorageArray(ONLINE_BOOKMARKS_STORAGE_KEY, updated);
  return updated;
}

export function loadOnlineRecent(): OnlineRecentItem[] {
  return readStorageArray<OnlineRecentItem>(ONLINE_RECENT_STORAGE_KEY).filter(
    (item) => typeof item?.url === 'string' && item.url.length > 0,
  );
}

export function saveOnlineRecent(event: OnlineRecentEvent): OnlineRecentItem[] {
  const url = event.url.trim();
  if (!url) return loadOnlineRecent();

  const host = extractHost(url);
  const title = event.title.trim() || host || url;
  const nextItem: OnlineRecentItem = {
    url,
    title,
    host,
    openedAt: Date.now(),
  };

  const existing = loadOnlineRecent().filter((item) => item.url !== url);
  const updated = [nextItem, ...existing].slice(0, MAX_STORED_RECENT);
  writeStorageArray(ONLINE_RECENT_STORAGE_KEY, updated);
  return updated;
}

export function removeOnlineRecent(url: string): OnlineRecentItem[] {
  const updated = loadOnlineRecent().filter((item) => item.url !== url);
  writeStorageArray(ONLINE_RECENT_STORAGE_KEY, updated);
  return updated;
}
