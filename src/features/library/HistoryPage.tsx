import { useEffect, useMemo, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Clock } from 'lucide-react';
import type { BookRecord, LocaleId, ReadingHistoryEntry } from '../../core/types';
import { t } from '../../i18n';
import { Button, EmptyState, animateScreenEnter } from '../../design';
import { useLibraryStore } from '../../state/libraryStore';
import './library.css';

export interface HistoryPageProps {
  locale?: LocaleId;
}

function formatDayLabel(timestamp: number, locale: LocaleId): string {
  return new Intl.DateTimeFormat(locale === 'ru' ? 'ru-RU' : 'en-US', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(timestamp));
}

function formatTimeLabel(timestamp: number, locale: LocaleId): string {
  return new Intl.DateTimeFormat(locale === 'ru' ? 'ru-RU' : 'en-US', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(timestamp));
}

export function HistoryPage({ locale = 'ru' }: HistoryPageProps) {
  const navigate = useNavigate();
  const rootRef = useRef<HTMLDivElement>(null);

  const books = useLibraryStore((s) => s.books);
  const history = useLibraryStore((s) => s.history);
  const loaded = useLibraryStore((s) => s.loaded);
  const coverUrls = useLibraryStore((s) => s.coverUrls);
  const loadLibrary = useLibraryStore((s) => s.loadLibrary);

  useEffect(() => {
    if (!loaded) {
      void loadLibrary();
    }
  }, [loaded, loadLibrary]);

  useEffect(() => {
    if (!rootRef.current) return;
    return animateScreenEnter(rootRef.current, rootRef.current);
  }, []);

  const bookMap = useMemo(() => new Map<string, BookRecord>(books.map((b) => [b.id, b])), [books]);

  const groups = useMemo(() => {
    const byDay = new Map<string, Array<{ entry: ReadingHistoryEntry; book: BookRecord }>>();
    for (const entry of history) {
      const book = bookMap.get(entry.bookId);
      if (!book) continue;
      const day = formatDayLabel(entry.timestamp, locale);
      const list = byDay.get(day);
      if (list) {
        list.push({ entry, book });
      } else {
        byDay.set(day, [{ entry, book }]);
      }
    }
    return [...byDay.entries()];
  }, [history, bookMap, locale]);

  return (
    <div ref={rootRef} className="cf-page">
      <header className="cf-page__header">
        <h1 className="cf-page__heading">{t(locale, 'nav.history')}</h1>
        <p className="cf-page__meta">{String(history.length).padStart(3, '0')}</p>
      </header>

      {groups.length === 0 ? (
        <EmptyState
          icon={<Clock size={28} />}
          title={t(locale, 'common.none')}
          description={t(locale, 'library.emptyDescription')}
          action={
            <Button variant="secondary" onClick={() => navigate('/')}>
              {t(locale, 'nav.desk')}
            </Button>
          }
        />
      ) : (
        groups.map(([day, items]) => (
          <section key={day} className="cf-timeline-group">
            <h2 className="cf-timeline-group__label">{day}</h2>
            {items.map(({ entry, book }, idx) => {
              const coverUrl = book.coverKey ? coverUrls[book.coverKey] : undefined;
              return (
                <div key={`${entry.bookId}-${entry.timestamp}-${idx}`} className="cf-entry-row">
                  <Link to={`/title/${book.id}`} className="cf-entry-row__thumb">
                    {coverUrl ? <img src={coverUrl} alt={book.title} loading="lazy" /> : null}
                  </Link>
                  <div className="cf-entry-row__main">
                    <Link to={`/title/${book.id}`} className="cf-entry-row__title">
                      {book.title}
                    </Link>
                    <span className="cf-entry-row__sub">
                      {t(locale, 'library.pageProgress', {
                        current: entry.page + 1,
                        total: book.pageCount,
                      })}
                    </span>
                  </div>
                  <span className="cf-entry-row__sub cf-entry-row__extra">
                    {formatTimeLabel(entry.timestamp, locale)}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    iconRight={<ArrowRight size={14} aria-hidden="true" />}
                    onClick={() => navigate(`/read/${book.id}?page=${entry.page}`)}
                  >
                    {t(locale, 'title.readNow')}
                  </Button>
                </div>
              );
            })}
          </section>
        ))
      )}
    </div>
  );
}
