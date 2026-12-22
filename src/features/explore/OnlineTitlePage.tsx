import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import JSZip from 'jszip';
import { ArrowLeft, BookOpen, Check, Download, RefreshCw } from 'lucide-react';
import { ComicFlipError } from '../../core/errors';
import { Button, CoverPlate, EmptyState, StatusPill } from '../../design';
import {
  getOnlineSource,
  type OnlineChapter,
  type OnlineMangaLanguage,
  type OnlineMangaSummary,
} from '../../engines/sources';
import { createHttpTransport } from '../../platform/http';
import { useLibraryStore } from '../../state/libraryStore';
import { useSettingsStore } from '../../state/settingsStore';
import './explore.css';

const LANGUAGE_OPTIONS: Array<{ value: OnlineMangaLanguage; label: string }> = [
  { value: 'all', label: 'Все' },
  { value: 'ru', label: 'Русский' },
  { value: 'en', label: 'English' },
  { value: 'ja', label: '日本語' },
];

type ChapterDownloadState =
  | { status: 'idle' }
  | { status: 'downloading'; current: number; total: number }
  | { status: 'packing' }
  | { status: 'done' }
  | { status: 'error'; message: string };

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

function describeError(err: unknown): { message: string; showProxyHint: boolean } {
  if (err instanceof ComicFlipError) {
    if (err.code === 'HTTP_CORS_BLOCKED' || err.code === 'HTTP_NETWORK_ERROR') {
      return {
        message: 'Не удалось загрузить данные с источника.',
        showProxyHint: true,
      };
    }
    return { message: err.message, showProxyHint: false };
  }
  return {
    message: err instanceof Error ? err.message : 'Ошибка загрузки.',
    showProxyHint: true,
  };
}

function formatStatus(status: string | undefined): string | undefined {
  switch (status) {
    case 'ongoing':
      return 'Онгоинг';
    case 'completed':
      return 'Завершено';
    case 'hiatus':
      return 'На паузе';
    case 'cancelled':
      return 'Отменено';
    default:
      return status;
  }
}

function parseInitialLang(raw: string | null): OnlineMangaLanguage {
  if (raw === 'ru' || raw === 'en' || raw === 'ja' || raw === 'all') {
    return raw;
  }
  return 'all';
}

export function OnlineTitlePage() {
  const { sourceId = 'mangadex', mangaId = '' } = useParams<{
    sourceId: string;
    mangaId: string;
  }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const source = useMemo(() => getOnlineSource(sourceId, createConfiguredHttp()), [sourceId]);

  const [manga, setManga] = useState<OnlineMangaSummary | null>(null);
  const [chapters, setChapters] = useState<OnlineChapter[]>([]);
  const [lang, setLang] = useState<OnlineMangaLanguage>(() =>
    parseInitialLang(searchParams.get('lang')),
  );
  const [loadingManga, setLoadingManga] = useState(true);
  const [loadingChapters, setLoadingChapters] = useState(true);
  const [error, setError] = useState<{ message: string; showProxyHint: boolean } | null>(null);
  const [downloads, setDownloads] = useState<Record<string, ChapterDownloadState>>({});

  const mangaAbortRef = useRef<AbortController | null>(null);
  const chaptersAbortRef = useRef<AbortController | null>(null);

  const loadManga = useCallback(async () => {
    if (!source || !mangaId) return;
    mangaAbortRef.current?.abort();
    const controller = new AbortController();
    mangaAbortRef.current = controller;

    setLoadingManga(true);
    setError(null);
    try {
      const data = await source.getManga(mangaId, controller.signal);
      if (!controller.signal.aborted) setManga(data);
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err instanceof ComicFlipError && err.code === 'AI_ABORTED') return;
      setError(describeError(err));
    } finally {
      if (!controller.signal.aborted) setLoadingManga(false);
    }
  }, [source, mangaId]);

  const loadChapters = useCallback(
    async (language: OnlineMangaLanguage) => {
      if (!source || !mangaId) return;
      chaptersAbortRef.current?.abort();
      const controller = new AbortController();
      chaptersAbortRef.current = controller;

      setLoadingChapters(true);
      try {
        const res = await source.getChapters(mangaId, {
          lang: language,
          limit: 100,
          offset: 0,
          signal: controller.signal,
        });
        if (!controller.signal.aborted) setChapters(res.items);
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof ComicFlipError && err.code === 'AI_ABORTED') return;
        setError(describeError(err));
      } finally {
        if (!controller.signal.aborted) setLoadingChapters(false);
      }
    },
    [source, mangaId],
  );

  useEffect(() => {
    void loadManga();
    return () => mangaAbortRef.current?.abort();
  }, [loadManga]);

  useEffect(() => {
    void loadChapters(lang);
    return () => chaptersAbortRef.current?.abort();
  }, [lang, loadChapters]);

  const handleDownloadChapter = async (chapter: OnlineChapter) => {
    if (!source || !manga) return;
    const current = downloads[chapter.id];
    if (current?.status === 'downloading' || current?.status === 'packing') return;

    setDownloads((prev) => ({
      ...prev,
      [chapter.id]: { status: 'downloading', current: 0, total: chapter.pages },
    }));

    try {
      const pageData = await source.getChapterPages(chapter.id);
      const urls = pageData.urls;
      if (urls.length === 0) {
        throw new Error('В главе нет изображений');
      }

      const zip = new JSZip();
      for (let i = 0; i < urls.length; i++) {
        const url = urls[i];
        if (!url) continue;
        const blob = await fetchImageBlob(url);
        const ext = guessExtension(url, blob.type);
        const filename = `${String(i + 1).padStart(3, '0')}.${ext}`;
        zip.file(filename, blob);
        setDownloads((prev) => ({
          ...prev,
          [chapter.id]: { status: 'downloading', current: i + 1, total: urls.length },
        }));
      }

      setDownloads((prev) => ({ ...prev, [chapter.id]: { status: 'packing' } }));
      const zipBlob = await zip.generateAsync({ type: 'blob' });
      const safeTitle = sanitizeFilename(`${manga.title} Ch.${chapter.chapter}`);
      const cbzFile = new File([zipBlob], `${safeTitle}.cbz`, {
        type: 'application/vnd.comicbook+zip',
      });

      const result = await useLibraryStore.getState().importFiles([cbzFile]);
      if (result.failed > 0 && result.imported.length === 0) {
        throw new Error('Не удалось импортировать архив');
      }

      setDownloads((prev) => ({ ...prev, [chapter.id]: { status: 'done' } }));
    } catch (err) {
      setDownloads((prev) => ({
        ...prev,
        [chapter.id]: {
          status: 'error',
          message: err instanceof Error ? err.message : 'Ошибка скачивания',
        },
      }));
    }
  };

  if (!source) {
    return (
      <section className="cf-explore">
        <EmptyState
          title="Источник не найден"
          description={`Онлайн-источник «${sourceId}» не поддерживается.`}
          action={
            <Button variant="secondary" onClick={() => navigate('/explore')}>
              Вернуться в каталог
            </Button>
          }
        />
      </section>
    );
  }

  return (
    <section className="cf-online-title">
      {manga?.coverUrl ? (
        <div className="cf-online-title__backdrop" aria-hidden="true">
          <img
            className="cf-online-title__backdrop-img"
            src={manga.coverUrl}
            alt=""
            referrerPolicy="no-referrer"
          />
          <div className="cf-online-title__backdrop-scrim" />
        </div>
      ) : null}

      <div className="cf-online-title__inner">
        <div className="cf-online-title__back">
          <Button
            variant="ghost"
            size="sm"
            iconLeft={<ArrowLeft size={16} aria-hidden="true" />}
            onClick={() => navigate('/explore')}
          >
            Каталог
          </Button>
        </div>

        {error ? (
          <div className="cf-explore__error" role="alert">
            <div className="cf-explore__error-text">
              <strong>{error.message}</strong>
              {error.showProxyHint ? (
                <span className="cf-explore__error-hint">
                  В браузере проверьте подключение или включите CORS-прокси в настройках.
                </span>
              ) : null}
            </div>
            <Button
              variant="secondary"
              size="sm"
              iconLeft={<RefreshCw size={14} aria-hidden="true" />}
              onClick={() => {
                void loadManga();
                void loadChapters(lang);
              }}
            >
              Повторить
            </Button>
          </div>
        ) : null}

        {loadingManga ? (
          <div className="cf-online-title__hero">
            <div className="cf-online-title__cover cf-explore-skeleton" />
            <div className="cf-online-title__info">
              <div className="cf-explore-skeleton-line" style={{ width: '40%' }} />
              <div className="cf-explore-skeleton-line" style={{ height: '2rem', width: '75%' }} />
              <div className="cf-explore-skeleton-line" style={{ width: '60%' }} />
            </div>
          </div>
        ) : manga ? (
          <div className="cf-online-title__hero">
            <div className="cf-online-title__cover">
              <CoverPlate src={manga.coverUrl} alt={manga.title} fallbackTitle={manga.title} featured />
            </div>
            <div className="cf-online-title__info">
              <span className="cf-online-title__source">{source.name}</span>
              <h1 className="cf-online-title__heading">{manga.title}</h1>
              {manga.altTitle ? <p className="cf-online-title__alt">{manga.altTitle}</p> : null}

              <div className="cf-online-title__meta">
                {manga.author ? <span>{manga.author}</span> : null}
                {manga.year ? <span>{manga.year}</span> : null}
                {manga.status ? <span>{formatStatus(manga.status)}</span> : null}
              </div>

              {manga.tags.length > 0 ? (
                <div className="cf-online-title__tags">
                  {manga.tags.slice(0, 10).map((tag) => (
                    <span key={tag} className="cf-online-title__tag">
                      {tag}
                    </span>
                  ))}
                </div>
              ) : null}

              {manga.description ? <p className="cf-online-title__desc">{manga.description}</p> : null}
            </div>
          </div>
        ) : null}

        <div className="cf-online-chapters">
          <div className="cf-online-chapters__head">
            <h2 className="cf-online-chapters__title">
              Главы {!loadingChapters ? `(${chapters.length})` : ''}
            </h2>
            <div className="cf-explore__pills" role="group" aria-label="Язык глав">
              {LANGUAGE_OPTIONS.map((option) => (
                <StatusPill
                  key={option.value}
                  status={option.value === 'all' ? 'reading' : 'planned'}
                  label={option.label}
                  active={lang === option.value}
                  onClick={() => setLang(option.value)}
                />
              ))}
            </div>
          </div>

          {loadingChapters ? (
            <div className="cf-online-chapter-list" aria-busy="true">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div key={idx} className="cf-online-chapter">
                  <div className="cf-explore-skeleton-line" style={{ width: '55%' }} />
                </div>
              ))}
            </div>
          ) : chapters.length === 0 ? (
            <EmptyState
              title="Нет доступных глав"
              description="Для выбранного языка пока нет глав без внешней ссылки."
            />
          ) : (
            <div className="cf-online-chapter-list">
              {chapters.map((chapter, index) => {
                const dl = downloads[chapter.id] ?? { status: 'idle' };
                const isBusy = dl.status === 'downloading' || dl.status === 'packing';

                return (
                  <div key={chapter.id} className="cf-online-chapter">
                    <div className="cf-online-chapter__info">
                      <div className="cf-online-chapter__name">
                        <span className="cf-online-chapter__num">
                          {chapter.volume ? `Том ${chapter.volume} · ` : ''}Глава {chapter.chapter}
                        </span>
                        {chapter.title ? <span>{chapter.title}</span> : null}
                      </div>
                      <div className="cf-online-chapter__meta">
                        <span>{chapter.language.toUpperCase()}</span>
                        <span>{chapter.pages} стр.</span>
                        {chapter.scanlationGroup ? <span>{chapter.scanlationGroup}</span> : null}
                        {dl.status === 'error' ? (
                          <span style={{ color: 'var(--danger)' }}>{dl.message}</span>
                        ) : null}
                      </div>
                    </div>

                    <div className="cf-online-chapter__actions">
                      <Button
                        variant="primary"
                        size="sm"
                        iconLeft={<BookOpen size={14} aria-hidden="true" />}
                        onClick={() =>
                          navigate(`/online-read/${sourceId}/${chapter.id}`, {
                            state: {
                              mangaId,
                              mangaTitle: manga?.title ?? '',
                              chapters,
                              chapterIndex: index,
                            },
                          })
                        }
                      >
                        Читать
                      </Button>

                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={isBusy}
                        iconLeft={
                          dl.status === 'done' ? (
                            <Check size={14} aria-hidden="true" />
                          ) : (
                            <Download size={14} aria-hidden="true" />
                          )
                        }
                        onClick={() => void handleDownloadChapter(chapter)}
                      >
                        {dl.status === 'downloading'
                          ? `${dl.current}/${dl.total}`
                          : dl.status === 'packing'
                            ? 'Сохранение...'
                            : dl.status === 'done'
                              ? 'В библиотеке'
                              : 'Скачать в библиотеку'}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
