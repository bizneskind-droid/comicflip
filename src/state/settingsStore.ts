import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type {
  BookRecord,
  LocaleId,
  ReaderMode,
  ReadingDirection,
  SeriesGlossary,
  ThemeId,
  UpscaleQuality,
} from '../core/types';
import { UpscaleDiskCache, CACHE_LIMITS_MIB } from '../engines/upscale/upscale-cache';
import { comicFlipDb, openComicFlipDB } from '../platform/db';

export type UpscaleDiskLimitMb = (typeof CACHE_LIMITS_MIB)[number];

export interface SettingsState {
  theme: ThemeId;
  locale: LocaleId;
  defaultReaderMode: ReaderMode;
  defaultDirection: ReadingDirection;
  upscaleQuality: UpscaleQuality;
  upscaleDiskLimitMb: UpscaleDiskLimitMb;
  corsProxyUrl: string;
  corsProxyToken: string;
  useCorsProxy: boolean;
}

export interface SettingsActions {
  setTheme: (theme: ThemeId) => void;
  setLocale: (locale: LocaleId) => void;
  setDefaultReaderMode: (mode: ReaderMode) => void;
  setDefaultDirection: (direction: ReadingDirection) => void;
  setUpscaleQuality: (quality: UpscaleQuality) => void;
  setUpscaleDiskLimitMb: (limitMb: UpscaleDiskLimitMb) => void;
  setCorsProxyUrl: (url: string) => void;
  setCorsProxyToken: (token: string) => void;
  setUseCorsProxy: (enabled: boolean) => void;
  resetSettings: () => void;
}

export type SettingsStore = SettingsState & SettingsActions;

export const SETTINGS_STORAGE_KEY = 'cf2-settings';

const DEFAULT_SETTINGS: SettingsState = {
  theme: 'obsidian-archive',
  locale: 'ru',
  defaultReaderMode: 'single',
  defaultDirection: 'ltr',
  upscaleQuality: 'off',
  upscaleDiskLimitMb: 1024,
  corsProxyUrl: '',
  corsProxyToken: '',
  useCorsProxy: false,
};

function syncThemeToDom(theme: ThemeId): void {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = theme;
  }
}

function syncLocaleToDom(locale: LocaleId): void {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = locale;
  }
}

function syncUpscaleLimit(limitMb: UpscaleDiskLimitMb): void {
  try {
    new UpscaleDiskCache({ limitMib: limitMb }).setLimitMib(limitMb);
  } catch {
    // Ignore storage errors outside browser environments.
  }
}

export const useSettingsStore = create<SettingsStore>()(
  persist(
    (set) => ({
      ...DEFAULT_SETTINGS,

      setTheme: (theme) => {
        syncThemeToDom(theme);
        set({ theme });
      },

      setLocale: (locale) => {
        syncLocaleToDom(locale);
        set({ locale });
      },

      setDefaultReaderMode: (defaultReaderMode) => set({ defaultReaderMode }),
      setDefaultDirection: (defaultDirection) => set({ defaultDirection }),
      setUpscaleQuality: (upscaleQuality) => set({ upscaleQuality }),

      setUpscaleDiskLimitMb: (upscaleDiskLimitMb) => {
        syncUpscaleLimit(upscaleDiskLimitMb);
        set({ upscaleDiskLimitMb });
      },

      setCorsProxyUrl: (corsProxyUrl) => set({ corsProxyUrl: corsProxyUrl.trim() }),
      setCorsProxyToken: (corsProxyToken) => set({ corsProxyToken: corsProxyToken.trim() }),
      setUseCorsProxy: (useCorsProxy) => set({ useCorsProxy }),

      resetSettings: () => {
        syncThemeToDom(DEFAULT_SETTINGS.theme);
        syncLocaleToDom(DEFAULT_SETTINGS.locale);
        syncUpscaleLimit(DEFAULT_SETTINGS.upscaleDiskLimitMb);
        set({ ...DEFAULT_SETTINGS });
      },
    }),
    {
      name: SETTINGS_STORAGE_KEY,
      storage: createJSONStorage(() => localStorage),
      onRehydrateStorage: () => (state) => {
        if (!state) return;
        syncThemeToDom(state.theme);
        syncLocaleToDom(state.locale);
      },
    },
  ),
);

// Apply initial theme/lang immediately on module load.
const initial = useSettingsStore.getState();
syncThemeToDom(initial.theme);
syncLocaleToDom(initial.locale);

export interface ComicFlipBackup {
  version: 2;
  exportedAt: string;
  books: BookRecord[];
  glossaries: SeriesGlossary[];
  settings?: Partial<Omit<SettingsState, 'corsProxyToken'>>;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readAllGlossaries(): Promise<SeriesGlossary[]> {
  return openComicFlipDB().then(
    (db) =>
      new Promise<SeriesGlossary[]>((resolve, reject) => {
        const tx = db.transaction('glossaries', 'readonly');
        const req = tx.objectStore('glossaries').getAll();
        req.onsuccess = () => resolve((req.result ?? []) as SeriesGlossary[]);
        req.onerror = () => reject(req.error ?? new Error('Failed to read glossaries'));
      }),
  );
}

function isValidBook(value: unknown): value is BookRecord {
  return (
    isObject(value) &&
    typeof value.id === 'string' &&
    typeof value.title === 'string' &&
    typeof value.seriesKey === 'string' &&
    typeof value.pageCount === 'number'
  );
}

function isValidGlossary(value: unknown): value is SeriesGlossary {
  return (
    isObject(value) &&
    typeof value.seriesKey === 'string' &&
    Array.isArray(value.entries)
  );
}

export async function exportBackupJson(): Promise<string> {
  const [books, glossaries] = await Promise.all([
    comicFlipDb.getAllBooks(),
    readAllGlossaries(),
  ]);
  const s = useSettingsStore.getState();
  const payload: ComicFlipBackup = {
    version: 2,
    exportedAt: new Date().toISOString(),
    books,
    glossaries,
    settings: {
      theme: s.theme,
      locale: s.locale,
      defaultReaderMode: s.defaultReaderMode,
      defaultDirection: s.defaultDirection,
      upscaleQuality: s.upscaleQuality,
      upscaleDiskLimitMb: s.upscaleDiskLimitMb,
      corsProxyUrl: s.corsProxyUrl,
      useCorsProxy: s.useCorsProxy,
    },
  };
  return JSON.stringify(payload, null, 2);
}

export async function importBackupJson(
  json: string,
): Promise<{ books: number; glossaries: number }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('Invalid JSON backup file');
  }
  if (!isObject(parsed) || !Array.isArray(parsed.books)) {
    throw new Error('Backup JSON must contain a books array');
  }

  let bookCount = 0;
  for (const raw of parsed.books) {
    if (!isValidBook(raw)) continue;
    await comicFlipDb.putBook(raw);
    bookCount++;
  }

  let glossaryCount = 0;
  if (Array.isArray(parsed.glossaries)) {
    for (const raw of parsed.glossaries) {
      if (!isValidGlossary(raw)) continue;
      await comicFlipDb.putGlossary(raw);
      glossaryCount++;
    }
  }

  if (isObject(parsed.settings)) {
    const store = useSettingsStore.getState();
    const s = parsed.settings;
    if (s.theme === 'obsidian-archive' || s.theme === 'archival-paper') {
      store.setTheme(s.theme);
    }
    if (s.locale === 'ru' || s.locale === 'en') {
      store.setLocale(s.locale);
    }
    if (
      s.defaultReaderMode === 'single' ||
      s.defaultReaderMode === 'spread' ||
      s.defaultReaderMode === 'webtoon' ||
      s.defaultReaderMode === 'curl'
    ) {
      store.setDefaultReaderMode(s.defaultReaderMode);
    }
    if (s.defaultDirection === 'ltr' || s.defaultDirection === 'rtl') {
      store.setDefaultDirection(s.defaultDirection);
    }
    if (
      s.upscaleQuality === 'off' ||
      s.upscaleQuality === 'quick' ||
      s.upscaleQuality === 'hd' ||
      s.upscaleQuality === 'neural'
    ) {
      store.setUpscaleQuality(s.upscaleQuality);
    }
    if (
      typeof s.upscaleDiskLimitMb === 'number' &&
      (CACHE_LIMITS_MIB as readonly number[]).includes(s.upscaleDiskLimitMb)
    ) {
      store.setUpscaleDiskLimitMb(s.upscaleDiskLimitMb as UpscaleDiskLimitMb);
    }
    if (typeof s.corsProxyUrl === 'string') {
      store.setCorsProxyUrl(s.corsProxyUrl);
    }
    if (typeof s.useCorsProxy === 'boolean') {
      store.setUseCorsProxy(s.useCorsProxy);
    }
  }

  return { books: bookCount, glossaries: glossaryCount };
}
