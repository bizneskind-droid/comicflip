import {
  ArrowLeft,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Languages,
  Minus,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import type { LocaleId } from '../../core/types';

export interface BubbleEditorBarProps {
  visible: boolean;
  activeIndex: number;
  totalCount: number;
  editing: boolean;
  translationLoading?: boolean;
  locale: LocaleId;
  onPrev: () => void;
  onNext: () => void;
  onTranslate?: () => void;
  onShrink: () => void;
  onGrow: () => void;
  onToggleEdit: () => void;
  onAddRegion: () => void;
  onMoveEarlier: () => void;
  onMoveLater: () => void;
  onDelete: () => void;
  onResetAuto: () => void;
}

export function BubbleEditorBar({
  visible,
  activeIndex,
  totalCount,
  editing,
  translationLoading,
  locale,
  onPrev,
  onNext,
  onTranslate,
  onShrink,
  onGrow,
  onToggleEdit,
  onAddRegion,
  onMoveEarlier,
  onMoveLater,
  onDelete,
  onResetAuto,
}: BubbleEditorBarProps) {
  if (!visible) return null;

  const isRu = locale === 'ru';
  const hasBubbles = totalCount > 0;
  const displayIndex = hasBubbles ? activeIndex + 1 : 0;

  return (
    <div
      className="cf-bubble-bar"
      role="toolbar"
      aria-label={isRu ? 'Навигация и редактор баблов' : 'Bubble navigation and editor'}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="cf-bubble-bar-row">
        <div className="cf-bubble-bar-nav">
          <button
            type="button"
            className="cf-hud-btn cf-hud-btn--icon"
            aria-label={isRu ? 'Предыдущий бабл' : 'Previous bubble'}
            onClick={onPrev}
          >
            <ChevronLeft size={16} />
          </button>
          <span className="cf-bubble-counter">
            {displayIndex} / {totalCount}
          </span>
          <button
            type="button"
            className="cf-hud-btn cf-hud-btn--icon"
            aria-label={isRu ? 'Следующий бабл' : 'Next bubble'}
            onClick={onNext}
          >
            <ChevronRight size={16} />
          </button>
        </div>

        <div className="cf-bubble-bar-actions">
          {onTranslate && (
            <button
              type="button"
              className="cf-hud-btn"
              disabled={translationLoading}
              onClick={onTranslate}
            >
              <Languages size={14} />
              <span>{isRu ? 'Перевести' : 'Translate'}</span>
            </button>
          )}

          <button
            type="button"
            className="cf-hud-btn cf-hud-btn--icon"
            disabled={!hasBubbles}
            aria-label={isRu ? 'Уменьшить область' : 'Shrink region'}
            onClick={onShrink}
          >
            <Minus size={14} />
          </button>
          <button
            type="button"
            className="cf-hud-btn cf-hud-btn--icon"
            disabled={!hasBubbles}
            aria-label={isRu ? 'Увеличить область' : 'Grow region'}
            onClick={onGrow}
          >
            <Plus size={14} />
          </button>

          <button
            type="button"
            className={`cf-hud-btn${editing ? ' cf-hud-btn--active' : ''}`}
            aria-pressed={editing}
            onClick={onToggleEdit}
          >
            <Pencil size={13} />
            <span>{isRu ? 'Редактировать' : 'Edit'}</span>
          </button>
        </div>
      </div>

      {editing && (
        <div className="cf-bubble-bar-row cf-bubble-bar-row--edit">
          <button type="button" className="cf-hud-btn" onClick={onAddRegion}>
            <Plus size={13} />
            <span>{isRu ? 'Область' : 'Region'}</span>
          </button>
          <button
            type="button"
            className="cf-hud-btn"
            disabled={!hasBubbles || activeIndex <= 0}
            onClick={onMoveEarlier}
          >
            <ArrowLeft size={13} />
            <span>{isRu ? 'Раньше' : 'Earlier'}</span>
          </button>
          <button
            type="button"
            className="cf-hud-btn"
            disabled={!hasBubbles || activeIndex >= totalCount - 1}
            onClick={onMoveLater}
          >
            <span>{isRu ? 'Позже' : 'Later'}</span>
            <ArrowRight size={13} />
          </button>
          <button
            type="button"
            className="cf-hud-btn"
            disabled={!hasBubbles}
            onClick={onDelete}
          >
            <Trash2 size={13} />
            <span>{isRu ? 'Удалить' : 'Delete'}</span>
          </button>
          <button type="button" className="cf-hud-btn" onClick={onResetAuto}>
            <RotateCcw size={13} />
            <span>{isRu ? 'Автопоиск' : 'Auto'}</span>
          </button>
        </div>
      )}
    </div>
  );
}
