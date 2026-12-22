import {
  ArrowLeft,
  Bookmark,
  Eye,
  Grid,
  Languages,
  Loader2,
  MoveHorizontal,
  Sparkles,
} from 'lucide-react';
import type {
  BookRecord,
  LocaleId,
  ReaderMode,
  ReadingDirection,
  UpscaleQuality,
} from '../../core/types';
import { t } from '../../i18n';
import type { FitMode } from '../../state/readerStore';
import type { UpscaleStatus } from './SinglePageView';

export interface ReaderHudProps {
  book: BookRecord;
  currentPage: number;
  mode: ReaderMode;
  fitMode?: FitMode;
  direction: ReadingDirection;
  upscaleQuality: UpscaleQuality;
  upscaleStatus?: UpscaleStatus;
  hudVisible: boolean;
  aiOverlayEnabled: boolean;
  hasTranslation: boolean;
  translationLoading: boolean;
  translationError?: string;
  aiProviderLabel?: string;
  peekingOriginal: boolean;
  locale: LocaleId;
  onBack: () => void;
  onModeChange: (mode: ReaderMode) => void;
  onFitModeToggle?: () => void;
  onOpenAssistant?: () => void;
  onDirectionToggle: () => void;
  onUpscaleChange: (quality: UpscaleQuality) => void;
  onPageChange: (page: number) => void;
  onBookmarkToggle: () => void;
  onOpenNavigator: () => void;
  onToggleAiOverlay: () => void;
  onTranslatePage?: () => void;
  onPeekChange: (peeking: boolean) => void;
}

const MODES: ReadonlyArray<{ id: ReaderMode; ru: string; en: string }> = [
  { id: 'single', ru: 'Страница', en: 'Page' },
  { id: 'spread', ru: 'Разворот', en: 'Spread' },
  { id: 'panel', ru: 'Панели', en: 'Panels' },
  { id: 'bubble', ru: 'Баблы', en: 'Bubbles' },
  { id: 'webtoon', ru: 'Лента', en: 'Webtoon' },
  { id: 'curl', ru: 'Curl', en: 'Curl' },
];

const UPSCALE_OPTIONS: ReadonlyArray<{ id: UpscaleQuality; labelKey: 'upscale.off' | 'upscale.quick' | 'upscale.hd' | 'upscale.neural' }> = [
  { id: 'off', labelKey: 'upscale.off' },
  { id: 'quick', labelKey: 'upscale.quick' },
  { id: 'hd', labelKey: 'upscale.hd' },
  { id: 'neural', labelKey: 'upscale.neural' },
];

function padCounter(page: number, total: number): string {
  const width = Math.max(3, String(Math.max(1, total)).length);
  return `${String(page + 1).padStart(width, '0')} / ${String(total).padStart(width, '0')}`;
}

function formatUpscalePill(status: UpscaleStatus | undefined, locale: LocaleId): {
  label: string;
  tone: 'loading' | 'ready' | 'fallback';
  title?: string;
} | null {
  if (!status || status.quality === 'off' || status.state === 'idle') return null;
  if (status.state === 'working') {
    const pct = Math.max(0, Math.min(100, Math.round((status.progress ?? 0) * 100)));
    const prefix = locale === 'ru' ? 'Апскейл' : 'Upscaling';
    return {
      label: pct > 0 ? `${prefix} ${pct}%` : `${prefix}...`,
      tone: 'loading',
    };
  }
  if (status.state === 'fallback') {
    return {
      label: 'HD',
      tone: 'fallback',
      title: status.fallbackReason || t(locale, 'upscale.fallbackNotice'),
    };
  }
  const label =
    status.quality === 'neural' ? 'Neural 2x' : status.quality === 'hd' ? 'HD' : 'Quick';
  return { label, tone: 'ready' };
}

export function ReaderHud({
  book,
  currentPage,
  mode,
  fitMode = 'contain',
  direction,
  upscaleQuality,
  upscaleStatus,
  hudVisible,
  aiOverlayEnabled,
  hasTranslation,
  translationLoading,
  translationError,
  aiProviderLabel,
  peekingOriginal,
  locale,
  onBack,
  onModeChange,
  onFitModeToggle,
  onOpenAssistant,
  onDirectionToggle,
  onUpscaleChange,
  onPageChange,
  onBookmarkToggle,
  onOpenNavigator,
  onToggleAiOverlay,
  onTranslatePage,
  onPeekChange,
}: ReaderHudProps) {
  const isBookmarked = book.bookmarks.includes(currentPage);
  const maxIndex = Math.max(0, book.pageCount - 1);
  const hiddenClass = hudVisible ? '' : ' cf-reader-hud--hidden';
  const issueText = book.issue ? `#${book.issue}` : '';
  const upscalePill =
    upscaleQuality !== 'off' && !peekingOriginal
      ? formatUpscalePill(upscaleStatus, locale)
      : null;

  return (
    <>
      <header
        className={`cf-reader-hud cf-reader-hud--top${hiddenClass}`}
        aria-hidden={!hudVisible}
        inert={!hudVisible ? true : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="cf-hud-group">
          <button
            type="button"
            className="cf-hud-btn cf-hud-btn--icon"
            aria-label={t(locale, 'common.back')}
            onClick={onBack}
          >
            <ArrowLeft size={18} />
          </button>
          <div className="cf-hud-title-block">
            <h1 className="cf-hud-title">{book.title}</h1>
            <span className="cf-hud-meta">
              {[book.series !== book.title ? book.series : '', issueText].filter(Boolean).join(' · ') ||
                book.format.toUpperCase()}
            </span>
          </div>
        </div>

        <div className="cf-hud-segment" role="group" aria-label="Reading mode">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              className={`cf-hud-segment-btn${mode === m.id ? ' cf-hud-segment-btn--active' : ''}`}
              aria-pressed={mode === m.id}
              onClick={() => onModeChange(m.id)}
            >
              {locale === 'ru' ? m.ru : m.en}
            </button>
          ))}
        </div>

        <div className="cf-hud-group">
          {onFitModeToggle && (
            <button
              type="button"
              className={`cf-hud-btn cf-hud-btn--icon${fitMode === 'width' ? ' cf-hud-btn--active' : ''}`}
              aria-pressed={fitMode === 'width'}
              aria-label={locale === 'ru' ? 'По ширине / вписать' : 'Fit width / contain'}
              title={fitMode === 'width' ? (locale === 'ru' ? 'По ширине' : 'Fit width') : (locale === 'ru' ? 'Вписать' : 'Contain')}
              onClick={onFitModeToggle}
            >
              <MoveHorizontal size={16} />
            </button>
          )}

          {onOpenAssistant && (
            <button
              type="button"
              className="cf-hud-btn"
              aria-label={locale === 'ru' ? 'ИИ-ассистент страницы' : 'Page AI assistant'}
              onClick={onOpenAssistant}
            >
              <Sparkles size={14} />
              <span>{locale === 'ru' ? 'ИИ' : 'AI'}</span>
            </button>
          )}

          {onTranslatePage && (
            <button
              type="button"
              className={`cf-hud-btn${hasTranslation && aiOverlayEnabled ? ' cf-hud-btn--active' : ''}`}
              disabled={translationLoading}
              aria-label={t(locale, 'reader.translatePage')}
              onClick={() => {
                if (hasTranslation && !translationError) onToggleAiOverlay();
                else onTranslatePage();
              }}
            >
              {translationLoading ? <Loader2 size={14} /> : <Languages size={15} />}
              <span>
                {translationLoading
                  ? t(locale, 'reader.translating')
                  : t(locale, 'reader.showTranslation')}
              </span>
            </button>
          )}

          {!onTranslatePage && hasTranslation && (
            <button
              type="button"
              className={`cf-hud-btn${aiOverlayEnabled ? ' cf-hud-btn--active' : ''}`}
              aria-pressed={aiOverlayEnabled}
              onClick={onToggleAiOverlay}
            >
              <Languages size={15} />
              <span>{t(locale, 'reader.showTranslation')}</span>
            </button>
          )}

          {(translationLoading || translationError || aiProviderLabel) && (
            <span
              className={`cf-hud-badge${
                translationError
                  ? ' cf-hud-badge--error'
                  : translationLoading
                    ? ' cf-hud-badge--loading'
                    : ' cf-hud-badge--idle'
              }`}
            >
              <Sparkles size={11} />
              <span>
                {translationError
                  ? translationError
                  : translationLoading
                    ? t(locale, 'reader.translating')
                    : aiProviderLabel}
              </span>
            </span>
          )}

          <select
            className="cf-hud-select"
            value={upscaleQuality}
            aria-label={t(locale, 'upscale.title')}
            onChange={(e) => onUpscaleChange(e.target.value as UpscaleQuality)}
          >
            {UPSCALE_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {t(locale, opt.labelKey)}
              </option>
            ))}
          </select>

          {upscalePill && (
            <span
              className={`cf-hud-badge cf-hud-badge--upscale cf-hud-badge--${upscalePill.tone}`}
              title={upscalePill.title}
              aria-live="polite"
            >
              {upscalePill.tone === 'loading' && <Loader2 size={11} className="cf-hud-spin" />}
              <span>{upscalePill.label}</span>
            </span>
          )}

          <button
            type="button"
            className="cf-hud-btn cf-hud-btn--icon"
            aria-label={t(locale, 'reader.navigator')}
            onClick={onOpenNavigator}
          >
            <Grid size={17} />
          </button>
        </div>
      </header>

      <footer
        className={`cf-reader-hud cf-reader-hud--bottom${hiddenClass}`}
        aria-hidden={!hudVisible}
        inert={!hudVisible ? true : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="cf-scrubber-wrap">
          <input
            className="cf-scrubber"
            type="range"
            min={0}
            max={maxIndex}
            value={Math.min(currentPage, maxIndex)}
            aria-label={t(locale, 'reader.navigator')}
            onChange={(e) => onPageChange(Number(e.target.value))}
          />
          {book.bookmarks.length > 0 && maxIndex > 0 && (
            <div className="cf-scrubber-ticks" aria-hidden="true">
              {book.bookmarks.map((bm) => (
                <span
                  key={bm}
                  className="cf-scrubber-tick"
                  style={{ left: `${(bm / maxIndex) * 100}%` }}
                />
              ))}
            </div>
          )}
        </div>

        <div className="cf-hud-bottom-row">
          <div className="cf-hud-group">
            <button
              type="button"
              className="cf-hud-btn"
              aria-label="Toggle reading direction"
              onClick={onDirectionToggle}
            >
              {direction === 'rtl'
                ? t(locale, 'reader.directionRtl')
                : t(locale, 'reader.directionLtr')}
            </button>

            <button
              type="button"
              className={`cf-hud-btn${peekingOriginal ? ' cf-hud-btn--active' : ''}`}
              aria-pressed={peekingOriginal}
              onPointerDown={() => onPeekChange(true)}
              onPointerUp={() => onPeekChange(false)}
              onPointerLeave={() => onPeekChange(false)}
              onPointerCancel={() => onPeekChange(false)}
            >
              <Eye size={15} />
              <span>{t(locale, 'reader.compareOriginal')}</span>
            </button>
          </div>

          <span className="cf-page-counter">{padCounter(currentPage, book.pageCount)}</span>

          <div className="cf-hud-group">
            <button
              type="button"
              className={`cf-hud-btn cf-hud-btn--icon${isBookmarked ? ' cf-hud-btn--active' : ''}`}
              aria-label={
                isBookmarked
                  ? t(locale, 'reader.bookmarkRemove')
                  : t(locale, 'reader.bookmarkAdd')
              }
              aria-pressed={isBookmarked}
              onClick={onBookmarkToggle}
            >
              <Bookmark size={16} fill={isBookmarked ? 'currentColor' : 'none'} />
            </button>
          </div>
        </div>
      </footer>
    </>
  );
}
