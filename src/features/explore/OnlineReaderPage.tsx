import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import JSZip from 'jszip';
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Languages,
  RefreshCw,
  X,
} from 'lucide-react';
import { ComicFlipError } from '../../core/errors';
import type { PageTranslationResult } from '../../core/types';
import { Button, EmptyState } from '../../design';
import { getOnlineSource, type OnlineChapter } from '../../engines/sources';
import { createHttpTransport } from '../../platform/http';
import { useLibraryStore } from '../../state/libraryStore';
import { useSettingsStore } from '../../state/settingsStore';
import './explore.css';

export interface OnlineReaderPageProps {
  onTranslateImage?: (imageDataUrl: string, page: number) => Promise<PageTranslationResult | null>;
}

interface ReaderLocationState {
  mangaId?: string;
  mangaTitle?: string;
  chapters?: OnlineChapter[];
  chapterIndex?: number;
}

type OnlineReadMode = 'webtoon' | 'single';

function createConfiguredHttp() {
  return createHttpTransport({
    getCorsProxyUrl: () => {
      const s = useSettingsStore.getState();
      return s.useCorsProxy ? s.corsProxyUrl : undefined;
    },
    getProxyToken: () => {
      const s = useSettingsStore.getState();
      return s.useCorsProxy ? s.corsProxyToken : undefined;
    },
  });
}

function guessExtension(url: string, mime: string): string {
  if (mime.includes('png')) return 'png';
  if (mime.includes('webp')) return 'webp';
  if (mime.includes('gif')) return 'gif';
  const cleanUrl = url.split('?')[0]?.toLowerCase() ?? '';
  if (cleanUrl.endsWith('.png')) return 'png';
  if (cleanUrl.endsWith('.webp')) return 'webp';
  if (cleanUrl.endsWith('.gif')) return 'gif';
  return 'jpg';
}

function sanitizeFilename(name: string): string {
  const cleaned = Array.from(name)
    .map((ch) => (ch.charCodeAt(0) < 32 ? ' ' : ch))
    .join('');
  return cleaned.replace(/[<>:"/\\|?*]+/g, ' ').replace(/\s+/g, ' ').trim();
}

async function fetchImageBlob(url: string): Promise<Blob> {
  const settings = useSettingsStore.getState();
  const proxyUrl = settings.useCorsProxy ? settings.corsProxyUrl.trim() : '';
  const headers: Record<string, string> = {};
  let targetUrl = url;

  if (proxyUrl) {
    targetUrl = proxyUrl;
    headers['X-Target-URL'] = url;
    if (settings.corsProxyToken.trim()) {
      headers['X-Proxy-Token'] = settings.corsProxyToken.trim();
    }
  }

  const res = await fetch(targetUrl, { headers });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.blob();
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read image'));
    reader.readAsDataURL(blob);
  });
}

function formatPageNumber(index: number, total: number): string {
  const width = Math.max(2, String(Math.max(1, total)).length);
  return `${String(index + 1).padStart(width, '0')} / ${String(total).padStart(width, '0')}`;
}

export function OnlineReaderPage({ onTranslateImage }: OnlineReaderPageProps) {
  const { sourceId = 'mangadex', chapterId = '' } = useParams<{
    sourceId: string;
    chapterId: string;
  }>();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();

  const navState = (location.state ?? {}) as ReaderLocationState;
  const mangaId = navState.mangaId ?? searchParams.get('mangaId') ?? '';
  const mangaTitle = navState.mangaTitle ?? searchParams.get('title') ?? '';
  const chapters = navState.chapters ?? [];
  const chapterIndex =
    typeof navState.chapterIndex === 'number'
      ? navState.chapterIndex
      : chapters.findIndex((c) => c.id === chapterId);
  const currentChapter = chapterIndex >= 0 ? chapters[chapterIndex] : undefined;
  const prevChapter = chapterIndex > 0 ? chapters[chapterIndex - 1] : undefined;
  const nextChapter =
    chapterIndex >= 0 && chapterIndex < chapters.length - 1 ? chapters[chapterIndex + 1] : undefined;

  const source = useMemo(() => getOnlineSource(sourceId, createConfiguredHttp()), [sourceId]);

  const [urls, setUrls] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<OnlineReadMode>('webtoon');
  const [page, setPage] = useState(0);
  const [hudVisible, setHudVisible] = useState(true);

  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'done' | 'error'>('idle');
  const [saveLabel, setSaveLabel] = useState('');

  const [translating, setTranslating] = useState(false);
  const [translations, setTranslations] = useState<Record<number, PageTranslationResult>>({});
  const [showTranslation, setShowTranslation] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const pageRefs = useRef<Array<HTMLImageElement | null>>([]);

  const loadPages = useCallback(async () => {
    if (!source || !chapterId) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError(null);
    setPage(0);
    setTranslations({});
    setShowTranslation(false);
    setSaveState('idle');
    setSaveLabel('');

    try {
      const res = await source.getChapterPages(chapterId, controller.signal);
      if (controller.signal.aborted) return;
      setUrls(res.urls);
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err instanceof ComicFlipError && err.code === 'AI_ABORTED') return;
      const msg =
        err instanceof ComicFlipError &&
        (err.code === 'HTTP_CORS_BLOCKED' || err.code === 'HTTP_NETWORK_ERROR')
          ? 'Не удалось загрузить страницы главы. Проверьте сеть или включите CORS-прокси в настройках.'
          : err instanceof Error
            ? err.message
            : 'Ошибка загрузки главы';
      setError(msg);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [source, chapterId]);

  useEffect(() => {
    void loadPages();
    return () => abortRef.current?.abort();
  }, [loadPages]);

  const goToPage = useCallback(
    (next: number) => {
      const clamped = Math.max(0, Math.min(Math.max(0, urls.length - 1), next));
      setPage(clamped);
      if (mode === 'webtoon') {
        pageRefs.current[clamped]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    },
    [mode, urls.length],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'ArrowRight') {
        goToPage(page + 1);
      } else if (event.key === 'ArrowLeft') {
        goToPage(page - 1);
      } else if (event.key === 'Escape') {
        setShowTranslation(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [goToPage, page]);

  useEffect(() => {
    if (mode !== 'webtoon' || urls.length === 0) return;
    if (typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const idx = Number((entry.target as HTMLElement).dataset.pageIndex);
            if (Number.isFinite(idx)) setPage(idx);
          }
        }
      },
      { rootMargin: '-35% 0px -55% 0px', threshold: 0 },
    );

    for (const img of pageRefs.current) {
      if (img) observer.observe(img);
    }
    return () => observer.disconnect();
  }, [mode, urls]);

  const handleOpenChapter = (target: OnlineChapter, targetIndex: number) => {
    navigate(`/online-read/${sourceId}/${target.id}`, {
      state: {
        mangaId,
        mangaTitle,
        chapters,
        chapterIndex: targetIndex,
      },
      replace: true,
    });
  };

  const handleSaveToLibrary = async () => {
    if (urls.length === 0 || saveState === 'saving') return;
    setSaveState('saving');
    setSaveLabel(`0/${urls.length}`);

    try {
      const zip = new JSZip();
      for (let i = 0; i < urls.length; i++) {
        const url = urls[i];
        if (!url) continue;
        const blob = await fetchImageBlob(url);
        const ext = guessExtension(url, blob.type);
        zip.file(`${String(i + 1).padStart(3, '0')}.${ext}`, blob);
        setSaveLabel(`${i + 1}/${urls.length}`);
      }

      setSaveLabel('Сохранение...');
      const zipBlob = await zip.generateAsync({ type: 'blob' });
      const label = currentChapter
        ? `${mangaTitle || 'Manga'} Ch.${currentChapter.chapter}`
        : `${mangaTitle || 'Online Chapter'} ${chapterId.slice(0, 8)}`;
      const cbzFile = new File([zipBlob], `${sanitizeFilename(label)}.cbz`, {
        type: 'application/vnd.comicbook+zip',
      });

      const res = await useLibraryStore.getState().importFiles([cbzFile]);
      if (res.failed > 0 && res.imported.length === 0) {
        throw new Error('Ошибка импорта');
      }
      setSaveState('done');
      setSaveLabel('В библиотеке');
    } catch {
      setSaveState('error');
      setSaveLabel('Ошибка');
    }
  };

  const handleTranslateCurrent = async () => {
    if (!onTranslateImage || translating) return;
    const url = urls[page];
    if (!url) return;

    setTranslating(true);
    try {
      const blob = await fetchImageBlob(url);
      const dataUrl = await blobToDataUrl(blob);
      const result = await onTranslateImage(dataUrl, page);
      if (result) {
        setTranslations((prev) => ({ ...prev, [page]: result }));
        setShowTranslation(true);
      }
    } finally {
      setTranslating(false);
    }
  };

  const handleBack = () => {
    if (mangaId) {
      navigate(`/online/${sourceId}/${mangaId}`);
    } else {
      navigate('/explore');
    }
  };

  const activeTranslation = translations[page];
  const chapterSubtitle = currentChapter
    ? `Глава ${currentChapter.chapter}${currentChapter.title ? ` — ${currentChapter.title}` : ''}`
    : `Глава ${chapterId.slice(0, 8)}`;

  if (!source) {
    return (
      <div className="cf-online-reader__center-state">
        <EmptyState
          title="Источник не найден"
          action={
            <Button variant="secondary" onClick={() => navigate('/explore')}>
              В каталог
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="cf-online-reader">
      <header
        className={`cf-online-reader__hud cf-online-reader__hud--top${
          hudVisible ? '' : ' cf-online-reader__hud--hidden'
        }`}
      >
        <div className="cf-online-reader__title-group">
          <Button
            variant="ghost"
            size="sm"
            aria-label="Назад"
            iconLeft={<ArrowLeft size={16} aria-hidden="true" />}
            onClick={handleBack}
          />
          <div className="cf-online-reader__titles">
            <p className="cf-online-reader__title">{mangaTitle || source.name}</p>
            <p className="cf-online-reader__subtitle">{chapterSubtitle}</p>
          </div>
        </div>

        <div className="cf-online-reader__top-actions">
          <Button
            variant={mode === 'webtoon' ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => setMode(mode === 'webtoon' ? 'single' : 'webtoon')}
          >
            {mode === 'webtoon' ? 'Вебтун' : 'Постранично'}
          </Button>

          {onTranslateImage ? (
            <Button
              variant={showTranslation ? 'primary' : 'secondary'}
              size="sm"
              disabled={translating || urls.length === 0}
              iconLeft={<Languages size={14} aria-hidden="true" />}
              onClick={() => {
                if (activeTranslation && !translating) {
                  setShowTranslation((v) => !v);
                } else {
                  void handleTranslateCurrent();
                }
              }}
            >
              {translating ? 'Перевод...' : 'Перевести'}
            </Button>
          ) : null}

          <Button
            variant="secondary"
            size="sm"
            disabled={saveState === 'saving' || urls.length === 0}
            iconLeft={
              saveState === 'done' ? (
                <Check size={14} aria-hidden="true" />
              ) : (
                <Download size={14} aria-hidden="true" />
              )
            }
            onClick={() => void handleSaveToLibrary()}
          >
            {saveLabel || 'Сохранить в библиотеку'}
          </Button>
        </div>
      </header>

      {loading ? (
        <div className="cf-online-reader__center-state" aria-busy="true">
          <p className="cf-online-reader__subtitle">Загрузка страниц...</p>
        </div>
      ) : error ? (
        <div className="cf-online-reader__center-state">
          <EmptyState
            title="Не удалось открыть главу"
            description={error}
            action={
              <Button
                variant="secondary"
                iconLeft={<RefreshCw size={14} aria-hidden="true" />}
                onClick={() => void loadPages()}
              >
                Повторить
              </Button>
            }
          />
        </div>
      ) : urls.length === 0 ? (
        <div className="cf-online-reader__center-state">
          <EmptyState title="В этой главе нет изображений" />
        </div>
      ) : mode === 'webtoon' ? (
        <main
          className="cf-online-reader__stage"
          onClick={() => setHudVisible((prev) => !prev)}
        >
          <div className="cf-online-reader__webtoon">
            {urls.map((url, idx) => (
              <img
                key={url}
                ref={(el) => {
                  pageRefs.current[idx] = el;
                }}
                data-page-index={idx}
                src={url}
                alt={`Страница ${idx + 1}`}
                className="cf-online-reader__page-img"
                loading={idx < 3 ? 'eager' : 'lazy'}
                decoding="async"
              />
            ))}
          </div>
        </main>
      ) : (
        <main className="cf-online-reader__single">
          <button
            type="button"
            className="cf-online-reader__tap-zone cf-online-reader__tap-zone--left"
            aria-label="Предыдущая страница"
            onClick={() => goToPage(page - 1)}
          />
          <button
            type="button"
            className="cf-online-reader__tap-zone cf-online-reader__tap-zone--right"
            aria-label="Следующая страница"
            onClick={() => goToPage(page + 1)}
          />
          <img
            src={urls[page]}
            alt={`Страница ${page + 1}`}
            className="cf-online-reader__single-img"
            onClick={() => setHudVisible((prev) => !prev)}
          />
        </main>
      )}

      {showTranslation && activeTranslation ? (
        <aside className="cf-online-reader__translation-panel" aria-label="Перевод страницы">
          <div className="cf-online-reader__translation-head">
            <strong style={{ fontSize: '0.875rem' }}>
              Перевод · стр. {page + 1}
            </strong>
            <Button
              variant="ghost"
              size="sm"
              aria-label="Закрыть перевод"
              onClick={() => setShowTranslation(false)}
            >
              <X size={14} aria-hidden="true" />
            </Button>
          </div>
          {activeTranslation.items.length === 0 ? (
            <p className="cf-online-reader__subtitle">Текст не найден.</p>
          ) : (
            activeTranslation.items.map((item) => (
              <div key={item.id} className="cf-online-reader__translation-item">
                {item.source ? (
                  <div className="cf-online-reader__translation-src">{item.source}</div>
                ) : null}
                <div>{item.translation}</div>
              </div>
            ))
          )}
        </aside>
      ) : null}

      <footer
        className={`cf-online-reader__hud cf-online-reader__hud--bottom${
          hudVisible ? '' : ' cf-online-reader__hud--hidden'
        }`}
      >
        <div className="cf-online-reader__bottom-row">
          <span className="cf-online-reader__counter">
            {urls.length > 0 ? formatPageNumber(page, urls.length) : '00 / 00'}
          </span>
          <input
            type="range"
            className="cf-online-reader__scrubber"
            min={0}
            max={Math.max(0, urls.length - 1)}
            value={page}
            disabled={urls.length <= 1}
            aria-label="Страница"
            onChange={(e) => goToPage(Number(e.target.value))}
          />
        </div>

        {prevChapter || nextChapter ? (
          <div className="cf-online-reader__bottom-row">
            <Button
              variant="ghost"
              size="sm"
              disabled={!prevChapter}
              iconLeft={<ChevronLeft size={14} aria-hidden="true" />}
              onClick={() => {
                if (prevChapter) handleOpenChapter(prevChapter, chapterIndex - 1);
              }}
            >
              Пред. глава
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={!nextChapter}
              iconRight={<ChevronRight size={14} aria-hidden="true" />}
              onClick={() => {
                if (nextChapter) handleOpenChapter(nextChapter, chapterIndex + 1);
              }}
            >
              След. глава
            </Button>
          </div>
        ) : null}
      </footer>
    </div>
  );
}
