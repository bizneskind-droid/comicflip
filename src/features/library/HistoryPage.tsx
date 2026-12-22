import { useEffect, useMemo, useRef, type CSSProperties } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Clock } from 'lucide-react';
import {
  buildReadingCalendar,
  computeReadingBreakdown,
  computeReadingStreak,
  type HeatmapIntensity,
} from '../../core/collector';
import type { BookRecord, LocaleId, ReadingHistoryEntry } from '../../core/types';
import { t } from '../../i18n';
import { Button, EmptyState, animateScreenEnter } from '../../design';
import { useLibraryStore } from '../../state/libraryStore';
import './library.css';

export interface HistoryPageProps {
  locale?: LocaleId;
}

const HEATMAP_COLORS: Record<HeatmapIntensity, string> = {
  0: 'var(--surface-elevated)',
  1: 'color-mix(in srgb, var(--accent) 26%, var(--surface-elevated))',
  2: 'color-mix(in srgb, var(--accent) 48%, var(--surface-elevated))',
  3: 'color-mix(in srgb, var(--accent) 72%, var(--surface-elevated))',
  4: 'var(--accent)',
};

const cardStyle: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: '1.25rem 2rem',
  padding: '1.25rem',
  marginBottom: '2rem',
  border: '1px solid var(--line)',
  borderRadius: 'var(--r-card)',
  background: 'var(--surface)',
};

const statsGridStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(2, minmax(110px, 1fr))',
  gap: '1rem 1.5rem',
  flex: '1 1 260px',
  minWidth: 0,
};

const statItemStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '0.2rem',
  minWidth: 0,
};

const statLabelStyle: CSSProperties = {
  fontFamily: 'var(--f-sans)',
  fontSize: '0.75rem',
  color: 'var(--muted)',
  letterSpacing: '0.02em',
};

const statValueStyle: CSSProperties = {
  fontFamily: 'var(--f-mono)',
  fontSize: 'clamp(1.25rem, 1rem + 0.8vw, 1.625rem)',
  fontWeight: 500,
  lineHeight: 1.1,
  color: 'var(--ink)',
  fontVariantNumeric: 'tabular-nums',
};

const heatmapWrapStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '0.625rem',
  flex: '0 1 280px',
  width: '100%',
  maxWidth: '280px',
};

const heatmapHeadStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: '0.5rem',
  fontFamily: 'var(--f-mono)',
  fontSize: '0.7rem',
  color: 'var(--muted)',
  textTransform: 'uppercase',
  letterSpacing: '0.06em',
};

const heatmapGridStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
  gap: '5px',
};

const legendStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '4px',
};

const legendCellStyle: CSSProperties = {
  width: '8px',
  height: '8px',
  borderRadius: '2px',
};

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

function formatDuration(totalMinutes: number, locale: LocaleId): string {
  if (totalMinutes < 60) {
    return `${totalMinutes} ${locale === 'ru' ? 'мин' : 'min'}`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (locale === 'ru') {
    return mins > 0 ? `${hours} ч ${mins} м` : `${hours} ч`;
  }
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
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
  const calendar = useMemo(() => buildReadingCalendar(history, 28), [history]);
  const streak = useMemo(() => computeReadingStreak(history), [history]);
  const breakdown = useMemo(() => computeReadingBreakdown(books), [books]);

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

  const labels =
    locale === 'ru'
      ? {
          streak: 'Серия дней',
          pages: 'Прочитано страниц',
          completed: 'Завершено книг',
          time: 'Время чтения',
          activity: '28 дней',
          daysUnit: 'дн.',
          pageUnit: 'стр.',
          minUnit: 'мин',
        }
      : {
          streak: 'Current streak',
          pages: 'Pages read',
          completed: 'Completed',
          time: 'Reading time',
          activity: '28 days',
          daysUnit: 'd',
          pageUnit: 'p.',
          minUnit: 'min',
        };

  return (
    <div ref={rootRef} className="cf-page">
      <header className="cf-page__header">
        <h1 className="cf-page__heading">{t(locale, 'nav.history')}</h1>
        <p className="cf-page__meta">{String(history.length).padStart(3, '0')}</p>
      </header>

      <section
        style={cardStyle}
        aria-label={locale === 'ru' ? 'Статистика чтения' : 'Reading statistics'}
      >
        <div style={statsGridStyle}>
          <div style={statItemStyle}>
            <span style={statLabelStyle}>{labels.streak}</span>
            <span style={statValueStyle}>
              {streak.currentDays} {labels.daysUnit}
            </span>
          </div>
          <div style={statItemStyle}>
            <span style={statLabelStyle}>{labels.pages}</span>
            <span style={statValueStyle}>{streak.totalPagesRead}</span>
          </div>
          <div style={statItemStyle}>
            <span style={statLabelStyle}>{labels.completed}</span>
            <span style={statValueStyle}>{breakdown.completed}</span>
          </div>
          <div style={statItemStyle}>
            <span style={statLabelStyle}>{labels.time}</span>
            <span style={statValueStyle}>{formatDuration(streak.totalMinutes, locale)}</span>
          </div>
        </div>

        <div style={heatmapWrapStyle}>
          <div style={heatmapHeadStyle}>
            <span>{labels.activity}</span>
            <div style={legendStyle} aria-hidden="true">
              {([0, 1, 2, 3, 4] as const).map((level) => (
                <span
                  key={level}
                  style={{ ...legendCellStyle, background: HEATMAP_COLORS[level] }}
                />
              ))}
            </div>
          </div>
          <div
            style={heatmapGridStyle}
            role="grid"
            aria-label={
              locale === 'ru' ? 'Активность чтения за 28 дней' : '28-day reading activity heatmap'
            }
          >
            {calendar.map((bucket) => {
              const label = `${bucket.dateKey}: ${bucket.pages} ${labels.pageUnit}, ${bucket.minutes} ${labels.minUnit}`;
              return (
                <div
                  key={bucket.dateKey}
                  role="gridcell"
                  title={label}
                  aria-label={label}
                  style={{
                    aspectRatio: '1 / 1',
                    borderRadius: '4px',
                    background: HEATMAP_COLORS[bucket.intensity],
                    border:
                      bucket.intensity === 0 ? '1px solid var(--line)' : '1px solid transparent',
                  }}
                />
              );
            })}
          </div>
        </div>
      </section>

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
