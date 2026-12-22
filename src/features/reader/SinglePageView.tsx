import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import type {
  DetectedBubble,
  LocaleId,
  NormRect,
  PageCvAnalysis,
  PageTranslationResult,
  ReadingDirection,
  UpscaleQuality,
} from '../../core/types';
import type { UpscaleService } from '../../engines/upscale';
import type { BubbleShape, FitMode, LetteringStyle } from '../../state/readerStore';
import { TranslationOverlay } from './TranslationOverlay';

export type UpscaleStatusState = 'idle' | 'working' | 'ready' | 'fallback';

export interface UpscaleStatus {
  state: UpscaleStatusState;
  progress?: number;
  quality: UpscaleQuality;
  fallbackReason?: string;
}

export interface SinglePageViewProps {
  bookId: string;
  currentPage: number;
  pageCount: number;
  spread: boolean;
  direction: ReadingDirection;
  zoom: number;
  fitMode?: FitMode;
  focusRect?: NormRect | null;
  focusKind?: 'panel' | 'bubble' | null;
  editingBubbles?: boolean;
  activeBubbleIndex?: number;
  letteringStyle?: LetteringStyle;
  bubbleShape?: BubbleShape;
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
  onActiveImageChange?: (page: number, img: HTMLImageElement | null) => void;
  onSelectBubbleIndex?: (index: number) => void;
  onUpscaleStatusChange?: (page: number, status: UpscaleStatus) => void;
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
  letteringStyle?: LetteringStyle;
  bubbleShape?: BubbleShape;
  focusRect?: NormRect | null;
  focusKind?: 'panel' | 'bubble' | null;
  editingBubbles?: boolean;
  activeBubbleIndex?: number;
  bubbleRegions?: DetectedBubble[];
  cvAnalysis: PageCvAnalysis | undefined;
  translation: PageTranslationResult | undefined;
  onImageLoaded: (page: number, img: HTMLImageElement) => void;
  onActiveImageChange?: (page: number, img: HTMLImageElement | null) => void;
  onSelectBubbleIndex?: (index: number) => void;
  onUpscaleStatusChange?: (page: number, status: UpscaleStatus) => void;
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
  letteringStyle,
  bubbleShape,
  focusRect,
  focusKind,
  editingBubbles,
  activeBubbleIndex,
  bubbleRegions,
  cvAnalysis,
  translation,
  onImageLoaded,
  onActiveImageChange,
  onSelectBubbleIndex,
  onUpscaleStatusChange,
  onUpdateTranslationItem,
  onAddGlossaryTerm,
}: PageFrameProps) {
  const [imgEl, setImgEl] = useState<HTMLImageElement | null>(null);
  const [loadVersion, setLoadVersion] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hasUpscale, setHasUpscale] = useState(false);
  const onActiveImageChangeRef = useRef(onActiveImageChange);
  onActiveImageChangeRef.current = onActiveImageChange;
  const handleImgRef = useCallback(
    (el: HTMLImageElement | null) => {
      setImgEl(el);
      onActiveImageChangeRef.current?.(page, el);
    },
    [page],
  );

  useEffect(() => {
    setHasUpscale(false);
    if (!url || upscaleQuality === 'off' || peekingOriginal) {
      onUpscaleStatusChange?.(page, { state: 'idle', quality: upscaleQuality });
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
    url,
    imgEl,
    loadVersion,
    upscaleQuality,
    upscaleService,
    peekingOriginal,
    onUpscaleStatusChange,
  ]);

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
        ref={handleImgRef}
        className="cf-page-img"
        src={url}
        alt={`Page ${page + 1}`}
        draggable={false}
        onLoad={(e) => {
          const img = e.currentTarget;
          setImgEl(img);
          onActiveImageChange?.(page, img);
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
      {editingBubbles && bubbleRegions && bubbleRegions.length > 0 && (
        <div className="cf-region-layer">
          {bubbleRegions.map((b, idx) => (
            <button
              key={`${b.id}-${idx}`}
              type="button"
              className={`cf-region-box${idx === activeBubbleIndex ? ' cf-region-box--active' : ''}`}
              style={{
                left: `${(b.x * 100).toFixed(3)}%`,
                top: `${(b.y * 100).toFixed(3)}%`,
                width: `${(b.w * 100).toFixed(3)}%`,
                height: `${(b.h * 100).toFixed(3)}%`,
              }}
              aria-label={`Bubble ${idx + 1}`}
              onClick={(e) => {
                e.stopPropagation();
                onSelectBubbleIndex?.(idx);
              }}
            >
              <span className="cf-region-num">{idx + 1}</span>
            </button>
          ))}
        </div>
      )}
      {focusRect && !editingBubbles && (
        <div
          className={`cf-focus-outline cf-focus-outline--${focusKind ?? 'bubble'}`}
          aria-hidden="true"
          style={{
            left: `${(focusRect.x * 100).toFixed(3)}%`,
            top: `${(focusRect.y * 100).toFixed(3)}%`,
            width: `${(focusRect.w * 100).toFixed(3)}%`,
            height: `${(focusRect.h * 100).toFixed(3)}%`,
          }}
        />
      )}
      <TranslationOverlay
        page={page}
        translation={translation}
        cvAnalysis={cvAnalysis}
        imageElement={imgEl}
        visible={aiOverlayEnabled && !peekingOriginal}
        locale={locale}
        letteringStyle={letteringStyle}
        bubbleShape={bubbleShape}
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
  fitMode = 'contain',
  focusRect = null,
  focusKind = null,
  editingBubbles = false,
  activeBubbleIndex = 0,
  letteringStyle,
  bubbleShape,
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
  onActiveImageChange,
  onSelectBubbleIndex,
  onUpscaleStatusChange,
  onUpdateTranslationItem,
  onAddGlossaryTerm,
}: SinglePageViewProps) {
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [frameSize, setFrameSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const activeImgRef = useRef<HTMLImageElement | null>(null);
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

  useEffect(() => {
    const syncSize = (): void => {
      const img = activeImgRef.current;
      if (img && img.clientWidth > 0 && img.clientHeight > 0) {
        setFrameSize({ w: img.clientWidth, h: img.clientHeight });
      }
    };
    syncSize();
    window.addEventListener('resize', syncSize);
    return () => window.removeEventListener('resize', syncSize);
  }, [currentPage, focusRect, fitMode]);

  const pages = useMemo<number[]>(() => {
    if (!spread) return [currentPage];
    const next = currentPage + 1;
    if (next >= pageCount) return [currentPage];
    return direction === 'rtl' ? [next, currentPage] : [currentPage, next];
  }, [spread, currentPage, pageCount, direction]);

  const focusTransform = useMemo(() => {
    if (!focusRect || zoom > 1 || frameSize.w <= 0 || frameSize.h <= 0) return null;
    const scale = Math.max(
      1.15,
      Math.min(
        focusKind === 'bubble' ? 3.2 : 2.6,
        Math.min(0.84 / Math.max(0.08, focusRect.w), 0.72 / Math.max(0.08, focusRect.h)),
      ),
    );
    const cx = focusRect.x + focusRect.w / 2 - 0.5;
    const cy = focusRect.y + focusRect.h / 2 - 0.5;
    const tx = -cx * frameSize.w * scale;
    const ty = -cy * frameSize.h * scale;
    return `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`;
  }, [focusRect, focusKind, zoom, frameSize.w, frameSize.h]);

  const isWidthFit = fitMode === 'width' && !spread && !focusRect;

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
      className={`cf-single-viewport${isWidthFit ? ' cf-single-viewport--width' : ''}`}
      onWheel={handleWheel}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      <div
        className={`cf-single-transform${spread && pages.length === 2 ? ' cf-single-transform--spread' : ''}${focusTransform ? ' cf-single-transform--focus' : ''}${isWidthFit ? ' cf-single-transform--width' : ''}`}
        style={{
          transform: focusTransform ?? `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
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
            letteringStyle={letteringStyle}
            bubbleShape={bubbleShape}
            focusRect={p === currentPage ? focusRect : null}
            focusKind={focusKind}
            editingBubbles={p === currentPage && editingBubbles}
            activeBubbleIndex={activeBubbleIndex}
            bubbleRegions={p === currentPage ? cvByPage[p]?.bubbles : undefined}
            cvAnalysis={cvByPage[p]}
            translation={translationsByPage[p]}
            onImageLoaded={(loadedPage, img) => {
              if (loadedPage === currentPage && img.clientWidth > 0 && img.clientHeight > 0) {
                setFrameSize({ w: img.clientWidth, h: img.clientHeight });
              }
              onImageLoaded(loadedPage, img);
            }}
            onActiveImageChange={(imgPage, img) => {
              if (imgPage === currentPage) {
                activeImgRef.current = img;
                if (img && img.clientWidth > 0 && img.clientHeight > 0) {
                  setFrameSize({ w: img.clientWidth, h: img.clientHeight });
                }
                onActiveImageChange?.(imgPage, img);
              }
            }}
            onSelectBubbleIndex={onSelectBubbleIndex}
            onUpscaleStatusChange={onUpscaleStatusChange}
            onUpdateTranslationItem={onUpdateTranslationItem}
            onAddGlossaryTerm={onAddGlossaryTerm}
          />
        ))}
      </div>
    </div>
  );
}
