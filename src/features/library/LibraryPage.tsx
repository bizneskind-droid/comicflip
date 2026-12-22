import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { BookOpen, Heart, Images, LayoutGrid, List, MoreVertical, Search } from 'lucide-react';
import {
  READING_STATUSES,
  computeLibraryStats,
  computeProgress,
  detectSeriesGaps,
} from '../../core/collection';
import type { BookRecord, LocaleId, ReadingStatus } from '../../core/types';
import { formatStatus, t } from '../../i18n';
import {
  Button,
  CoverPlate,
  EmptyState,
  IndexRow,
  StatusPill,
  animateScreenEnter,
  animateStaggerPlates,
  prefersReducedMotion,
} from '../../design';
import { useLibraryStore } from '../../state/libraryStore';
import { BookActionModal } from './BookActionModal';
import { CoverCarouselModal } from './CoverCarouselModal';
import { ImportDropzone } from './ImportDropzone';
import type { LibrarySortKey, LibraryViewMode } from './ReadingDeskPage';
import './library.css';

type FormatFilter = 'all' | 'comic' | 'manga' | 'manhwa' | 'manhua';

const FORMAT_FILTERS: readonly FormatFilter[] = ['all', 'comic', 'manga', 'manhwa', 'manhua'];

function inferBookFormat(book: BookRecord): Exclude<FormatFilter, 'all'> {
  const haystack = [book.metadata.genre, book.metadata.storyArc, book.metadata.publisher]
    .filter(Boolean)
    .join(' ')
    .toLocaleLowerCase();

  if (/\b(?:manhwa|манхва)\b/.test(haystack)) return 'manhwa';
  if (/\b(?:manhua|маньхуа)\b/.test(haystack)) return 'manhua';
  if (/\b(?:manga|манга)\b/.test(haystack)) return 'manga';
  if (/\b(?:comic|комикс)\b/.test(haystack)) return 'comic';
  if (book.metadata.manga || book.direction === 'rtl') return 'manga';
  return 'comic';
}

function formatFilterLabel(kind: FormatFilter, locale: LocaleId): string {
  if (locale === 'ru') {
    switch (kind) {
      case 'all':
        return 'Все форматы';
      case 'comic':
        return 'Комикс';
      case 'manga':
        return 'Манга';
      case 'manhwa':
        return 'Манхва';
      case 'manhua':
        return 'Маньхуа';
    }
  }
  switch (kind) {
    case 'all':
      return 'All formats';
    case 'comic':
      return 'Comic';
    case 'manga':
      return 'Manga';
    case 'manhwa':
      return 'Manhwa';
    case 'manhua':
      return 'Manhua';
  }
}

export interface LibraryPageProps {
  locale?: LocaleId;
}

export function LibraryPage({ locale = 'ru' }: LibraryPageProps) {
  const navigate = useNavigate();
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const books = useLibraryStore((s) => s.books);
  const loaded = useLibraryStore((s) => s.loaded);
  const coverUrls = useLibraryStore((s) => s.coverUrls);
  const loadLibrary = useLibraryStore((s) => s.loadLibrary);

  const [statusFilter, setStatusFilter] = useState<'all' | ReadingStatus>('all');
  const [formatFilter, setFormatFilter] = useState<FormatFilter>('all');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [viewMode, setViewMode] = useState<LibraryViewMode>('grid');
  const [sortBy, setSortBy] = useState<LibrarySortKey>('title');
  const [query, setQuery] = useState('');
  const [preview, setPreview] = useState<{ book: BookRecord; x: number; y: number } | null>(null);
  const [menuBookId, setMenuBookId] = useState<string | null>(null);
  const [carouselOpen, setCarouselOpen] = useState(false);

  const menuBook = useMemo(
    () => (menuBookId ? books.find((b) => b.id === menuBookId) ?? null : null),
    [books, menuBookId],
  );

  useEffect(() => {
    if (!loaded) {
      void loadLibrary();
    }
  }, [loaded, loadLibrary]);

  useEffect(() => {
    if (!rootRef.current) return;
    return animateScreenEnter(rootRef.current, rootRef.current);
  }, []);

  const stats = useMemo(() => computeLibraryStats(books), [books]);
  const gaps = useMemo(() => detectSeriesGaps(books), [books]);

  const filteredBooks = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    const filtered = books.filter((b) => {
      if (statusFilter !== 'all' && b.status !== statusFilter) return false;
      if (formatFilter !== 'all' && inferBookFormat(b) !== formatFilter) return false;
      if (favoritesOnly && !b.favorite) return false;
      if (!needle) return true;
      return (
        b.title.toLocaleLowerCase().includes(needle) ||
        b.series.toLocaleLowerCase().includes(needle) ||
        (b.metadata.writer?.toLocaleLowerCase().includes(needle) ?? false)
      );
    });
    switch (sortBy) {
      case 'recent':
        return filtered.sort((a, b) => (b.lastReadAt ?? b.addedAt) - (a.lastReadAt ?? a.addedAt));
      case 'added':
        return filtered.sort((a, b) => b.addedAt - a.addedAt);
      case 'rating':
        return filtered.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || b.addedAt - a.addedAt);
      case 'title':
      default:
        return filtered.sort((a, b) => a.title.localeCompare(b.title, locale, { numeric: true }));
    }
  }, [books, statusFilter, formatFilter, favoritesOnly, query, sortBy, locale]);

  useEffect(() => {
    if (!listRef.current || filteredBooks.length === 0) return;
    const targets = listRef.current.querySelectorAll('.cf-plate-card, .cf-index-row');
    if (targets.length === 0) return;
    return animateStaggerPlates(targets, listRef.current);
  }, [viewMode, statusFilter, formatFilter, favoritesOnly, sortBy, filteredBooks.length]);

  const handlePreviewStart = (book: BookRecord, event: MouseEvent<HTMLElement>) => {
    if (prefersReducedMotion()) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.min(window.innerWidth - 236, Math.max(24, rect.right - 220));
    const y = Math.min(window.innerHeight - 330, Math.max(24, rect.top - 96));
    setPreview({ book, x, y });
  };

  return (
    <div ref={rootRef} className="cf-page">
      <header className="cf-page__header">
        <div className="cf-page__header-main">
          <h1 className="cf-page__heading">{t(locale, 'nav.library')}</h1>
          {stats.total > 0 ? (
            <p className="cf-page__meta">
              {stats.total} {locale === 'ru' ? 'кн.' : 'items'} · {stats.series}{' '}
              {locale === 'ru' ? 'сер.' : 'ser.'} · {stats.pages}{' '}
              {locale === 'ru' ? 'стр.' : 'p.'}
            </p>
          ) : null}
        </div>
        {books.length > 0 ? (
          <div className="cf-header-actions">
            <Button
              variant="secondary"
              size="sm"
              iconLeft={<Images size={15} aria-hidden="true" />}
              aria-label={locale === 'ru' ? 'Обложки' : 'Covers'}
              onClick={() => setCarouselOpen(true)}
            >
              {locale === 'ru' ? 'Обложки' : 'Covers'}
            </Button>
            <ImportDropzone locale={locale} variant="button" />
          </div>
        ) : null}
      </header>

      {books.length > 0 ? <ImportDropzone locale={locale} variant="status" /> : null}

      {gaps.length > 0 ? (
        <div className="cf-gap-banner">
          <span>
            {locale === 'ru' ? 'Пропуски в сериях:' : 'Missing issues:'}{' '}
            {gaps
              .slice(0, 3)
              .map((g) => `${g.series} (#${g.missing.slice(0, 4).join(', #')})`)
              .join(' · ')}
          </span>
        </div>
      ) : null}

      {books.length === 0 ? (
        <ImportDropzone locale={locale} variant="empty" />
      ) : (
        <>
          <div className="cf-lib-toolbar">
        <div className="cf-status-rail">
          <button
            type="button"
            className={[
              'cf-status-pill',
              statusFilter === 'all' && 'cf-status-pill--active',
            ]
              .filter(Boolean)
              .join(' ')}
            aria-pressed={statusFilter === 'all'}
            onClick={() => setStatusFilter('all')}
          >
            <span>{t(locale, 'library.filterAll')}</span>
            <span className="cf-pill-count">{stats.total}</span>
          </button>
          {READING_STATUSES.map((status) => (
            <StatusPill
              key={status}
              status={status}
              label={`${formatStatus(locale, status)} ${stats[status]}`}
              active={statusFilter === status}
              onClick={() => setStatusFilter(status)}
            />
          ))}
          <button
            type="button"
            aria-pressed={favoritesOnly}
            className={[
              'cf-status-pill',
              favoritesOnly && 'cf-status-pill--active',
            ]
              .filter(Boolean)
              .join(' ')}
            onClick={() => setFavoritesOnly((prev) => !prev)}
          >
            <Heart
              size={13}
              fill={favoritesOnly ? 'currentColor' : 'none'}
              aria-hidden="true"
            />
            <span>{t(locale, 'library.favoritesOnly')}</span>
          </button>
        </div>

        <div className="cf-status-rail cf-format-rail" role="group" aria-label={locale === 'ru' ? 'Фильтр по формату' : 'Format filter'}>
          {FORMAT_FILTERS.map((kind) => (
            <button
              key={kind}
              type="button"
              aria-pressed={formatFilter === kind}
              className={[
                'cf-status-pill',
                formatFilter === kind && 'cf-status-pill--active',
              ]
                .filter(Boolean)
                .join(' ')}
              onClick={() => setFormatFilter(kind)}
            >
              <span>{formatFilterLabel(kind, locale)}</span>
            </button>
          ))}
        </div>

        <div className="cf-controls-row">
          <div className="cf-search">
            <Search size={15} className="cf-search__icon" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t(locale, 'common.search')}
              aria-label={t(locale, 'common.search')}
              className="cf-search__input"
            />
          </div>

          <div className="cf-controls-group">
            <select
              aria-label={t(locale, 'library.sortTitle')}
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as LibrarySortKey)}
              className="cf-select"
            >
              <option value="title">{t(locale, 'library.sortTitle')}</option>
              <option value="recent">{t(locale, 'library.sortRecent')}</option>
              <option value="added">{t(locale, 'library.sortAdded')}</option>
              <option value="rating">{t(locale, 'title.rating')}</option>
            </select>

            <div className="cf-segmented" role="group" aria-label={t(locale, 'library.viewGrid')}>
              <button
                type="button"
                aria-pressed={viewMode === 'grid'}
                aria-label={t(locale, 'library.viewGrid')}
                title={t(locale, 'library.viewGrid')}
                className={[
                  'cf-segmented__btn',
                  viewMode === 'grid' && 'cf-segmented__btn--active',
                ]
                  .filter(Boolean)
                  .join(' ')}
                onClick={() => setViewMode('grid')}
              >
                <LayoutGrid size={15} aria-hidden="true" />
                <span>{t(locale, 'library.viewGrid')}</span>
              </button>
              <button
                type="button"
                aria-pressed={viewMode === 'index'}
                aria-label={t(locale, 'library.viewIndex')}
                title={t(locale, 'library.viewIndex')}
                className={[
                  'cf-segmented__btn',
                  viewMode === 'index' && 'cf-segmented__btn--active',
                ]
                  .filter(Boolean)
                  .join(' ')}
                onClick={() => setViewMode('index')}
              >
                <List size={15} aria-hidden="true" />
                <span>{t(locale, 'library.viewIndex')}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

          {filteredBooks.length === 0 ? (
            <EmptyState
              icon={<BookOpen size={28} />}
              title={t(locale, 'common.none')}
              description={t(locale, 'library.emptyDescription')}
            />
          ) : viewMode === 'grid' ? (
        <div ref={listRef} className="cf-editorial-grid">
          {filteredBooks.map((book) => {
            const progress = computeProgress(book);
            const coverUrl = book.coverKey ? coverUrls[book.coverKey] : undefined;
            return (
              <article key={book.id} className="cf-plate-card">
                <CoverPlate
                  src={coverUrl}
                  alt={book.title}
                  format={book.format}
                  progress={progress / 100}
                  fallbackTitle={book.title}
                  onClick={() => navigate(`/title/${book.id}`)}
                />
                <div className="cf-plate-card__body">
                  <div className="cf-plate-card__head">
                    <h2 className="cf-plate-card__title">
                      <Link to={`/title/${book.id}`} className="cf-plate-card__link">
                        {book.title}
                      </Link>
                    </h2>
                    <button
                      type="button"
                      className="cf-card-menu-btn"
                      aria-label={locale === 'ru' ? `Действия: ${book.title}` : `Actions: ${book.title}`}
                      onClick={() => setMenuBookId(book.id)}
                    >
                      <MoreVertical size={16} aria-hidden="true" />
                    </button>
                  </div>
                  <div className="cf-plate-card__meta">
                    <span>
                      {book.issue ? `#${book.issue}` : formatStatus(locale, book.status)}
                    </span>
                    <span>{progress > 0 ? `${progress}%` : `${book.pageCount}p`}</span>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div ref={listRef} className="cf-index-list">
          {filteredBooks.map((book, index) => (
            <div key={book.id} className="cf-index-row-wrap">
              <IndexRow
                indexLabel={book.issue ? `#${book.issue}` : String(index + 1).padStart(3, '0')}
                title={book.title}
                subtitle={book.series !== book.title ? book.series : book.metadata.writer}
                format={book.format}
                status={book.status}
                statusLabel={formatStatus(locale, book.status)}
                progress={computeProgress(book) / 100}
                onClick={() => navigate(`/title/${book.id}`)}
                onPreviewStart={(e) => handlePreviewStart(book, e)}
                onPreviewEnd={() => setPreview(null)}
              />
              <button
                type="button"
                className="cf-card-menu-btn"
                aria-label={locale === 'ru' ? `Действия: ${book.title}` : `Actions: ${book.title}`}
                onClick={() => setMenuBookId(book.id)}
              >
                <MoreVertical size={16} aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      )}
        </>
      )}

      {preview && preview.book.coverKey && coverUrls[preview.book.coverKey] ? (
        <div
          className="cf-floating-preview"
          style={{ left: preview.x, top: preview.y }}
          aria-hidden="true"
        >
          <img src={coverUrls[preview.book.coverKey]} alt="" />
        </div>
      ) : null}
      <CoverCarouselModal
        open={carouselOpen}
        books={filteredBooks.length > 0 ? filteredBooks : books}
        coverUrls={coverUrls}
        locale={locale}
        onClose={() => setCarouselOpen(false)}
        onRead={(book) => {
          setCarouselOpen(false);
          navigate(`/read/${book.id}?page=${book.currentPage}`);
        }}
      />
      <BookActionModal
        book={menuBook}
        locale={locale}
        onClose={() => setMenuBookId(null)}
        onRead={(book) => navigate(`/read/${book.id}?page=${book.currentPage}`)}
        onDetails={(book) => navigate(`/title/${book.id}`)}
      />
    </div>
  );
}
