import { useEffect, useRef, useState, type TouchEvent } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { computeProgress } from '../../core/collection';
import type { BookRecord, LocaleId } from '../../core/types';
import { Button, CoverPlate } from '../../design';
import './library.css';

export interface CoverCarouselModalProps {
  open: boolean;
  books: readonly BookRecord[];
  coverUrls: Readonly<Record<string, string>>;
  locale: LocaleId;
  initialIndex?: number;
  onClose: () => void;
  onRead: (book: BookRecord) => void;
}

export function CoverCarouselModal({
  open,
  books,
  coverUrls,
  locale,
  initialIndex = 0,
  onClose,
  onRead,
}: CoverCarouselModalProps) {
  const isRu = locale === 'ru';
  const [index, setIndex] = useState(initialIndex);
  const [backdropFailed, setBackdropFailed] = useState(false);
  const touchStartX = useRef<number | null>(null);

  useEffect(() => {
    if (!open) return;
    setIndex(Math.max(0, Math.min(books.length - 1, initialIndex)));
  }, [open, initialIndex, books.length]);

  useEffect(() => {
    setBackdropFailed(false);
  }, [index, open]);

  useEffect(() => {
    if (!open || books.length === 0) return;

    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        setIndex((prev) => (prev - 1 + books.length) % books.length);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        setIndex((prev) => (prev + 1) % books.length);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
      previousFocus?.focus();
    };
  }, [open, books.length, onClose]);

  if (!open || books.length === 0) return null;

  const safeIndex = Math.max(0, Math.min(books.length - 1, index));
  const current = books[safeIndex];
  if (!current) return null;

  const coverUrl = current.coverKey ? coverUrls[current.coverKey] : undefined;
  const progress = computeProgress(current);

  const goPrev = () => setIndex((prev) => (prev - 1 + books.length) % books.length);
  const goNext = () => setIndex((prev) => (prev + 1) % books.length);

  const handleTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    touchStartX.current = event.touches[0]?.clientX ?? null;
  };

  const handleTouchEnd = (event: TouchEvent<HTMLDivElement>) => {
    const startX = touchStartX.current;
    const endX = event.changedTouches[0]?.clientX;
    touchStartX.current = null;
    if (startX === null || endX === undefined) return;
    const delta = endX - startX;
    if (Math.abs(delta) < 48) return;
    if (delta > 0) goPrev();
    else goNext();
  };

  return (
    <div
      className="cf-carousel"
      role="dialog"
      aria-modal="true"
      aria-label={isRu ? 'Просмотр обложек' : 'Cover carousel'}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      {coverUrl && !backdropFailed ? (
        <div className="cf-carousel__backdrop" aria-hidden="true">
          <img
            src={coverUrl}
            alt=""
            referrerPolicy="no-referrer"
            onError={() => setBackdropFailed(true)}
          />
          <div className="cf-carousel__scrim" />
        </div>
      ) : (
        <div className="cf-carousel__backdrop cf-carousel__backdrop--empty" aria-hidden="true" />
      )}

      <div className="cf-carousel__topbar">
        <span className="cf-carousel__counter">
          {String(safeIndex + 1).padStart(2, '0')} / {String(books.length).padStart(2, '0')}
        </span>
        <button
          type="button"
          className="cf-carousel__icon-btn"
          aria-label={isRu ? 'Закрыть' : 'Close'}
          onClick={onClose}
        >
          <X size={20} aria-hidden="true" />
        </button>
      </div>

      <div className="cf-carousel__stage">
        {books.length > 1 ? (
          <button
            type="button"
            className="cf-carousel__nav-btn cf-carousel__nav-btn--prev"
            aria-label={isRu ? 'Предыдущая обложка' : 'Previous cover'}
            onClick={goPrev}
          >
            <ChevronLeft size={26} aria-hidden="true" />
          </button>
        ) : null}

        <div className="cf-carousel__cover-wrap">
          <CoverPlate
            src={coverUrl}
            alt={current.title}
            format={current.format}
            progress={progress / 100}
            featured
            fallbackTitle={current.title}
            onClick={() => onRead(current)}
          />
        </div>

        {books.length > 1 ? (
          <button
            type="button"
            className="cf-carousel__nav-btn cf-carousel__nav-btn--next"
            aria-label={isRu ? 'Следующая обложка' : 'Next cover'}
            onClick={goNext}
          >
            <ChevronRight size={26} aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <div className="cf-carousel__footer">
        <div className="cf-carousel__info">
          {current.series ? (
            <span className="cf-carousel__series">
              {current.series}
              {current.issue ? ` · #${current.issue}` : ''}
            </span>
          ) : null}
          <h2 className="cf-carousel__title">{current.title}</h2>
          <div className="cf-carousel__meta">
            <span>
              {isRu
                ? `Стр. ${Math.min(current.pageCount, current.currentPage + 1)} / ${current.pageCount}`
                : `Page ${Math.min(current.pageCount, current.currentPage + 1)} / ${current.pageCount}`}
            </span>
            <span>{progress}%</span>
          </div>
          <div className="cf-carousel__progress" aria-hidden="true">
            <div className="cf-carousel__progress-fill" style={{ width: `${progress}%` }} />
          </div>
        </div>

        <Button variant="primary" size="lg" onClick={() => onRead(current)}>
          {isRu ? 'Читать ›' : 'Read ›'}
        </Button>
      </div>
    </div>
  );
}
