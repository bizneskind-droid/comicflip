import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, BookOpen, LayoutGrid, List, MoreVertical, Search, Star } from 'lucide-react';
import {
  READING_STATUSES,
  computeLibraryStats,
  computeProgress,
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
import { ImportDropzone } from './ImportDropzone';
import './library.css';

export type LibrarySortKey = 'recent' | 'title' | 'added' | 'rating';
export type LibraryViewMode = 'grid' | 'index';

export interface ReadingDeskPageProps {
  locale?: LocaleId;
}

function padPage(value: number): string {
  return String(Math.max(1, value)).padStart(3, '0');
}

function sortBooks(books: readonly BookRecord[], sortBy: LibrarySortKey, locale: LocaleId): BookRecord[] {
  const list = [...books];
  switch (sortBy) {
    case 'title':
      return list.sort((a, b) => a.title.localeCompare(b.title, locale, { numeric: true }));
    case 'added':
      return list.sort((a, b) => b.addedAt - a.addedAt);
    case 'rating':
      return list.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || b.addedAt - a.addedAt);
    case 'recent':
    default:
      return list.sort((a, b) => (b.lastReadAt ?? b.addedAt) - (a.lastReadAt ?? a.addedAt));
  }
}

export function ReadingDeskPage({ locale = 'ru' }: ReadingDeskPageProps) {
  const navigate = useNavigate();
  const rootRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  const books = useLibraryStore((s) => s.books);
  const loaded = useLibraryStore((s) => s.loaded);
  const coverUrls = useLibraryStore((s) => s.coverUrls);
  const loadLibrary = useLibraryStore((s) => s.loadLibrary);

  const [statusFilter, setStatusFilter] = useState<'all' | ReadingStatus>('all');
  const [viewMode, setViewMode] = useState<LibraryViewMode>('grid');
  const [sortBy, setSortBy] = useState<LibrarySortKey>('recent');
  const [query, setQuery] = useState('');
  const [preview, setPreview] = useState<{ book: BookRecord; x: number; y: number } | null>(null);
  const [menuBookId, setMenuBookId] = useState<string | null>(null);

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

  const heroBook = useMemo(() => {
    if (books.length === 0) return null;
    const active = [...books]
      .filter((b) => b.lastReadAt && b.status === 'reading')
      .sort((a, b) => (b.lastReadAt ?? 0) - (a.lastReadAt ?? 0));
    if (active[0]) return active[0];
    const recent = [...books].sort((a, b) => (b.lastReadAt ?? b.addedAt) - (a.lastReadAt ?? a.addedAt));
    return recent[0] ?? null;
  }, [books]);

  const filteredBooks = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    const list = books.filter((b) => {
      if (statusFilter !== 'all' && b.status !== statusFilter) return false;
      if (!needle) return true;
      return (
        b.title.toLocaleLowerCase().includes(needle) ||
        b.series.toLocaleLowerCase().includes(needle) ||
        (b.metadata.writer?.toLocaleLowerCase().includes(needle) ?? false)
      );
    });
    return sortBooks(list, sortBy, locale);
  }, [books, statusFilter, query, sortBy, locale]);

  useEffect(() => {
    if (!gridRef.current || filteredBooks.length === 0) return;
    const targets = gridRef.current.querySelectorAll('.cf-plate-card, .cf-index-row');
    if (targets.length === 0) return;
    return animateStaggerPlates(targets, gridRef.current);
  }, [viewMode, statusFilter, sortBy, filteredBooks.length]);

  const handlePreviewStart = (book: BookRecord, event: MouseEvent<HTMLElement>) => {
    if (prefersReducedMotion()) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.min(window.innerWidth - 236, Math.max(24, rect.right - 220));
    const y = Math.min(window.innerHeight - 330, Math.max(24, rect.top - 96));
    setPreview({ book, x, y });
  };

  const heroProgress = heroBook ? computeProgress(heroBook) : 0;
  const heroCover = heroBook?.coverKey ? coverUrls[heroBook.coverKey] : undefined;

  return (
    <div ref={rootRef} className="cf-page">
      {heroBook ? (
        <section className="cf-desk-hero" aria-label={t(locale, 'library.continueReading')}>
          <div className="cf-desk-hero__plate">
            <CoverPlate
              src={heroCover}
              alt={heroBook.title}
              format={heroBook.format}
              progress={heroProgress / 100}
              featured
              fallbackTitle={heroBook.title}
              onClick={() => navigate(`/read/${heroBook.id}?page=${heroBook.currentPage}`)}
            />
          </div>

          <div className="cf-desk-hero__content">
            <div className="cf-desk-hero__kicker">
              <span className="cf-desk-hero__issue">
                {heroBook.issue
                  ? t(locale, 'library.issueNumber', { issue: heroBook.issue })
                  : formatStatus(locale, heroBook.status)}
              </span>
              {heroBook.series && heroBook.series !== heroBook.title ? (
                <span>{heroBook.series}</span>
              ) : null}
              <span>{heroBook.format === 'zip' ? 'CBZ' : heroBook.format === 'rar' ? 'CBR' : 'PDF'}</span>
            </div>

            <h1 className="cf-desk-hero__title">{heroBook.title}</h1>

            <div className="cf-desk-hero__stats">
              <span>
                {padPage(heroBook.currentPage + 1)} / {padPage(heroBook.pageCount)}
              </span>
              <span>{heroProgress}%</span>
              {heroBook.rating ? (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <Star size={13} fill="currentColor" aria-hidden="true" />
                  {heroBook.rating}.0
                </span>
              ) : null}
            </div>

            <div className="cf-desk-hero__spine" aria-hidden="true">
              <div className="cf-desk-hero__spine-fill" style={{ width: `${heroProgress}%` }} />
            </div>

            <div className="cf-desk-hero__actions">
              <Button
                variant="primary"
                size="lg"
                iconRight={<ArrowRight size={17} aria-hidden="true" />}
                onClick={() => navigate(`/read/${heroBook.id}?page=${heroBook.currentPage}`)}
              >
                {t(locale, 'library.continueReading')}
              </Button>
              <Button
                variant="secondary"
                size="lg"
                onClick={() => navigate(`/title/${heroBook.id}`)}
              >
                {t(locale, 'library.openTitle')}
              </Button>
              <ImportDropzone locale={locale} variant="button" />
            </div>
          </div>
        </section>
      ) : (
        <header className="cf-page__header">
          <h1 className="cf-page__heading">{t(locale, 'nav.desk')}</h1>
        </header>
      )}

      {books.length > 0 ? <ImportDropzone locale={locale} variant="status" /> : null}

      {books.length > 0 ? (
        <>
          <div className="cf-lib-toolbar">
            <div className="cf-status-rail" role="tablist" aria-label={t(locale, 'common.all')}>
              <button
                type="button"
                role="tab"
                aria-selected={statusFilter === 'all'}
                className={[
                  'cf-status-pill',
                  statusFilter === 'all' && 'cf-status-pill--active',
                ]
                  .filter(Boolean)
                  .join(' ')}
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
                  aria-label={t(locale, 'library.sortRecent')}
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as LibrarySortKey)}
                  className="cf-select"
                >
                  <option value="recent">{t(locale, 'library.sortRecent')}</option>
                  <option value="title">{t(locale, 'library.sortTitle')}</option>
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
            <div ref={gridRef} className="cf-editorial-grid cf-editorial-grid--asymmetric">
              {filteredBooks.map((book, index) => {
                const progress = computeProgress(book);
                const coverUrl = book.coverKey ? coverUrls[book.coverKey] : undefined;
                return (
                  <article key={book.id} className="cf-plate-card">
                    <CoverPlate
                      src={coverUrl}
                      alt={book.title}
                      format={book.format}
                      progress={progress / 100}
                      featured={index === 0}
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
                        <span>
                          {progress > 0 ? `${progress}%` : `${book.pageCount}p`}
                        </span>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div ref={gridRef} className="cf-index-list">
              {filteredBooks.map((book, index) => {
                const progress = computeProgress(book);
                return (
                  <div key={book.id} className="cf-index-row-wrap">
                    <IndexRow
                      indexLabel={book.issue ? `#${book.issue}` : String(index + 1).padStart(3, '0')}
                      title={book.title}
                      subtitle={book.series !== book.title ? book.series : book.metadata.writer}
                      format={book.format}
                      status={book.status}
                      statusLabel={formatStatus(locale, book.status)}
                      progress={progress / 100}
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
                );
              })}
            </div>
          )}
        </>
      ) : (
        <ImportDropzone locale={locale} variant="empty" />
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
