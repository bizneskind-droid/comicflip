import gsap from 'gsap';
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type {
  LocaleId,
  PageCvAnalysis,
  PageTranslationResult,
  ReadingDirection,
} from '../../core/types';
import { prefersReducedMotion } from '../../design';
import { computeCurlGeometry, drawPaperCurl, shouldCommitCurl } from '../../engines/paper-curl';
import { TranslationOverlay } from './TranslationOverlay';

export interface PaperCurlViewProps {
  currentPage: number;
  pageCount: number;
  direction: ReadingDirection;
  pageUrls: Record<number, string>;
  cvByPage: Record<number, PageCvAnalysis>;
  translationsByPage: Record<number, PageTranslationResult>;
  aiOverlayEnabled: boolean;
  peekingOriginal: boolean;
  locale: LocaleId;
  onNextPage: () => void;
  onPrevPage: () => void;
  onImageLoaded: (page: number, img: HTMLImageElement) => void;
  onUpdateTranslationItem: (page: number, itemId: number, translation: string, itemIndex?: number) => void | Promise<void>;
  onAddGlossaryTerm: (source: string, target: string) => void | Promise<void>;
}

function loadImg(url: string | undefined): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export function PaperCurlView({
  currentPage,
  pageCount,
  direction,
  pageUrls,
  cvByPage,
  translationsByPage,
  aiOverlayEnabled,
  peekingOriginal,
  locale,
  onNextPage,
  onPrevPage,
  onImageLoaded,
  onUpdateTranslationItem,
  onAddGlossaryTerm,
}: PaperCurlViewProps) {
  const reducedMotion = prefersReducedMotion();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const frontImgRef = useRef<HTMLImageElement | null>(null);
  const nextImgRef = useRef<HTMLImageElement | null>(null);
  const prevImgRef = useRef<HTMLImageElement | null>(null);
  const [activeFrontEl, setActiveFrontEl] = useState<HTMLImageElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastTime: number;
    turnDir: 'next' | 'prev';
    drag: number;
    tilt: number;
    velocity: number;
    settled: boolean;
  } | null>(null);

  const settleTickerRef = useRef<(() => void) | null>(null);

  const stopSettle = useCallback((): void => {
    if (settleTickerRef.current) {
      gsap.ticker.remove(settleTickerRef.current);
      settleTickerRef.current = null;
    }
  }, []);

  const renderFrame = useCallback(
    (drag: number, turnDir: 'next' | 'prev', tilt: number): void => {
      const canvas = canvasRef.current;
      const front = frontImgRef.current;
      if (!canvas || !front) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const behind = turnDir === 'next' ? nextImgRef.current : prevImgRef.current;
      const mirror = direction === 'rtl' ? turnDir === 'next' : turnDir === 'prev';
      // Ensure geometry stays clamped and valid even for narrow canvases.
      const clampedDrag = Math.max(0, Math.min(2.2, drag));
      computeCurlGeometry(front.width, clampedDrag, tilt);
      drawPaperCurl(ctx, front, behind, clampedDrag, mirror, tilt);
    },
    [direction],
  );

  // Load current, next, and previous images for crisp curling.
  useEffect(() => {
    let cancelled = false;
    stopSettle();
    setIsDragging(false);

    void (async () => {
      const [front, next, prev] = await Promise.all([
        loadImg(pageUrls[currentPage]),
        loadImg(currentPage + 1 < pageCount ? pageUrls[currentPage + 1] : undefined),
        loadImg(currentPage - 1 >= 0 ? pageUrls[currentPage - 1] : undefined),
      ]);
      if (cancelled) return;
      frontImgRef.current = front;
      nextImgRef.current = next;
      prevImgRef.current = prev;
      setActiveFrontEl(front);

      if (front) {
        onImageLoaded(currentPage, front);
        const canvas = canvasRef.current;
        if (canvas) {
          canvas.width = front.naturalWidth || front.width;
          canvas.height = front.naturalHeight || front.height;
          renderFrame(0, 'next', 0);
        }
      }
    })();

    return () => {
      cancelled = true;
      stopSettle();
    };
  }, [currentPage, pageCount, pageUrls, onImageLoaded, renderFrame, stopSettle]);

  const animateSettle = (
    fromDrag: number,
    toDrag: number,
    turnDir: 'next' | 'prev',
    tilt: number,
    onDone: () => void,
  ): void => {
    stopSettle();
    const state = { d: fromDrag };
    const startTime = gsap.ticker.time;
    const duration = 0.28;
    const tick = (): void => {
      const t = Math.min(1, (gsap.ticker.time - startTime) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      state.d = fromDrag + (toDrag - fromDrag) * eased;
      renderFrame(state.d, turnDir, tilt * (1 - eased));
      if (t >= 1) {
        stopSettle();
        onDone();
      }
    };
    settleTickerRef.current = tick;
    gsap.ticker.add(tick);
  };

  // Fallback clean slide under prefers-reduced-motion.
  if (reducedMotion) {
    const url = pageUrls[currentPage];
    return (
      <div className="cf-curl-stage">
        <div className="cf-curl-slide-wrap">
          {url ? (
            <>
              <img
                className="cf-page-img"
                src={url}
                alt={`Page ${currentPage + 1}`}
                draggable={false}
                onLoad={(e) => {
                  const img = e.currentTarget;
                  setActiveFrontEl(img);
                  onImageLoaded(currentPage, img);
                }}
              />
              <TranslationOverlay
                page={currentPage}
                translation={translationsByPage[currentPage]}
                cvAnalysis={cvByPage[currentPage]}
                imageElement={activeFrontEl}
                visible={aiOverlayEnabled && !peekingOriginal}
                locale={locale}
                onUpdateItem={onUpdateTranslationItem}
                onAddGlossaryTerm={onAddGlossaryTerm}
              />
            </>
          ) : (
            <div className="cf-page-placeholder">{String(currentPage + 1).padStart(3, '0')}</div>
          )}
        </div>
      </div>
    );
  }

  const handlePointerDown = (e: ReactPointerEvent<HTMLCanvasElement>): void => {
    if (!e.isPrimary || !frontImgRef.current) return;
    stopSettle();
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
    const isLeftSide = relX < 0.5;
    const turnDir: 'next' | 'prev' =
      direction === 'rtl' ? (isLeftSide ? 'next' : 'prev') : isLeftSide ? 'prev' : 'next';

    if (turnDir === 'next' && currentPage >= pageCount - 1) return;
    if (turnDir === 'prev' && currentPage <= 0) return;

    dragStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastTime: performance.now(),
      turnDir,
      drag: 0,
      tilt: 0,
      velocity: 0,
      settled: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDragging(true);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLCanvasElement>): void => {
    const st = dragStateRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const width = Math.max(1, rect.width);
    const height = Math.max(1, rect.height);
    const dx = e.clientX - st.startX;
    const now = performance.now();
    const dt = Math.max(8, now - st.lastTime);

    const expectsLeftDrag = direction === 'rtl' ? st.turnDir === 'prev' : st.turnDir === 'next';
    const rawTravel = (expectsLeftDrag ? -dx : dx) / width;
    const travel = Math.max(0, rawTravel);
    const instVel = ((expectsLeftDrag ? st.lastX - e.clientX : e.clientX - st.lastX) / width) / (dt / 1000);

    st.lastX = e.clientX;
    st.lastTime = now;
    st.drag = Math.max(0, Math.min(2.2, travel * 2.1));
    st.tilt = Math.max(-0.22, Math.min(0.22, ((e.clientY - st.startY) / height) * 0.35));
    st.velocity = Math.max(st.velocity * 0.4, instVel);

    renderFrame(st.drag, st.turnDir, st.tilt);
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLCanvasElement>): void => {
    const st = dragStateRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    dragStateRef.current = null;
    const travel = st.drag / 2.1;
    const commit = shouldCommitCurl(travel, st.velocity);

    if (commit) {
      animateSettle(st.drag, 2.2, st.turnDir, st.tilt, () => {
        setIsDragging(false);
        if (st.turnDir === 'next') onNextPage();
        else onPrevPage();
      });
    } else {
      animateSettle(st.drag, 0, st.turnDir, st.tilt, () => {
        setIsDragging(false);
        renderFrame(0, st.turnDir, 0);
      });
    }
  };

  return (
    <div className="cf-curl-stage">
      <div className="cf-curl-slide-wrap">
        <canvas
          ref={canvasRef}
          className="cf-curl-canvas"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        />
        {!isDragging && activeFrontEl && (
          <div className="cf-curl-overlay-host">
            <TranslationOverlay
              page={currentPage}
              translation={translationsByPage[currentPage]}
              cvAnalysis={cvByPage[currentPage]}
              imageElement={activeFrontEl}
              visible={aiOverlayEnabled && !peekingOriginal}
              locale={locale}
              onUpdateItem={onUpdateTranslationItem}
              onAddGlossaryTerm={onAddGlossaryTerm}
            />
          </div>
        )}
      </div>
    </div>
  );
}
