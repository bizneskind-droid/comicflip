import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Compass, RefreshCw, Search, X } from 'lucide-react';
import { ComicFlipError } from '../../core/errors';
import { Button, CoverPlate, EmptyState, StatusPill } from '../../design';
import { createMangaDexSource, type OnlineMangaLanguage, type OnlineMangaSummary } from '../../engines/sources';
import { createHttpTransport } from '../../platform/http';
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

  const [inputQuery, setInputQuery] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [lang, setLang] = useState<OnlineMangaLanguage>('all');

  const [items, setItems] = useState<OnlineMangaSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<{ message: string; showProxyHint: boolean } | null>(null);

  const abortRef = useRef<AbortController | null>(null);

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
    void loadPage(activeQuery, lang, 0, false);
    return () => {
      abortRef.current?.abort();
    };
  }, [activeQuery, lang, loadPage]);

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
    <section className="cf-explore" aria-label="Каталог манги">
      <header className="cf-explore__header">
        <div className="cf-explore__title-row">
          <h1 className="cf-explore__heading">Обзор MangaDex</h1>
          {!loading && total > 0 ? (
            <span className="cf-explore__count">{total.toLocaleString('ru-RU')} тайтлов</span>
          ) : null}
        </div>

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
      </header>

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
              return (
                <article key={item.id} className="cf-explore-card">
                  <CoverPlate
                    src={item.coverUrl}
                    alt={item.title}
                    fallbackTitle={item.title}
                    onClick={() => navigate(`/online/${item.sourceId}/${item.id}`)}
                  />
                  <h2 className="cf-explore-card__title">{item.title}</h2>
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
    </section>
  );
}
