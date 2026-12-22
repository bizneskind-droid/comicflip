import { BookPlus, Check, X } from 'lucide-react';
import { useMemo, useState, type CSSProperties, type MouseEvent } from 'react';
import { layout, type LayoutHint, type LayoutItem } from '../../core/page-layout';
import type {
  LocaleId,
  NormRect,
  PageCvAnalysis,
  PageTranslationItem,
  PageTranslationResult,
} from '../../core/types';
import { isJapanese, sample, typography, type LetteringTypography } from '../../engines/cv';
import { t } from '../../i18n';
import type { BubbleShape, LetteringStyle } from '../../state/readerStore';

export interface TranslationOverlayProps {
  page: number;
  translation: PageTranslationResult | undefined;
  cvAnalysis: PageCvAnalysis | undefined;
  imageElement: HTMLImageElement | null;
  visible: boolean;
  locale: LocaleId;
  letteringStyle?: LetteringStyle;
  bubbleShape?: BubbleShape;
  onUpdateItem: (
    page: number,
    itemId: number,
    translation: string,
    itemIndex?: number,
  ) => void | Promise<void>;
  onAddGlossaryTerm: (source: string, target: string) => void | Promise<void>;
}

interface RenderBubble {
  item: PageTranslationItem;
  itemIndex: number;
  rect: NormRect;
  background: string;
  color: string;
  typo: LetteringTypography;
  manga: boolean;
}

const LAYOUT_SPACE = 1000;

function fontStack(font: LetteringTypography['font'], letteringStyle: LetteringStyle): string {
  if (letteringStyle === 'classic') return 'var(--f-sans, Arial, sans-serif)';
  if (font === 'condensed') return 'var(--f-display, "Oswald", Arial, sans-serif)';
  if (font === 'caption') return '"Lora", Georgia, serif';
  return '"Caveat", var(--f-sans, Arial, sans-serif)';
}

function estimateFontSizePx(
  text: string,
  widthPx: number,
  heightPx: number,
  bubbleShape: BubbleShape,
): string {
  const len = Math.max(1, text.trim().length);
  const ratio = Math.max(0.4, widthPx / Math.max(1, heightPx));
  // Keep sizing responsive inside CSS container using clamp relative to viewport/box height.
  const rough = Math.sqrt((widthPx * heightPx) / (len * 1.45));
  const minPx = bubbleShape === 'comfort' ? 11 : 8;
  const maxPx = bubbleShape === 'comfort' ? 22 : 20;
  const clamped = Math.max(minPx, Math.min(maxPx, rough * (ratio > 1.8 ? 0.85 : 0.92)));
  return `${clamped.toFixed(1)}px`;
}

function shapeRect(rect: NormRect, bubbleShape: BubbleShape): NormRect {
  if (bubbleShape !== 'comfort') return rect;
  const dw = rect.w * 0.14;
  const dh = rect.h * 0.14;
  const w = Math.min(0.98, rect.w + dw);
  const h = Math.min(0.98, rect.h + dh);
  const x = Math.max(0, Math.min(1 - w, rect.x - (w - rect.w) / 2));
  const y = Math.max(0, Math.min(1 - h, rect.y - (h - rect.h) / 2));
  return { x, y, w, h };
}

export function TranslationOverlay({
  page,
  translation,
  cvAnalysis,
  imageElement,
  visible,
  locale,
  letteringStyle = 'auto',
  bubbleShape = 'original',
  onUpdateItem,
  onAddGlossaryTerm,
}: TranslationOverlayProps) {
  const [selected, setSelected] = useState<{
    item: PageTranslationItem;
    itemIndex: number;
    anchorX: number;
    anchorY: number;
  } | null>(null);
  const [draft, setDraft] = useState('');
  const [glossarySaved, setGlossarySaved] = useState(false);

  const bubbles = useMemo<RenderBubble[]>(() => {
    if (!visible || !translation || !translation.items.length) return [];
    const indexed = translation.items
      .map((item, itemIndex) => ({ item, itemIndex }))
      .filter(({ item }) => item.translation.trim().length > 0);
    if (!indexed.length) return [];

    const layoutItems: LayoutItem[] = indexed.map(({ item }) => ({
      ...item.box,
      id: item.id,
      kind: item.kind,
      source: item.source,
      uncertain: item.uncertain,
      position_uncertain: item.positionUncertain,
    }));

    const hints: LayoutHint[] = (cvAnalysis?.bubbles ?? []).map((b) => ({
      x: b.x,
      y: b.y,
      w: b.w,
      h: b.h,
      lineBoxes: b.lineBoxes,
      closed: true,
    }));

    const naturalW = imageElement?.naturalWidth || LAYOUT_SPACE;
    const naturalH = imageElement?.naturalHeight || Math.round(LAYOUT_SPACE * 1.45);
    const placements = layout(layoutItems, hints, naturalW, naturalH);

    return indexed.flatMap(({ item, itemIndex }, index): RenderBubble[] => {
      const p = placements[index];
      const box = p?.rect ?? p?.source;
      const rect: NormRect = box
        ? {
            x: box.x / naturalW,
            y: box.y / naturalH,
            w: box.w / naturalW,
            h: box.h / naturalH,
          }
        : item.box;

      const sampled =
        imageElement && p?.source && p.lines && p.lines.length > 0
          ? sample(imageElement, p.source, p.lines, naturalW, naturalH)
          : null;

      const typo = typography(
        item,
        p?.hint,
        sampled,
        letteringStyle === 'hand' ? 'hand' : 'auto',
      );
      return [
        {
          item,
          itemIndex,
          rect: shapeRect(rect, bubbleShape),
          background: sampled?.background ?? 'rgba(245, 243, 236, 0.94)',
          color: sampled?.color ?? '#141416',
          typo:
            letteringStyle === 'classic'
              ? {
                  ...typo,
                  weight: item.kind === 'caption' ? 500 : 600,
                  lineHeight: 1.12,
                  spacing: '0.01em',
                }
              : typo,
          manga: isJapanese(item),
        },
      ];
    });
  }, [visible, translation, cvAnalysis, imageElement, letteringStyle, bubbleShape]);

  if (!visible || !translation || bubbles.length === 0) return null;

  const openPopover = (
    event: MouseEvent<HTMLButtonElement>,
    item: PageTranslationItem,
    itemIndex: number,
  ): void => {
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    const anchorX = Math.max(12, Math.min(window.innerWidth - 352, rect.left));
    const anchorY = Math.max(
      12,
      Math.min(window.innerHeight - 260, rect.bottom + 8),
    );
    setSelected({ item, itemIndex, anchorX, anchorY });
    setDraft(item.translation);
    setGlossarySaved(false);
  };

  const closePopover = (): void => {
    setSelected(null);
    setDraft('');
    setGlossarySaved(false);
  };

  const saveEdit = (): void => {
    if (!selected) return;
    void onUpdateItem(
      page,
      selected.item.id,
      draft.trim() || selected.item.translation,
      selected.itemIndex,
    );
    closePopover();
  };

  const addTerm = (): void => {
    if (!selected) return;
    const source = selected.item.source.trim();
    const target = draft.trim() || selected.item.translation.trim();
    if (!source || !target) return;
    void onAddGlossaryTerm(source, target);
    setGlossarySaved(true);
  };

  return (
    <>
      <div className="cf-translation-layer" data-page={page}>
        {bubbles.map(({ item, itemIndex, rect, background, color, typo, manga }) => {
          const boxW = rect.w * (imageElement?.clientWidth || 480);
          const boxH = rect.h * (imageElement?.clientHeight || 700);
          const borderRadius =
            bubbleShape === 'adaptive'
              ? '18% / 28%'
              : bubbleShape === 'comfort'
                ? '10px'
                : '6px';
          const style: CSSProperties = {
            left: `${(rect.x * 100).toFixed(3)}%`,
            top: `${(rect.y * 100).toFixed(3)}%`,
            width: `${(rect.w * 100).toFixed(3)}%`,
            height: `${(rect.h * 100).toFixed(3)}%`,
            background,
            color,
            borderRadius,
            padding:
              bubbleShape === 'comfort'
                ? '4px 7px'
                : bubbleShape === 'adaptive'
                  ? '3px 6px'
                  : '2px 4px',
            fontFamily: fontStack(typo.font, letteringStyle),
            fontWeight: typo.weight,
            textTransform: typo.transform,
            lineHeight: typo.lineHeight,
            letterSpacing: typo.spacing,
            fontSize: estimateFontSizePx(item.translation, boxW, boxH, bubbleShape),
          };
          return (
            <button
              key={`${item.id}-${itemIndex}`}
              type="button"
              className="cf-bubble-overlay"
              style={style}
              data-manga={manga ? 'true' : undefined}
              title={item.source}
              aria-label={t(locale, 'reader.editBubble')}
              onClick={(e) => openPopover(e, item, itemIndex)}
            >
              <span>{item.translation}</span>
            </button>
          );
        })}
      </div>

      {selected && (
        <>
          <div
            className="cf-bubble-popover-backdrop"
            onClick={(e) => {
              e.stopPropagation();
              closePopover();
            }}
          />
          <div
            className="cf-bubble-popover"
            role="dialog"
            aria-label={t(locale, 'reader.editBubble')}
            style={{ left: selected.anchorX, top: selected.anchorY }}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                closePopover();
              }
            }}
          >
            <div className="cf-bubble-popover-head">
              <span className="cf-bubble-popover-label">
                #{selected.item.id}
                {selected.item.kind ? ` · ${selected.item.kind}` : ''}
              </span>
              <button
                type="button"
                className="cf-hud-btn cf-hud-btn--icon"
                aria-label={t(locale, 'common.close')}
                onClick={closePopover}
              >
                <X size={15} />
              </button>
            </div>

            {selected.item.source && (
              <div className="cf-bubble-popover-original">{selected.item.source}</div>
            )}

            <textarea
              className="cf-bubble-popover-textarea"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              aria-label={t(locale, 'reader.showTranslation')}
            />

            <div className="cf-bubble-popover-actions">
              <button
                type="button"
                className="cf-hud-btn"
                onClick={addTerm}
                disabled={!selected.item.source.trim()}
              >
                {glossarySaved ? <Check size={14} /> : <BookPlus size={14} />}
                <span>{t(locale, 'reader.addToGlossary')}</span>
              </button>
              <button
                type="button"
                className="cf-hud-btn cf-hud-btn--active"
                onClick={saveEdit}
              >
                <Check size={14} />
                <span>{t(locale, 'common.save')}</span>
              </button>
            </div>
          </div>
        </>
      )}
    </>
  );
}
