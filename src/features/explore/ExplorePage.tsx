import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bookmark,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  ExternalLink,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { ComicFlipError } from '../../core/errors';
import { Button, CoverPlate, EmptyState, StatusPill } from '../../design';
import {
  createMangaDexSource,
  type OnlineMangaLanguage,
  type OnlineMangaSummary,
} from '../../engines/sources';
import { createHttpTransport } from '../../platform/http';
import {
  ONLINE_SOURCES,
  isNativeOnlineBrowserAvailable,
  loadOnlineBookmarks,
  loadOnlineRecent,
  openOnlineUrl,
  removeOnlineBookmark,
  removeOnlineRecent,
  saveOnlineBookmark,
  saveOnlineRecent,
  subscribeOnlineEvents,
  type OnlineBookmarkItem,
  type OnlineRecentItem,
} from '../../platform/online-browser';
import { useSettingsStore } from '../../state/settingsStore';
import './explore.css';

const PAGE_LIMIT = 24;

const LANGUAGE_OPTIONS: Array<{ value: OnlineMangaLanguage; label: string }> = [
  { value: 'all', label: 'Все' },
  { value: 'ru', label: 'Русский' },
  { value: 'en', label: 'English' },
  { value: 'ja', label: '日本語' },
];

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

function formatStatus(status: string | undefined): string | undefined {
  switch (status) {
    case 'ongoing':
      return 'Онгоинг';
    case 'completed':
      return 'Завершена';
    case 'hiatus':
      return 'Пауза';
    case 'cancelled':
      return 'Отменена';
    default:
      return undefined;
  }
}

function describeError(err: unknown): { message: string; showProxyHint: boolean } {
  if (err instanceof ComicFlipError) {
    if (err.code === 'HTTP_CORS_BLOCKED' || err.code === 'HTTP_NETWORK_ERROR') {
      return {
        message: 'Не удалось связаться с MangaDex.',
        showProxyHint: true,
      };
    }
    if (err.code === 'HTTP_TIMEOUT') {
      return {
        message: 'Превышено время ожидания ответа от MangaDex.',
        showProxyHint: true,
      };
    }
    return { message: err.message, showProxyHint: false };
  }
  return {
    message: err instanceof Error ? err.message : 'Ошибка загрузки каталога.',
    showProxyHint: true,
  };
}

export function ExplorePage() {
  const navigate = useNavigate();
  const source = useMemo(() => createMangaDexSource(createConfiguredHttp()), []);
  const isNative = useMemo(() => isNativeOnlineBrowserAvailable(), []);

  const [bookmarks, setBookmarks] = useState<OnlineBookmarkItem[]>(() => loadOnlineBookmarks());
  const [recent, setRecent] = useState<OnlineRecentItem[]>(() => loadOnlineRecent());
  const [bookmarkQuery, setBookmarkQuery] = useState('');

  const [catalogOpen, setCatalogOpen] = useState(false);
  const [inputQuery, setInputQuery] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [lang, setLang] = useState<OnlineMangaLanguage>('all');

  const [items, setItems] = useState<OnlineMangaSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<{ message: string; showProxyHint: boolean } | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    let disposed = false;
    let unsubscribe: (() => void) | undefined;

    void subscribeOnlineEvents({
      onBookmark: (event) => {
        setBookmarks(saveOnlineBookmark(event));
      },
      onRecent: (event) => {
        setRecent(saveOnlineRecent(event));
      },
    }).then((unsub) => {
      if (disposed) {
        unsub();
      } else {
        unsubscribe = unsub;
      }
    });

    return () => {
      disposed = true;
      unsubscribe?.();
    };
  }, []);

  const loadPage = useCallback(
    async (query: string, language: OnlineMangaLanguage, offset: number, append: boolean) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }
      setError(null);

      try {
        const res = await source.search(query, {
          lang: language,
          offset,
          limit: PAGE_LIMIT,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;

        setTotal(res.total);
        setItems((prev) => {
          if (!append) return res.items;
          const seen = new Set(prev.map((m) => m.id));
          return [...prev, ...res.items.filter((m) => !seen.has(m.id))];
        });
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof ComicFlipError && err.code === 'AI_ABORTED') return;
        setError(describeError(err));
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [source],
  );

  useEffect(() => {
    if (!catalogOpen) return;
    void loadPage(activeQuery, lang, 0, false);
    return () => {
      abortRef.current?.abort();
    };
  }, [catalogOpen, activeQuery, lang, loadPage]);

  const handleOpenSite = (url: string, title: string) => {
    void openOnlineUrl(url, title);
  };

  const handleDeleteBookmark = (url: string) => {
    setBookmarks(removeOnlineBookmark(url));
  };

  const handleDeleteRecent = (url: string) => {
    setRecent(removeOnlineRecent(url));
  };

  const filteredBookmarks = useMemo(() => {
    const q = bookmarkQuery.trim().toLowerCase();
    if (!q) return bookmarks;
    return bookmarks.filter(
      (b) => b.title.toLowerCase().includes(q) || b.host.toLowerCase().includes(q),
    );
  }, [bookmarks, bookmarkQuery]);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    setActiveQuery(inputQuery.trim());
  };

  const handleClear = () => {
    setInputQuery('');
    setActiveQuery('');
  };

  const hasMore = items.length < total;

  return (
    <section className="cf-explore" aria-label="Онлайн-источники">
      <header className="cf-explore__header">
        <div className="cf-explore__title-row">
          <h1 className="cf-explore__heading">Онлайн-источники</h1>
          <span className="cf-explore__count">
            {isNative ? 'Встроенный браузер · ИИ-зрение' : 'Открывается в новой вкладке'}
          </span>
        </div>

        <div className="cf-online-sources__grid" role="list" aria-label="Каталоги манги и комиксов">
          {ONLINE_SOURCES.map((site) => (
            <button
              key={site.id}
              type="button"
              role="listitem"
              className="cf-online-source-card"
              onClick={() => handleOpenSite(site.url, site.name)}
            >
              <div className="cf-online-source-card__top">
                <span className="cf-online-source-card__name">{site.name}</span>
                <span className="cf-online-source-card__badge">{site.langBadge}</span>
              </div>
              <p className="cf-online-source-card__desc">{site.description}</p>
              <span className="cf-online-source-card__url">
                {new URL(site.url).hostname}
                <ExternalLink size={12} aria-hidden="true" />
              </span>
            </button>
          ))}
        </div>
      </header>

      <div className="cf-online-saved">
        <section className="cf-online-saved__block" aria-label="Продолжить онлайн">
          <div className="cf-online-saved__head">
            <h2 className="cf-online-saved__title">
              <Clock size={16} aria-hidden="true" />
              <span>Продолжить онлайн</span>
            </h2>
            {recent.length > 0 ? (
              <span className="cf-explore__count">{recent.length}</span>
            ) : null}
          </div>

          {recent.length === 0 ? (
            <p className="cf-online-saved__empty">
              Открытые главы из встроенного браузера появятся здесь.
            </p>
          ) : (
            <ul className="cf-online-saved__list">
              {recent.slice(0, 6).map((item) => (
                <li key={item.url} className="cf-online-saved__row">
                  <button
                    type="button"
                    className="cf-online-saved__link"
                    onClick={() => handleOpenSite(item.url, item.title)}
                  >
                    <span className="cf-online-saved__item-title">{item.title}</span>
                    <span className="cf-online-saved__item-host">{item.host}</span>
                  </button>
                  <button
                    type="button"
                    className="cf-online-saved__delete"
                    aria-label={`Удалить ${item.title}`}
                    onClick={() => handleDeleteRecent(item.url)}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="cf-online-saved__block" aria-label="Онлайн-закладки">
          <div className="cf-online-saved__head">
            <h2 className="cf-online-saved__title">
              <Bookmark size={16} aria-hidden="true" />
              <span>Онлайн-закладки</span>
            </h2>
            {bookmarks.length > 0 ? (
              <span className="cf-explore__count">{bookmarks.length}</span>
            ) : null}
          </div>

          {bookmarks.length > 0 ? (
            <div className="cf-online-saved__search">
              <Search size={14} className="cf-explore__search-icon" aria-hidden="true" />
              <input
                type="search"
                className="cf-explore__search-input cf-online-saved__search-input"
                placeholder="Фильтр закладок..."
                value={bookmarkQuery}
                onChange={(e) => setBookmarkQuery(e.target.value)}
                aria-label="Фильтр онлайн-закладок"
              />
            </div>
          ) : null}

          {bookmarks.length === 0 ? (
            <p className="cf-online-saved__empty">
              Нажмите ♡ в шапке встроенного браузера, чтобы сохранить тайтл или главу.
            </p>
          ) : filteredBookmarks.length === 0 ? (
            <p className="cf-online-saved__empty">Закладки по запросу не найдены.</p>
          ) : (
            <ul className="cf-online-saved__list">
              {filteredBookmarks.map((item) => (
                <li key={item.url} className="cf-online-saved__row">
                  <button
                    type="button"
                    className="cf-online-saved__link"
                    onClick={() => handleOpenSite(item.url, item.title)}
                  >
                    <span className="cf-online-saved__item-title">{item.title}</span>
                    <span className="cf-online-saved__item-host">{item.host}</span>
                  </button>
                  <button
                    type="button"
                    className="cf-online-saved__delete"
                    aria-label={`Удалить закладку ${item.title}`}
                    onClick={() => handleDeleteBookmark(item.url)}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="cf-explore__catalog-section" aria-label="Поиск по каталогу MangaDex">
        <button
          type="button"
          className="cf-explore__catalog-toggle"
          aria-expanded={catalogOpen}
          onClick={() => setCatalogOpen((prev) => !prev)}
        >
          <span className="cf-explore__catalog-toggle-title">
            <Compass size={18} aria-hidden="true" />
            <span>Поиск по каталогу MangaDex</span>
            {catalogOpen && !loading && total > 0 ? (
              <span className="cf-explore__count">{total.toLocaleString('ru-RU')} тайтлов</span>
            ) : null}
          </span>
          {catalogOpen ? (
            <ChevronUp size={18} aria-hidden="true" />
          ) : (
            <ChevronDown size={18} aria-hidden="true" />
          )}
        </button>

        {catalogOpen ? (
          <div className="cf-explore__catalog-body">
            <div className="cf-explore__controls">
              <form className="cf-explore__search-form" onSubmit={handleSubmit} role="search">
                <div className="cf-explore__search-wrap">
                  <Search size={16} className="cf-explore__search-icon" aria-hidden="true" />
                  <input
                    type="search"
                    className="cf-explore__search-input"
                    placeholder="Поиск манги по названию..."
                    value={inputQuery}
                    onChange={(e) => setInputQuery(e.target.value)}
                    aria-label="Поиск манги"
                  />
                  {inputQuery ? (
                    <button
                      type="button"
                      className="cf-explore__clear-btn"
                      onClick={handleClear}
                      aria-label="Очистить поиск"
                    >
                      <X size={15} aria-hidden="true" />
                    </button>
                  ) : null}
                </div>
                <Button type="submit" variant="primary">
                  Найти
                </Button>
              </form>

              <div className="cf-explore__pills" role="group" aria-label="Язык перевода">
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

            {error ? (
              <div className="cf-explore__error" role="alert">
                <div className="cf-explore__error-text">
                  <strong>{error.message}</strong>
                  {error.showProxyHint ? (
                    <span className="cf-explore__error-hint">
                      В браузере запрос может блокироваться политикой CORS — включите CORS-прокси в
                      разделе настроек.
                    </span>
                  ) : null}
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  iconLeft={<RefreshCw size={14} aria-hidden="true" />}
                  onClick={() => void loadPage(activeQuery, lang, 0, false)}
                >
                  Повторить
                </Button>
              </div>
            ) : null}

            {loading ? (
              <div className="cf-explore__grid" aria-busy="true" aria-label="Загрузка каталога">
                {Array.from({ length: 12 }).map((_, index) => (
                  <div key={index} className="cf-explore-card">
                    <div className="cf-explore-skeleton" />
                    <div className="cf-explore-skeleton-line" />
                  </div>
                ))}
              </div>
            ) : items.length === 0 && !error ? (
              <EmptyState
                icon={<Compass size={32} />}
                title="Ничего не найдено"
                description="Попробуйте изменить поисковый запрос или выбрать другой язык перевода."
                action={
                  activeQuery ? (
                    <Button variant="secondary" onClick={handleClear}>
                      Сбросить поиск
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <>
                <div className="cf-explore__grid">
                  {items.map((item) => {
                    const statusText = formatStatus(item.status);
                    const langQuery = lang !== 'all' ? `?lang=${encodeURIComponent(lang)}` : '';
                    return (
                      <article key={item.id} className="cf-explore-card">
                        <CoverPlate
                          src={item.coverUrl}
                          alt={item.title}
                          fallbackTitle={item.title}
                          onClick={() => navigate(`/online/${item.sourceId}/${item.id}${langQuery}`)}
                        />
                        <h3 className="cf-explore-card__title">{item.title}</h3>
                        <div className="cf-explore-card__meta">
                          {item.year ? <span>{item.year}</span> : null}
                          {statusText ? <span>{statusText}</span> : null}
                        </div>
                      </article>
                    );
                  })}
                </div>

                {hasMore ? (
                  <div className="cf-explore__more">
                    <Button
                      variant="secondary"
                      disabled={loadingMore}
                      onClick={() => void loadPage(activeQuery, lang, items.length, true)}
                    >
                      {loadingMore ? 'Загрузка...' : 'Загрузить ещё'}
                    </Button>
                  </div>
                ) : null}
              </>
            )}
          </div>
        ) : null}
      </section>
    </section>
  );
}
