import { useEffect, useMemo, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bookmark, X } from 'lucide-react';
import type { LocaleId } from '../../core/types';
import { t } from '../../i18n';
import { Button, EmptyState, animateScreenEnter } from '../../design';
import { useLibraryStore } from '../../state/libraryStore';
import './library.css';

export interface BookmarksPageProps {
  locale?: LocaleId;
}

export function BookmarksPage({ locale = 'ru' }: BookmarksPageProps) {
  const navigate = useNavigate();
  const rootRef = useRef<HTMLDivElement>(null);

  const books = useLibraryStore((s) => s.books);
  const loaded = useLibraryStore((s) => s.loaded);
  const coverUrls = useLibraryStore((s) => s.coverUrls);
  const loadLibrary = useLibraryStore((s) => s.loadLibrary);
  const toggleBookmark = useLibraryStore((s) => s.toggleBookmark);

  useEffect(() => {
    if (!loaded) {
      void loadLibrary();
    }
  }, [loaded, loadLibrary]);

  useEffect(() => {
    if (!rootRef.current) return;
    return animateScreenEnter(rootRef.current, rootRef.current);
  }, []);

  const bookmarkedBooks = useMemo(
    () =>
      books
        .filter((b) => b.bookmarks.length > 0)
        .sort((a, b) => (b.lastReadAt ?? b.addedAt) - (a.lastReadAt ?? a.addedAt)),
    [books],
  );

  const totalBookmarks = useMemo(
    () => bookmarkedBooks.reduce((sum, b) => sum + b.bookmarks.length, 0),
    [bookmarkedBooks],
  );

  return (
    <div ref={rootRef} className="cf-page">
      <header className="cf-page__header">
        <h1 className="cf-page__heading">{t(locale, 'nav.bookmarks')}</h1>
        <p className="cf-page__meta">{String(totalBookmarks).padStart(3, '0')}</p>
      </header>

      {bookmarkedBooks.length === 0 ? (
        <EmptyState
          icon={<Bookmark size={28} />}
          title={t(locale, 'reader.noBookmarks')}
          description={t(locale, 'library.emptyDescription')}
          action={
            <Button variant="secondary" onClick={() => navigate('/library')}>
              {t(locale, 'nav.library')}
            </Button>
          }
        />
      ) : (
        bookmarkedBooks.map((book) => {
          const coverUrl = book.coverKey ? coverUrls[book.coverKey] : undefined;
          return (
            <section key={book.id} className="cf-bookmarks-group">
              <div className="cf-entry-row">
                <Link to={`/title/${book.id}`} className="cf-entry-row__thumb">
                  {coverUrl ? <img src={coverUrl} alt={book.title} loading="lazy" /> : null}
                </Link>
                <div className="cf-entry-row__main">
                  <Link to={`/title/${book.id}`} className="cf-entry-row__title">
                    {book.title}
                  </Link>
                  <span className="cf-entry-row__sub">
                    {book.bookmarks.length} · {book.pageCount}{' '}
                    {locale === 'ru' ? 'стр.' : 'p.'}
                  </span>
                </div>
                <span />
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => navigate(`/title/${book.id}`)}
                >
                  {t(locale, 'library.openTitle')}
                </Button>
              </div>

              <div className="cf-bookmarks-chips">
                {book.bookmarks.map((page) => (
                  <div key={page} className="cf-bookmark-chip">
                    <button
                      type="button"
                      className="cf-bookmark-chip__jump"
                      style={{ border: 0, background: 'transparent', padding: 0 }}
                      onClick={() => navigate(`/read/${book.id}?page=${page}`)}
                    >
                      {t(locale, 'library.pageProgress', {
                        current: page + 1,
                        total: book.pageCount,
                      })}
                    </button>
                    <button
                      type="button"
                      className="cf-bookmark-chip__remove"
                      aria-label={t(locale, 'reader.bookmarkRemove')}
                      onClick={() => void toggleBookmark(book.id, page)}
                    >
                      <X size={14} aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          );
        })
      )}
    </div>
  );
}
