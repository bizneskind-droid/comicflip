import { useEffect, useRef, useState } from 'react';
import type { LocaleId, PageCvAnalysis, PageTranslationResult } from '../../core/types';
import { TranslationOverlay } from './TranslationOverlay';

const LOAD_RADIUS = 4;
const DEFAULT_ASPECT_RATIO = 0.69;

export interface WebtoonViewProps {
  pageCount: number;
  currentPage: number;
  pageUrls: Record<number, string>;
  pageRatios: Record<number, number>;
  cvByPage: Record<number, PageCvAnalysis>;
  translationsByPage: Record<number, PageTranslationResult>;
  aiOverlayEnabled: boolean;
  peekingOriginal: boolean;
  locale: LocaleId;
  onVisiblePageChange: (page: number) => void;
  onEnsurePageUrl: (page: number) => void;
  onEvictDistant: (center: number, keepRadius?: number) => void;
  onImageLoaded: (page: number, img: HTMLImageElement) => void;
  onUpdateTranslationItem: (page: number, itemId: number, translation: string, itemIndex?: number) => void | Promise<void>;
  onAddGlossaryTerm: (source: string, target: string) => void | Promise<void>;
}

interface WebtoonSlotProps {
  page: number;
  active: boolean;
  ratio: number;
  url: string | undefined;
  cvAnalysis: PageCvAnalysis | undefined;
  translation: PageTranslationResult | undefined;
  aiOverlayEnabled: boolean;
  peekingOriginal: boolean;
  locale: LocaleId;
  onImageLoaded: (page: number, img: HTMLImageElement) => void;
  onUpdateTranslationItem: (page: number, itemId: number, translation: string, itemIndex?: number) => void | Promise<void>;
  onAddGlossaryTerm: (source: string, target: string) => void | Promise<void>;
  registerSlot: (page: number, el: HTMLDivElement | null) => void;
}

function WebtoonSlot({
  page,
  active,
  ratio,
  url,
  cvAnalysis,
  translation,
  aiOverlayEnabled,
  peekingOriginal,
  locale,
  onImageLoaded,
  onUpdateTranslationItem,
  onAddGlossaryTerm,
  registerSlot,
}: WebtoonSlotProps) {
  const [imgEl, setImgEl] = useState<HTMLImageElement | null>(null);

  return (
    <div
      ref={(el) => registerSlot(page, el)}
      className="cf-webtoon-slot"
      data-page-index={page}
      style={{ aspectRatio: `${ratio}` }}
    >
      {active && url ? (
        <>
          <img
            ref={setImgEl}
            src={url}
            alt={`Page ${page + 1}`}
            loading="eager"
            decoding="async"
            draggable={false}
            onLoad={(e) => {
              const img = e.currentTarget;
              setImgEl(img);
              onImageLoaded(page, img);
            }}
          />
          <TranslationOverlay
            page={page}
            translation={translation}
            cvAnalysis={cvAnalysis}
            imageElement={imgEl}
            visible={aiOverlayEnabled && !peekingOriginal}
            locale={locale}
            onUpdateItem={onUpdateTranslationItem}
            onAddGlossaryTerm={onAddGlossaryTerm}
          />
        </>
      ) : (
        <div className="cf-webtoon-skeleton">{String(page + 1).padStart(3, '0')}</div>
      )}
    </div>
  );
}

export function WebtoonView({
  pageCount,
  currentPage,
  pageUrls,
  pageRatios,
  cvByPage,
  translationsByPage,
  aiOverlayEnabled,
  peekingOriginal,
  locale,
  onVisiblePageChange,
  onEnsurePageUrl,
  onEvictDistant,
  onImageLoaded,
  onUpdateTranslationItem,
  onAddGlossaryTerm,
}: WebtoonViewProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const slotRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const selfReportedPageRef = useRef<number>(currentPage);
  const [anchorPage, setAnchorPage] = useState(currentPage);

  // Sync external page jumps (scrubber, navigator, keyboard) into scroll position.
  useEffect(() => {
    setAnchorPage(currentPage);
    if (currentPage === selfReportedPageRef.current) return;
    selfReportedPageRef.current = currentPage;
    const slot = slotRefs.current.get(currentPage);
    if (slot) {
      slot.scrollIntoView({ behavior: 'auto', block: 'start' });
    }
  }, [currentPage]);

  // Ensure ±4 window is loaded and evict far URLs.
  useEffect(() => {
    const start = Math.max(0, anchorPage - LOAD_RADIUS);
    const end = Math.min(pageCount - 1, anchorPage + LOAD_RADIUS);
    for (let i = start; i <= end; i++) {
      if (!pageUrls[i]) onEnsurePageUrl(i);
    }
    onEvictDistant(anchorPage, LOAD_RADIUS + 2);
  }, [anchorPage, pageCount, pageUrls, onEnsurePageUrl, onEvictDistant]);

  // Observe visible page slots to track reading position.
  useEffect(() => {
    const root = scrollRef.current;
    if (!root || typeof IntersectionObserver === 'undefined') return;

    const ratios = new Map<number, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const idx = Number((entry.target as HTMLElement).dataset.pageIndex);
          if (!Number.isInteger(idx)) continue;
          if (entry.isIntersecting) ratios.set(idx, entry.intersectionRatio);
          else ratios.delete(idx);
        }
        let bestPage = -1;
        let bestRatio = 0;
        for (const [page, r] of ratios.entries()) {
          if (r > bestRatio) {
            bestRatio = r;
            bestPage = page;
          }
        }
        if (bestPage >= 0 && bestPage !== selfReportedPageRef.current) {
          selfReportedPageRef.current = bestPage;
          setAnchorPage(bestPage);
          onVisiblePageChange(bestPage);
        }
      },
      { root, threshold: [0.15, 0.35, 0.55, 0.75] },
    );

    for (const el of slotRefs.current.values()) observer.observe(el);
    return () => observer.disconnect();
  }, [pageCount, onVisiblePageChange]);

  const registerSlot = (page: number, el: HTMLDivElement | null): void => {
    if (el) slotRefs.current.set(page, el);
    else slotRefs.current.delete(page);
  };

  return (
    <div ref={scrollRef} className="cf-webtoon-scroll">
      <div className="cf-webtoon-column">
        {Array.from({ length: pageCount }, (_, page) => {
          const active = Math.abs(page - anchorPage) <= LOAD_RADIUS;
          const ratio = pageRatios[page] ?? DEFAULT_ASPECT_RATIO;
          return (
            <WebtoonSlot
              key={page}
              page={page}
              active={active}
              ratio={ratio}
              url={pageUrls[page]}
              cvAnalysis={cvByPage[page]}
              translation={translationsByPage[page]}
              aiOverlayEnabled={aiOverlayEnabled}
              peekingOriginal={peekingOriginal}
              locale={locale}
              onImageLoaded={onImageLoaded}
              onUpdateTranslationItem={onUpdateTranslationItem}
              onAddGlossaryTerm={onAddGlossaryTerm}
              registerSlot={registerSlot}
            />
          );
        })}
      </div>
    </div>
  );
}
