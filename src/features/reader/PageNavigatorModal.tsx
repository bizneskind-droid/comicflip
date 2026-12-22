import { Bookmark, ChevronLeft, ChevronRight, Languages, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { LocaleId } from '../../core/types';
import { t } from '../../i18n';
import { blobStorage } from '../../platform/storage';

const CHUNK_SIZE = 18;

export interface PageNavigatorModalProps {
  open: boolean;
  bookId: string;
  pageCount: number;
  currentPage: number;
  bookmarks: number[];
  translatedPages: number[];
  locale: LocaleId;
  onSelectPage: (page: number) => void;
  onClose: () => void;
}

function formatNum(page: number): string {
  return String(page + 1).padStart(3, '0');
}

export function PageNavigatorModal({
  open,
  bookId,
  pageCount,
  currentPage,
  bookmarks,
  translatedPages,
  locale,
  onSelectPage,
  onClose,
}: PageNavigatorModalProps) {
  const totalChunks = Math.max(1, Math.ceil(pageCount / CHUNK_SIZE));
  const [chunk, setChunk] = useState(() => Math.floor(currentPage / CHUNK_SIZE));
  const [thumbs, setThumbs] = useState<Record<number, string>>({});

  useEffect(() => {
    if (open) setChunk(Math.floor(currentPage / CHUNK_SIZE));
  }, [open, currentPage]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const created: string[] = [];
    const start = chunk * CHUNK_SIZE;
    const end = Math.min(pageCount, start + CHUNK_SIZE);

    setThumbs({});

    void (async () => {
      for (let i = start; i < end; i++) {
        const blob = await blobStorage.getPageBlob(bookId, i).catch(() => null);
        if (cancelled) break;
        if (!blob) continue;
        const url = URL.createObjectURL(blob);
        created.push(url);
        setThumbs((prev) => ({ ...prev, [i]: url }));
      }
    })();

    return () => {
      cancelled = true;
      for (const url of created) URL.revokeObjectURL(url);
    };
  }, [open, bookId, chunk, pageCount]);

  if (!open) return null;

  const start = chunk * CHUNK_SIZE;
  const end = Math.min(pageCount, start + CHUNK_SIZE);
  const bookmarkSet = new Set(bookmarks);
  const translatedSet = new Set(translatedPages);
  const pages = Array.from({ length: Math.max(0, end - start) }, (_, idx) => start + idx);

  return (
    <div
      className="cf-nav-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t(locale, 'reader.navigator')}
      onClick={onClose}
    >
      <div className="cf-nav-modal" onClick={(e) => e.stopPropagation()}>
        <div className="cf-nav-modal-head">
          <h2 className="cf-nav-modal-title">{t(locale, 'reader.navigator')}</h2>
          <button
            type="button"
            className="cf-hud-btn cf-hud-btn--icon"
            aria-label={t(locale, 'common.close')}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        <div className="cf-nav-grid">
          {pages.map((page) => {
            const isCurrent = page === currentPage;
            const isBookmarked = bookmarkSet.has(page);
            const isTranslated = translatedSet.has(page);
            const url = thumbs[page];
            return (
              <button
                key={page}
                type="button"
                className={`cf-nav-thumb${isCurrent ? ' cf-nav-thumb--current' : ''}`}
                aria-current={isCurrent ? 'page' : undefined}
                onClick={() => {
                  onSelectPage(page);
                  onClose();
                }}
              >
                <div className="cf-nav-thumb-img-wrap">
                  {url ? (
                    <img src={url} alt={formatNum(page)} loading="lazy" />
                  ) : null}
                  {(isBookmarked || isTranslated) && (
                    <span className="cf-nav-thumb-badges">
                      {isTranslated && (
                        <span className="cf-nav-badge" aria-label={t(locale, 'reader.showTranslation')}>
                          <Languages size={11} />
                        </span>
                      )}
                      {isBookmarked && (
                        <span
                          className="cf-nav-badge cf-nav-badge--bookmark"
                          aria-label={t(locale, 'reader.bookmarkRemove')}
                        >
                          <Bookmark size={11} fill="currentColor" />
                        </span>
                      )}
                    </span>
                  )}
                </div>
                <span className="cf-nav-thumb-num">{formatNum(page)}</span>
              </button>
            );
          })}
        </div>

        <div className="cf-nav-modal-foot">
          <button
            type="button"
            className="cf-hud-btn cf-hud-btn--icon"
            aria-label={t(locale, 'common.back')}
            disabled={chunk <= 0}
            onClick={() => setChunk((c) => Math.max(0, c - 1))}
          >
            <ChevronLeft size={16} />
          </button>
          <span className="cf-nav-range">
            {pageCount === 0 ? '0 / 0' : `${start + 1}–${end} / ${pageCount}`}
          </span>
          <button
            type="button"
            className="cf-hud-btn cf-hud-btn--icon"
            aria-label="Next"
            disabled={chunk >= totalChunks - 1}
            onClick={() => setChunk((c) => Math.min(totalChunks - 1, c + 1))}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>
    </div>
  );
}
