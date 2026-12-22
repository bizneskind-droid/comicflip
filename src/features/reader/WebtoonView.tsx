import { useEffect, useRef, useState } from 'react';
import type {
  LocaleId,
  PageCvAnalysis,
  PageTranslationResult,
  UpscaleQuality,
} from '../../core/types';
import type { UpscaleService } from '../../engines/upscale';
import type { UpscaleStatus } from './SinglePageView';
import { TranslationOverlay } from './TranslationOverlay';

const LOAD_RADIUS = 4;
const DEFAULT_ASPECT_RATIO = 0.69;

export interface WebtoonViewProps {
  bookId: string;
  pageCount: number;
  currentPage: number;
  pageUrls: Record<number, string>;
  pageRatios: Record<number, number>;
  cvByPage: Record<number, PageCvAnalysis>;
  translationsByPage: Record<number, PageTranslationResult>;
  upscaleQuality: UpscaleQuality;
  upscaleService: UpscaleService;
  aiOverlayEnabled: boolean;
  peekingOriginal: boolean;
  locale: LocaleId;
  onVisiblePageChange: (page: number) => void;
  onEnsurePageUrl: (page: number) => void;
  onEvictDistant: (center: number, keepRadius?: number) => void;
  onImageLoaded: (page: number, img: HTMLImageElement) => void;
  onUpscaleStatusChange?: (page: number, status: UpscaleStatus) => void;
  onUpdateTranslationItem: (page: number, itemId: number, translation: string, itemIndex?: number) => void | Promise<void>;
  onAddGlossaryTerm: (source: string, target: string) => void | Promise<void>;
}

interface WebtoonSlotProps {
  bookId: string;
  page: number;
  active: boolean;
  ratio: number;
  url: string | undefined;
  cvAnalysis: PageCvAnalysis | undefined;
  translation: PageTranslationResult | undefined;
  upscaleQuality: UpscaleQuality;
  upscaleService: UpscaleService;
  aiOverlayEnabled: boolean;
  peekingOriginal: boolean;
  locale: LocaleId;
  onImageLoaded: (page: number, img: HTMLImageElement) => void;
  onUpscaleStatusChange?: (page: number, status: UpscaleStatus) => void;
  onUpdateTranslationItem: (page: number, itemId: number, translation: string, itemIndex?: number) => void | Promise<void>;
  onAddGlossaryTerm: (source: string, target: string) => void | Promise<void>;
  registerSlot: (page: number, el: HTMLDivElement | null) => void;
}

function WebtoonSlot({
  bookId,
  page,
  active,
  ratio,
  url,
  cvAnalysis,
  translation,
  upscaleQuality,
  upscaleService,
  aiOverlayEnabled,
  peekingOriginal,
  locale,
  onImageLoaded,
  onUpscaleStatusChange,
  onUpdateTranslationItem,
  onAddGlossaryTerm,
  registerSlot,
}: WebtoonSlotProps) {
  const [imgEl, setImgEl] = useState<HTMLImageElement | null>(null);
  const [loadVersion, setLoadVersion] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hasUpscale, setHasUpscale] = useState(false);

  useEffect(() => {
    setHasUpscale(false);
    if (!active || !url || upscaleQuality === 'off' || peekingOriginal) {
      if (active) {
        onUpscaleStatusChange?.(page, { state: 'idle', quality: upscaleQuality });
      }
      return;
    }
    if (!imgEl || !imgEl.complete || imgEl.naturalWidth <= 0) {
      return;
    }

    const controller = new AbortController();
    onUpscaleStatusChange?.(page, { state: 'working', progress: 0, quality: upscaleQuality });
    void (async () => {
      try {
        const result = await upscaleService.enhancePage({
          bookId,
          pageIndex: page,
          image: imgEl,
          quality: upscaleQuality,
          signal: controller.signal,
          onProgress: (fraction) => {
            if (!controller.signal.aborted) {
              onUpscaleStatusChange?.(page, {
                state: 'working',
                progress: fraction,
                quality: upscaleQuality,
              });
            }
          },
        });
        if (controller.signal.aborted || !result.canvas || !canvasRef.current) {
          if (!controller.signal.aborted) {
            onUpscaleStatusChange?.(page, { state: 'idle', quality: upscaleQuality });
          }
          return;
        }
        const target = canvasRef.current;
        target.width = result.canvas.width;
        target.height = result.canvas.height;
        const ctx = target.getContext('2d');
        if (!ctx) {
          onUpscaleStatusChange?.(page, { state: 'idle', quality: upscaleQuality });
          return;
        }
        ctx.clearRect(0, 0, target.width, target.height);
        ctx.drawImage(result.canvas, 0, 0);
        setHasUpscale(true);
        onUpscaleStatusChange?.(page, {
          state: result.fallbackReason ? 'fallback' : 'ready',
          quality: upscaleQuality,
          fallbackReason: result.fallbackReason,
        });
      } catch {
        if (!controller.signal.aborted) {
          setHasUpscale(false);
          onUpscaleStatusChange?.(page, { state: 'idle', quality: upscaleQuality });
        }
      }
    })();

    return () => {
      controller.abort();
    };
  }, [
    bookId,
    page,
    active,
    url,
    imgEl,
    loadVersion,
    upscaleQuality,
    upscaleService,
    peekingOriginal,
    onUpscaleStatusChange,
  ]);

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
              setLoadVersion((v) => v + 1);
              onImageLoaded(page, img);
            }}
          />
          <canvas
            ref={canvasRef}
            className="cf-page-upscale-canvas"
            style={{ opacity: hasUpscale && upscaleQuality !== 'off' && !peekingOriginal ? 1 : 0 }}
            aria-hidden="true"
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
  bookId,
  pageCount,
  currentPage,
  pageUrls,
  pageRatios,
  cvByPage,
  translationsByPage,
  upscaleQuality,
  upscaleService,
  aiOverlayEnabled,
  peekingOriginal,
  locale,
  onVisiblePageChange,
  onEnsurePageUrl,
  onEvictDistant,
  onImageLoaded,
  onUpscaleStatusChange,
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
              bookId={bookId}
              page={page}
              active={active}
              ratio={ratio}
              url={pageUrls[page]}
              cvAnalysis={cvByPage[page]}
              translation={translationsByPage[page]}
              upscaleQuality={upscaleQuality}
              upscaleService={upscaleService}
              aiOverlayEnabled={aiOverlayEnabled}
              peekingOriginal={peekingOriginal}
              locale={locale}
              onImageLoaded={onImageLoaded}
              onUpscaleStatusChange={onUpscaleStatusChange}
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
