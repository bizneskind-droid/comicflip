import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import type {
  LocaleId,
  PageCvAnalysis,
  PageTranslationResult,
  ReadingDirection,
  UpscaleQuality,
} from '../../core/types';
import type { UpscaleService } from '../../engines/upscale';
import { TranslationOverlay } from './TranslationOverlay';

export interface SinglePageViewProps {
  bookId: string;
  currentPage: number;
  pageCount: number;
  spread: boolean;
  direction: ReadingDirection;
  zoom: number;
  upscaleQuality: UpscaleQuality;
  upscaleService: UpscaleService;
  aiOverlayEnabled: boolean;
  peekingOriginal: boolean;
  locale: LocaleId;
  pageUrls: Record<number, string>;
  cvByPage: Record<number, PageCvAnalysis>;
  translationsByPage: Record<number, PageTranslationResult>;
  onZoomChange: (zoom: number) => void;
  onImageLoaded: (page: number, img: HTMLImageElement) => void;
  onUpdateTranslationItem: (page: number, itemId: number, translation: string, itemIndex?: number) => void | Promise<void>;
  onAddGlossaryTerm: (source: string, target: string) => void | Promise<void>;
}

interface PageFrameProps {
  bookId: string;
  page: number;
  url: string | undefined;
  upscaleQuality: UpscaleQuality;
  upscaleService: UpscaleService;
  aiOverlayEnabled: boolean;
  peekingOriginal: boolean;
  locale: LocaleId;
  cvAnalysis: PageCvAnalysis | undefined;
  translation: PageTranslationResult | undefined;
  onImageLoaded: (page: number, img: HTMLImageElement) => void;
  onUpdateTranslationItem: (page: number, itemId: number, translation: string, itemIndex?: number) => void | Promise<void>;
  onAddGlossaryTerm: (source: string, target: string) => void | Promise<void>;
}

function PageFrame({
  bookId,
  page,
  url,
  upscaleQuality,
  upscaleService,
  aiOverlayEnabled,
  peekingOriginal,
  locale,
  cvAnalysis,
  translation,
  onImageLoaded,
  onUpdateTranslationItem,
  onAddGlossaryTerm,
}: PageFrameProps) {
  const [imgEl, setImgEl] = useState<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hasUpscale, setHasUpscale] = useState(false);

  useEffect(() => {
    setHasUpscale(false);
    if (!imgEl || upscaleQuality === 'off' || peekingOriginal) return;
    if (!imgEl.complete || !imgEl.naturalWidth) return;

    const controller = new AbortController();
    void (async () => {
      try {
        const result = await upscaleService.enhancePage({
          bookId,
          pageIndex: page,
          image: imgEl,
          quality: upscaleQuality,
          signal: controller.signal,
        });
        if (controller.signal.aborted || !result.canvas || !canvasRef.current) return;
        const target = canvasRef.current;
        target.width = result.canvas.width;
        target.height = result.canvas.height;
        const ctx = target.getContext('2d');
        if (!ctx) return;
        ctx.clearRect(0, 0, target.width, target.height);
        ctx.drawImage(result.canvas, 0, 0);
        setHasUpscale(true);
      } catch {
        if (!controller.signal.aborted) setHasUpscale(false);
      }
    })();

    return () => {
      controller.abort();
    };
  }, [bookId, page, imgEl, upscaleQuality, upscaleService, peekingOriginal]);

  if (!url) {
    return (
      <div className="cf-page-frame">
        <div className="cf-page-placeholder">{String(page + 1).padStart(3, '0')}</div>
      </div>
    );
  }

  return (
    <div className="cf-page-frame">
      <img
        ref={setImgEl}
        className="cf-page-img"
        src={url}
        alt={`Page ${page + 1}`}
        draggable={false}
        onLoad={(e) => {
          const img = e.currentTarget;
          setImgEl(img);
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
    </div>
  );
}

export function SinglePageView({
  bookId,
  currentPage,
  pageCount,
  spread,
  direction,
  zoom,
  upscaleQuality,
  upscaleService,
  aiOverlayEnabled,
  peekingOriginal,
  locale,
  pageUrls,
  cvByPage,
  translationsByPage,
  onZoomChange,
  onImageLoaded,
  onUpdateTranslationItem,
  onAddGlossaryTerm,
}: SinglePageViewProps) {
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const panDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    baseX: number;
    baseY: number;
  } | null>(null);
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchBaseRef = useRef<{ distance: number; zoom: number } | null>(null);

  useEffect(() => {
    if (zoom <= 1) setPan({ x: 0, y: 0 });
  }, [zoom, currentPage]);

  const pages = useMemo<number[]>(() => {
    if (!spread) return [currentPage];
    const next = currentPage + 1;
    if (next >= pageCount) return [currentPage];
    return direction === 'rtl' ? [next, currentPage] : [currentPage, next];
  }, [spread, currentPage, pageCount, direction]);

  const handleWheel = (e: ReactWheelEvent<HTMLDivElement>): void => {
    if (!e.ctrlKey && !e.metaKey && zoom <= 1) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.25 : -0.25;
    onZoomChange(Math.max(1, Math.min(4, zoom + delta)));
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointersRef.current.size === 2) {
      const [a, b] = [...pointersRef.current.values()];
      if (a && b) {
        pinchBaseRef.current = {
          distance: Math.hypot(b.x - a.x, b.y - a.y),
          zoom,
        };
      }
      panDragRef.current = null;
      return;
    }
    if (zoom > 1 && e.isPrimary) {
      panDragRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        baseX: pan.x,
        baseY: pan.y,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
    }
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    if (pointersRef.current.size === 2 && pinchBaseRef.current) {
      const [a, b] = [...pointersRef.current.values()];
      if (a && b && pinchBaseRef.current.distance > 0) {
        const dist = Math.hypot(b.x - a.x, b.y - a.y);
        onZoomChange(Math.max(1, Math.min(4, pinchBaseRef.current.zoom * (dist / pinchBaseRef.current.distance))));
      }
      return;
    }
    const drag = panDragRef.current;
    if (drag && drag.pointerId === e.pointerId && zoom > 1) {
      setPan({
        x: drag.baseX + (e.clientX - drag.startX),
        y: drag.baseY + (e.clientY - drag.startY),
      });
    }
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>): void => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) pinchBaseRef.current = null;
    if (panDragRef.current?.pointerId === e.pointerId) {
      panDragRef.current = null;
    }
  };

  return (
    <div
      className="cf-single-viewport"
      onWheel={handleWheel}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      <div
        className={`cf-single-transform${spread && pages.length === 2 ? ' cf-single-transform--spread' : ''}`}
        style={{
          transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
        }}
      >
        {pages.map((p) => (
          <PageFrame
            key={p}
            bookId={bookId}
            page={p}
            url={pageUrls[p]}
            upscaleQuality={upscaleQuality}
            upscaleService={upscaleService}
            aiOverlayEnabled={aiOverlayEnabled}
            peekingOriginal={peekingOriginal}
            locale={locale}
            cvAnalysis={cvByPage[p]}
            translation={translationsByPage[p]}
            onImageLoaded={onImageLoaded}
            onUpdateTranslationItem={onUpdateTranslationItem}
            onAddGlossaryTerm={onAddGlossaryTerm}
          />
        ))}
      </div>
    </div>
  );
}
