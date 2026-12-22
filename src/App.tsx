import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Bookmark,
  Clock,
  Compass,
  LayoutGrid,
  Settings,
  Sparkles,
} from 'lucide-react';
import {
  HashRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import type { PageTranslationResult } from './core/types';
import { AppShell, type NavItem } from './design';
import { createCvWorkerClient } from './engines/cv';
import { AiSettingsPage } from './features/ai-settings';
import { ExplorePage, OnlineReaderPage, OnlineTitlePage } from './features/explore';
import {
  BookmarksPage,
  HistoryPage,
  LibraryPage,
  ReadingDeskPage,
} from './features/library';
import { ReaderPage } from './features/reader';
import { SettingsPage } from './features/settings';
import { TitleDetailPage } from './features/title';
import { t } from './i18n';
import {
  initAndroidIntents,
  onFileIntent,
  pushBackHandler,
  readIntentFile,
} from './platform/android-intents';
import { comicFlipDb } from './platform/db';
import {
  deliverOnlineVisionResult,
  saveOnlineBookmark,
  saveOnlineRecent,
  subscribeOnlineEvents,
} from './platform/online-browser';
import { blobStorage } from './platform/storage';
import { useAiStore } from './state/aiStore';
import { useLibraryStore } from './state/libraryStore';
import { cvCacheKey } from './state/readerStore';
import { useSettingsStore } from './state/settingsStore';

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error ?? new Error('Failed to encode image'));
    reader.readAsDataURL(blob);
  });
}

function AppRoutes() {
  const location = useLocation();
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cvClient = useMemo(() => createCvWorkerClient(), []);

  const locale = useSettingsStore((s) => s.locale);
  const theme = useSettingsStore((s) => s.theme);
  const importFiles = useLibraryStore((s) => s.importFiles);
  const loadLibrary = useLibraryStore((s) => s.loadLibrary);
  const providers = useAiStore((s) => s.providers);
  const pipelineConfig = useAiStore((s) => s.pipeline);
  const buildRegistry = useAiStore((s) => s.buildRegistry);

  const [railCollapsed, setRailCollapsed] = useState(false);

  // Sync theme & lang attributes on mount/change.
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.lang = locale;
  }, [theme, locale]);

  // Load library & wire Android lifecycle intents.
  useEffect(() => {
    void loadLibrary();
    const stopIntents = initAndroidIntents();
    const stopFiles = onFileIntent((uri) => {
      void (async () => {
        try {
          const blob = await readIntentFile(uri);
          const rawName = decodeURIComponent(uri.split('/').pop()?.split('?')[0] ?? 'comic.cbz');
          const file = new File([blob], rawName || 'comic.cbz', { type: blob.type });
          const res = await importFiles([file]);
          const first = res.imported[0];
          if (first) {
            navigate(`/read/${encodeURIComponent(first.id)}`);
          }
        } catch {
          // Handled via libraryStore importError.
        }
      })();
    });
    return () => {
      stopFiles();
      stopIntents();
    };
  }, [importFiles, loadLibrary, navigate]);

  // Android hardware back button -> browser history back when not at root.
  useEffect(() => {
    return pushBackHandler(() => {
      if (location.pathname !== '/') {
        navigate(-1);
        return true;
      }
      return false;
    });
  }, [location.pathname, navigate]);

  // Subscribe to native Android OnlineBrowser events (bookmarks, recent, Online Vision AI).
  useEffect(() => {
    let active = true;
    let cleanup: (() => void) | undefined;

    void subscribeOnlineEvents({
      onBookmark: (ev) => {
        saveOnlineBookmark(ev);
      },
      onRecent: (ev) => {
        saveOnlineRecent(ev);
      },
      onVisionRequest: (ev) => {
        void (async () => {
          try {
            const { pipeline } = buildRegistry();
            if (ev.mode === 'translate') {
              const res = await pipeline.translatePage({
                image: ev.imageDataUrl,
                boxes: [],
                context: {
                  series: ev.title || 'Online',
                  title: ev.title || 'Online',
                  page: 0,
                  direction: 'rtl',
                  targetLang: locale,
                },
              });
              const lines = res.items
                .map((item) => item.translation.trim())
                .filter(Boolean);
              const text =
                lines.length > 0
                  ? lines.join('\n\n')
                  : locale === 'ru'
                    ? 'Текст на экране не найден.'
                    : 'No readable text found on screen.';
              await deliverOnlineVisionResult(ev.requestId, text);
            } else {
              const prompt =
                ev.mode === 'who'
                  ? locale === 'ru'
                    ? 'Кто изображён на этой странице? Ответь кратко и без лишних спойлеров.'
                    : 'Who appears on this page? Answer briefly without major spoilers.'
                  : locale === 'ru'
                    ? 'Кратко объясни, что происходит на этой странице.'
                    : 'Briefly explain what is happening on this page.';
              const res = await pipeline.ask({
                question: prompt,
                image: ev.imageDataUrl,
                context: { title: ev.title || 'Online', page: 0, targetLang: locale },
              });
              await deliverOnlineVisionResult(ev.requestId, res.answer);
            }
          } catch (err) {
            const msg =
              err instanceof Error
                ? err.message
                : locale === 'ru'
                  ? 'Ошибка ИИ-запроса. Проверь настройки провайдера.'
                  : 'AI request failed. Check provider settings.';
            await deliverOnlineVisionResult(ev.requestId, undefined, msg);
          }
        })();
      },
    }).then((unsub) => {
      if (active) cleanup = unsub;
      else unsub();
    });

    return () => {
      active = false;
      cleanup?.();
    };
  }, [buildRegistry, locale]);

  // Dispose CV worker on unmount.
  useEffect(() => {
    return () => {
      cvClient.dispose();
    };
  }, [cvClient]);

  const activeProviderLabel = useMemo(() => {
    const p = providers.find((item) => item.id === pipelineConfig.visionProviderId);
    if (!p) return undefined;
    return pipelineConfig.visionModelId
      ? `${p.name} · ${pipelineConfig.visionModelId}`
      : p.name;
  }, [providers, pipelineConfig.visionProviderId, pipelineConfig.visionModelId]);

  const handleTranslatePage = useCallback(
    async (bookId: string, page: number): Promise<PageTranslationResult | null> => {
      const book = await comicFlipDb.getBook(bookId);
      if (!book) return null;
      const pageBlob = await blobStorage.getPageBlob(bookId, page);
      if (!pageBlob) return null;

      const image = await blobToDataUrl(pageBlob);
      const [glossary, cvCache] = await Promise.all([
        comicFlipDb.getGlossary(book.seriesKey),
        comicFlipDb.getCvCache(cvCacheKey(bookId, page)),
      ]);

      const boxes = (cvCache?.analysis.bubbles ?? []).map((b, idx) => ({
        id: b.id || idx + 1,
        x: b.x,
        y: b.y,
        w: b.w,
        h: b.h,
      }));

      const { pipeline } = buildRegistry();
      return pipeline.translatePage({
        image,
        boxes,
        context: {
          series: book.series,
          title: book.title,
          issue: book.issue,
          arc: book.metadata.storyArc,
          page,
          direction: book.direction,
          targetLang: locale,
          glossary: glossary ?? undefined,
        },
      });
    },
    [buildRegistry, locale],
  );

  const handleAskAssistant = useCallback(
    async (bookId: string, page: number, question: string): Promise<string> => {
      const book = await comicFlipDb.getBook(bookId);
      if (!book) throw new Error(locale === 'ru' ? 'Книга не найдена.' : 'Book not found.');
      const pageBlob = await blobStorage.getPageBlob(bookId, page);
      const image = pageBlob ? await blobToDataUrl(pageBlob) : undefined;
      const { pipeline } = buildRegistry();
      const res = await pipeline.ask({
        question,
        image,
        context: {
          series: book.series,
          title: book.title,
          issue: book.issue,
          arc: book.metadata.storyArc,
          page,
          targetLang: locale,
        },
      });
      return res.answer;
    },
    [buildRegistry, locale],
  );

  const handleTranslateOnlineImage = useCallback(
    async (imageDataUrl: string, page: number): Promise<PageTranslationResult | null> => {
      const { pipeline } = buildRegistry();
      return pipeline.translatePage({
        image: imageDataUrl,
        boxes: [],
        context: {
          series: 'Online Chapter',
          title: 'Online Chapter',
          page,
          direction: 'rtl',
          targetLang: locale,
        },
      });
    },
    [buildRegistry, locale],
  );

  const navItems = useMemo<NavItem[]>(
    () => [
      { id: '/', label: t(locale, 'nav.desk'), icon: <BookOpen size={18} aria-hidden="true" /> },
      { id: '/library', label: t(locale, 'nav.library'), icon: <LayoutGrid size={18} aria-hidden="true" /> },
      {
        id: '/explore',
        label: locale === 'ru' ? 'Каталог' : 'Explore',
        icon: <Compass size={18} aria-hidden="true" />,
      },
      { id: '/history', label: t(locale, 'nav.history'), icon: <Clock size={18} aria-hidden="true" />, mobile: false },
      { id: '/bookmarks', label: t(locale, 'nav.bookmarks'), icon: <Bookmark size={18} aria-hidden="true" />, mobile: false },
      { id: '/ai', label: t(locale, 'nav.ai'), icon: <Sparkles size={18} aria-hidden="true" /> },
      { id: '/settings', label: t(locale, 'nav.settings'), icon: <Settings size={18} aria-hidden="true" /> },
    ],
    [locale],
  );

  const isReaderRoute =
    location.pathname.startsWith('/read/') || location.pathname.startsWith('/online-read/');
  const activeNavId = location.pathname.startsWith('/title/')
    ? '/library'
    : location.pathname.startsWith('/online/')
      ? '/explore'
      : (navItems.find((item) => item.id === location.pathname)?.id ?? '/');

  const handleGlobalImport = () => {
    fileInputRef.current?.click();
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (files.length > 0) {
      void importFiles(files);
    }
  };

  if (isReaderRoute) {
    return (
      <Routes>
        <Route
          path="/read/:bookId"
          element={
            <ReaderPage
              locale={locale}
              onTranslatePage={handleTranslatePage}
              onAskAssistant={handleAskAssistant}
              aiProviderLabel={activeProviderLabel}
              cvClient={cvClient}
            />
          }
        />
        <Route
          path="/online-read/:sourceId/:chapterId"
          element={<OnlineReaderPage onTranslateImage={handleTranslateOnlineImage} />}
        />
      </Routes>
    );
  }

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".cbz,.cbr,.zip,.rar,.pdf"
        style={{ display: 'none' }}
        onChange={handleFileInputChange}
      />
      <AppShell
        brand="ComicFlip"
        items={navItems}
        activeId={activeNavId}
        onSelect={(id) => navigate(id)}
        onImport={handleGlobalImport}
        importLabel={t(locale, 'nav.import')}
        collapsed={railCollapsed}
        onToggleCollapse={() => setRailCollapsed((c) => !c)}
      >
        <Routes>
          <Route path="/" element={<ReadingDeskPage locale={locale} />} />
          <Route path="/library" element={<LibraryPage locale={locale} />} />
          <Route path="/explore" element={<ExplorePage />} />
          <Route path="/online/:sourceId/:mangaId" element={<OnlineTitlePage />} />
          <Route path="/history" element={<HistoryPage locale={locale} />} />
          <Route path="/bookmarks" element={<BookmarksPage locale={locale} />} />
          <Route path="/title/:bookId" element={<TitleDetailPage locale={locale} />} />
          <Route path="/ai" element={<AiSettingsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AppShell>
    </>
  );
}

export function App() {
  return (
    <HashRouter>
      <AppRoutes />
    </HashRouter>
  );
}
