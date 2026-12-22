import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { LocaleId, PageTranslationResult } from '../../core/types';
import type { CvWorkerClient } from '../../engines/cv';
import { UpscaleService } from '../../engines/upscale';
import { errorMessage, t } from '../../i18n';
import { getSavedLocale, useReaderStore } from '../../state/readerStore';
import { useSettingsStore } from '../../state/settingsStore';
import { PageNavigatorModal } from './PageNavigatorModal';
import { PaperCurlView } from './PaperCurlView';
import { ReaderHud } from './ReaderHud';
import { SinglePageView, type UpscaleStatus } from './SinglePageView';
import { WebtoonView } from './WebtoonView';
import './reader.css';

export interface ReaderPageProps {
  bookId?: string;
  locale?: LocaleId;
  onBack?: () => void;
  onTranslatePage?: (
    bookId: string,
    page: number,
  ) => Promise<PageTranslationResult | null>;
  aiProviderLabel?: string;
  upscaleService?: UpscaleService;
  cvClient?: CvWorkerClient;
}

export function ReaderPage({
  bookId: bookIdProp,
  locale: localeProp,
  onBack,
  onTranslatePage,
  aiProviderLabel,
  upscaleService: upscaleServiceProp,
  cvClient,
}: ReaderPageProps) {
  const params = useParams<{ bookId: string }>();
  const navigate = useNavigate();
  const locale = localeProp ?? getSavedLocale();
  const activeBookId = bookIdProp ?? params.bookId ?? '';

  const [navigatorOpen, setNavigatorOpen] = useState(false);
  const [upscaleStatusByPage, setUpscaleStatusByPage] = useState<Record<number, UpscaleStatus>>({});
  const initializedDirectionForRef = useRef<string | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number }>({
    time: 0,
    x: 0,
    y: 0,
  });

  const upscaleService = useMemo(
    () => upscaleServiceProp ?? new UpscaleService(),
    [upscaleServiceProp],
  );

  const book = useReaderStore((s) => s.book);
  const bookLoading = useReaderStore((s) => s.bookLoading);
  const bookError = useReaderStore((s) => s.bookError);
  const currentPage = useReaderStore((s) => s.currentPage);
  const mode = useReaderStore((s) => s.mode);
  const direction = useReaderStore((s) => s.direction);
  const zoom = useReaderStore((s) => s.zoom);
  const hudVisible = useReaderStore((s) => s.hudVisible);
  const upscaleQuality = useReaderStore((s) => s.upscaleQuality);
  const aiOverlayEnabled = useReaderStore((s) => s.aiOverlayEnabled);
  const peekingOriginal = useReaderStore((s) => s.peekingOriginal);
  const pageUrls = useReaderStore((s) => s.pageUrls);
  const pageRatios = useReaderStore((s) => s.pageRatios);
  const cvByPage = useReaderStore((s) => s.cvByPage);
  const translationsByPage = useReaderStore((s) => s.translationsByPage);
  const translationLoading = useReaderStore((s) => s.translationLoading);
  const translationErrors = useReaderStore((s) => s.translationErrors);

  const loadBook = useReaderStore((s) => s.loadBook);
  const closeBook = useReaderStore((s) => s.closeBook);
  const setPage = useReaderStore((s) => s.setPage);
  const nextPage = useReaderStore((s) => s.nextPage);
  const prevPage = useReaderStore((s) => s.prevPage);
  const setMode = useReaderStore((s) => s.setMode);
  const setDirection = useReaderStore((s) => s.setDirection);
  const toggleDirection = useReaderStore((s) => s.toggleDirection);
  const setZoom = useReaderStore((s) => s.setZoom);
  const toggleHud = useReaderStore((s) => s.toggleHud);
  const setUpscaleQuality = useReaderStore((s) => s.setUpscaleQuality);
  const toggleAiOverlay = useReaderStore((s) => s.toggleAiOverlay);
  const setPeekingOriginal = useReaderStore((s) => s.setPeekingOriginal);
  const toggleBookmark = useReaderStore((s) => s.toggleBookmark);
  const recordPageRatio = useReaderStore((s) => s.recordPageRatio);
  const ensurePageUrl = useReaderStore((s) => s.ensurePageUrl);
  const evictDistantUrls = useReaderStore((s) => s.evictDistantUrls);
  const loadCvForPage = useReaderStore((s) => s.loadCvForPage);
  const setTranslationResult = useReaderStore((s) => s.setTranslationResult);
  const setTranslationLoading = useReaderStore((s) => s.setTranslationLoading);
  const setTranslationError = useReaderStore((s) => s.setTranslationError);
  const updateTranslationItem = useReaderStore((s) => s.updateTranslationItem);
  const addGlossaryTerm = useReaderStore((s) => s.addGlossaryTerm);

  useEffect(() => {
    if (!activeBookId) return;
    initializedDirectionForRef.current = null;
    setUpscaleStatusByPage({});
    const settings = useSettingsStore.getState();
    setMode(settings.defaultReaderMode);
    setUpscaleQuality(settings.upscaleQuality);
    void loadBook(activeBookId);
    return () => {
      closeBook();
    };
  }, [activeBookId, loadBook, closeBook, setMode, setUpscaleQuality]);

  useEffect(() => {
    if (!book || book.id !== activeBookId) return;
    if (initializedDirectionForRef.current === book.id) return;
    initializedDirectionForRef.current = book.id;
    const { defaultDirection } = useSettingsStore.getState();
    if (book.direction === 'ltr' && defaultDirection !== 'ltr') {
      setDirection(defaultDirection);
    }
  }, [book, activeBookId, setDirection]);

  useEffect(() => {
    if (upscaleQuality === 'off') {
      setUpscaleStatusByPage({});
    }
  }, [upscaleQuality]);

  const handleUpscaleStatusChange = useCallback((page: number, status: UpscaleStatus): void => {
    setUpscaleStatusByPage((prev) => {
      const existing = prev[page];
      if (
        existing &&
        existing.state === status.state &&
        existing.quality === status.quality &&
        existing.progress === status.progress &&
        existing.fallbackReason === status.fallbackReason
      ) {
        return prev;
      }
      return { ...prev, [page]: status };
    });
  }, []);

  const handleBack = useCallback((): void => {
    if (onBack) onBack();
    else void navigate(-1);
  }, [onBack, navigate]);

  const handleTranslateCurrent = useCallback(async (): Promise<void> => {
    if (!book || !onTranslatePage) return;
    const targetBookId = book.id;
    const targetPage = currentPage;
    setTranslationLoading(targetPage, true);
    try {
      const result = await onTranslatePage(targetBookId, targetPage);
      if (useReaderStore.getState().book?.id !== targetBookId) return;
      if (result) setTranslationResult(targetPage, result);
      else setTranslationError(targetPage, errorMessage(locale, 'AI_INVALID_RESPONSE'));
    } catch (err) {
      if (useReaderStore.getState().book?.id !== targetBookId) return;
      const msg = err instanceof Error ? err.message : errorMessage(locale, 'AI_INVALID_RESPONSE');
      setTranslationError(targetPage, msg);
    }
  }, [book, currentPage, locale, onTranslatePage, setTranslationError, setTranslationLoading, setTranslationResult]);

  // Keyboard shortcuts.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isEditable) return;

      if (e.key === 'Escape') {
        if (navigatorOpen) {
          setNavigatorOpen(false);
        } else {
          handleBack();
        }
        return;
      }
      if (navigatorOpen) return;

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (direction === 'rtl') nextPage();
        else prevPage();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (direction === 'rtl') prevPage();
        else nextPage();
      } else if (e.key === ' ') {
        e.preventDefault();
        if (e.shiftKey) prevPage();
        else nextPage();
      } else if (e.key === 'h' || e.key === 'H') {
        toggleHud();
      } else if (e.key === 't' || e.key === 'T') {
        toggleAiOverlay();
      } else if (e.key === 'g' || e.key === 'G') {
        setNavigatorOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [direction, navigatorOpen, handleBack, nextPage, prevPage, toggleAiOverlay, toggleHud]);

  const handleImageLoaded = useCallback(
    (page: number, img: HTMLImageElement): void => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        recordPageRatio(page, img.naturalWidth / img.naturalHeight);
      }
      void loadCvForPage(page, img, cvClient);
    },
    [recordPageRatio, loadCvForPage, cvClient],
  );

  const handleUpdateTranslationItem = useCallback(
    (page: number, itemId: number, translation: string, itemIndex?: number) =>
      updateTranslationItem(page, itemId, { translation }, itemIndex),
    [updateTranslationItem],
  );

  const handleAddGlossaryTerm = useCallback(
    (source: string, target: string) => addGlossaryTerm(source, target),
    [addGlossaryTerm],
  );

  const handleStageClick = (e: MouseEvent<HTMLDivElement>): void => {
    const target = e.target as HTMLElement;
    if (target.closest('button, input, select, textarea, [role="dialog"]')) return;
    if (mode === 'curl' && target.closest('canvas')) return;

    const now = performance.now();
    const dt = now - lastTapRef.current.time;
    const dist = Math.hypot(e.clientX - lastTapRef.current.x, e.clientY - lastTapRef.current.y);
    lastTapRef.current = { time: now, x: e.clientX, y: e.clientY };

    // Double-tap toggles zoom in single/spread modes.
    if (dt < 280 && dist < 36 && (mode === 'single' || mode === 'spread')) {
      setZoom(zoom > 1 ? 1 : 2);
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / Math.max(1, rect.width);

    if (mode === 'webtoon' || relX >= 0.3 && relX <= 0.7) {
      toggleHud();
      return;
    }

    if (zoom > 1) return;

    if (relX < 0.3) {
      if (direction === 'rtl') nextPage();
      else prevPage();
    } else if (relX > 0.7) {
      if (direction === 'rtl') prevPage();
      else nextPage();
    }
  };

  const translatedPages = useMemo(
    () => Object.keys(translationsByPage).map((k) => Number(k)).filter(Number.isFinite),
    [translationsByPage],
  );

  if (bookLoading) {
    return (
      <main className="cf-reader">
        <div className="cf-reader-status-center">{t(locale, 'common.loading')}</div>
      </main>
    );
  }

  if (bookError || !book) {
    return (
      <main className="cf-reader">
        <div className="cf-reader-status-center">
          <p>{errorMessage(locale, 'STORAGE_NOT_FOUND')}</p>
          <button type="button" className="cf-hud-btn" onClick={handleBack}>
            {t(locale, 'common.back')}
          </button>
        </div>
      </main>
    );
  }

  const currentTranslation = translationsByPage[currentPage];
  const currentTranslationLoading = Boolean(translationLoading[currentPage]);
  const currentTranslationError = translationErrors[currentPage];

  return (
    <main className="cf-reader">
      <div className="cf-reader-stage" onClick={handleStageClick}>
        {mode === 'webtoon' ? (
          <WebtoonView
            bookId={book.id}
            pageCount={book.pageCount}
            currentPage={currentPage}
            pageUrls={pageUrls}
            pageRatios={pageRatios}
            cvByPage={cvByPage}
            translationsByPage={translationsByPage}
            upscaleQuality={upscaleQuality}
            upscaleService={upscaleService}
            aiOverlayEnabled={aiOverlayEnabled}
            peekingOriginal={peekingOriginal}
            locale={locale}
            onVisiblePageChange={setPage}
            onEnsurePageUrl={(p) => void ensurePageUrl(p)}
            onEvictDistant={evictDistantUrls}
            onImageLoaded={handleImageLoaded}
            onUpscaleStatusChange={handleUpscaleStatusChange}
            onUpdateTranslationItem={handleUpdateTranslationItem}
            onAddGlossaryTerm={handleAddGlossaryTerm}
          />
        ) : mode === 'curl' ? (
          <PaperCurlView
            currentPage={currentPage}
            pageCount={book.pageCount}
            direction={direction}
            pageUrls={pageUrls}
            cvByPage={cvByPage}
            translationsByPage={translationsByPage}
            aiOverlayEnabled={aiOverlayEnabled}
            peekingOriginal={peekingOriginal}
            locale={locale}
            onNextPage={nextPage}
            onPrevPage={prevPage}
            onImageLoaded={handleImageLoaded}
            onUpdateTranslationItem={handleUpdateTranslationItem}
            onAddGlossaryTerm={handleAddGlossaryTerm}
          />
        ) : (
          <SinglePageView
            bookId={book.id}
            currentPage={currentPage}
            pageCount={book.pageCount}
            spread={mode === 'spread'}
            direction={direction}
            zoom={zoom}
            upscaleQuality={upscaleQuality}
            upscaleService={upscaleService}
            aiOverlayEnabled={aiOverlayEnabled}
            peekingOriginal={peekingOriginal}
            locale={locale}
            pageUrls={pageUrls}
            cvByPage={cvByPage}
            translationsByPage={translationsByPage}
            onZoomChange={setZoom}
            onImageLoaded={handleImageLoaded}
            onUpscaleStatusChange={handleUpscaleStatusChange}
            onUpdateTranslationItem={handleUpdateTranslationItem}
            onAddGlossaryTerm={handleAddGlossaryTerm}
          />
        )}
      </div>

      <ReaderHud
        book={book}
        currentPage={currentPage}
        mode={mode}
        direction={direction}
        upscaleQuality={upscaleQuality}
        upscaleStatus={upscaleStatusByPage[currentPage]}
        hudVisible={hudVisible}
        aiOverlayEnabled={aiOverlayEnabled}
        hasTranslation={Boolean(currentTranslation)}
        translationLoading={currentTranslationLoading}
        translationError={currentTranslationError}
        aiProviderLabel={aiProviderLabel}
        peekingOriginal={peekingOriginal}
        locale={locale}
        onBack={handleBack}
        onModeChange={setMode}
        onDirectionToggle={toggleDirection}
        onUpscaleChange={setUpscaleQuality}
        onPageChange={setPage}
        onBookmarkToggle={() => void toggleBookmark()}
        onOpenNavigator={() => setNavigatorOpen(true)}
        onToggleAiOverlay={toggleAiOverlay}
        onTranslatePage={onTranslatePage ? () => void handleTranslateCurrent() : undefined}
        onPeekChange={setPeekingOriginal}
      />

      <PageNavigatorModal
        open={navigatorOpen}
        bookId={book.id}
        pageCount={book.pageCount}
        currentPage={currentPage}
        bookmarks={book.bookmarks}
        translatedPages={translatedPages}
        locale={locale}
        onSelectPage={setPage}
        onClose={() => setNavigatorOpen(false)}
      />
    </main>
  );
}
