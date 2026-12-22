import {
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { X } from 'lucide-react';
import type { ArchiveFormat, ReadingStatus } from '../core/types';
import { animateDrawer } from './motion';

function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function formatBadgeLabel(format: ArchiveFormat): string {
  if (format === 'zip') return 'CBZ';
  if (format === 'rar') return 'CBR';
  return 'PDF';
}

/* --- Button --- */
export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  iconLeft?: ReactNode;
  iconRight?: ReactNode;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  type = 'button',
  iconLeft,
  iconRight,
  className,
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cx('cf-btn', `cf-btn--${variant}`, size !== 'md' && `cf-btn--${size}`, className)}
      {...rest}
    >
      {iconLeft}
      {children}
      {iconRight}
    </button>
  );
}

/* --- StatusPill --- */
export interface StatusPillProps {
  status: ReadingStatus;
  label: string;
  active?: boolean;
  onClick?: () => void;
  className?: string;
}

export function StatusPill({ status, label, active = false, onClick, className }: StatusPillProps) {
  const classes = cx('cf-status-pill', active && 'cf-status-pill--active', className);
  const content = (
    <>
      <span className="cf-status-pill__dot" aria-hidden="true" />
      <span>{label}</span>
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        data-status={status}
        aria-pressed={active}
        className={classes}
        onClick={onClick}
      >
        {content}
      </button>
    );
  }

  return (
    <span data-status={status} className={classes}>
      {content}
    </span>
  );
}

/* --- CoverPlate --- */
export interface CoverPlateProps {
  src?: string;
  alt: string;
  format?: ArchiveFormat;
  progress?: number;
  featured?: boolean;
  fallbackTitle?: string;
  onClick?: () => void;
  onMouseEnter?: (event: MouseEvent<HTMLElement>) => void;
  onMouseLeave?: (event: MouseEvent<HTMLElement>) => void;
  className?: string;
}

export function CoverPlate({
  src,
  alt,
  format,
  progress,
  featured = false,
  fallbackTitle,
  onClick,
  onMouseEnter,
  onMouseLeave,
  className,
}: CoverPlateProps) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [src]);

  const pct = progress === undefined ? 0 : clamp01(progress) * 100;
  const classes = cx('cf-cover-plate', featured && 'cf-cover-plate--featured', className);
  const body = (
    <>
      {src && !imgFailed ? (
        <img
          className="cf-cover-plate__img"
          src={src}
          alt={alt}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
        />
      ) : (
        <span className="cf-cover-plate__fallback" aria-label={alt}>
          {fallbackTitle ?? alt}
        </span>
      )}
      {format ? <span className="cf-cover-plate__badge">{formatBadgeLabel(format)}</span> : null}
      {progress !== undefined ? (
        <span className="cf-cover-plate__spine" aria-hidden="true">
          <span className="cf-cover-plate__spine-fill" style={{ width: `${pct}%` }} />
        </span>
      ) : null}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        className={classes}
        onClick={onClick}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
      >
        {body}
      </button>
    );
  }

  return (
    <div className={classes} onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave}>
      {body}
    </div>
  );
}

/* --- IndexRow --- */
export interface IndexRowProps {
  indexLabel: string;
  title: string;
  subtitle?: string;
  format?: ArchiveFormat;
  status?: ReadingStatus;
  statusLabel?: string;
  progress?: number;
  meta?: string;
  onClick?: () => void;
  onPreviewStart?: (event: MouseEvent<HTMLElement>) => void;
  onPreviewEnd?: () => void;
  className?: string;
}

export function IndexRow({
  indexLabel,
  title,
  subtitle,
  format,
  status,
  statusLabel,
  progress,
  meta,
  onClick,
  onPreviewStart,
  onPreviewEnd,
  className,
}: IndexRowProps) {
  const pct = progress === undefined ? 0 : clamp01(progress) * 100;
  const content = (
    <>
      <span className="cf-index-row__num">{indexLabel}</span>
      <span className="cf-index-row__main">
        <span className="cf-index-row__title">{title}</span>
        {subtitle ? <span className="cf-index-row__subtitle">{subtitle}</span> : null}
      </span>
      <span className="cf-index-row__format">{format ? formatBadgeLabel(format) : ''}</span>
      <span className="cf-index-row__progress" aria-hidden="true">
        {progress !== undefined ? (
          <span className="cf-index-row__progress-fill" style={{ width: `${pct}%` }} />
        ) : null}
      </span>
      <span className="cf-index-row__meta">
        {status && statusLabel ? <StatusPill status={status} label={statusLabel} /> : (meta ?? '')}
      </span>
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        className={cx('cf-index-row', className)}
        onClick={onClick}
        onMouseEnter={onPreviewStart}
        onMouseLeave={onPreviewEnd}
      >
        {content}
      </button>
    );
  }

  return (
    <div
      className={cx('cf-index-row', className)}
      onMouseEnter={onPreviewStart}
      onMouseLeave={onPreviewEnd}
    >
      {content}
    </div>
  );
}

/* --- Shared dialog escape & focus-restore hook --- */
function useDialogLifecycle(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      previousFocus?.focus();
    };
  }, [open, onClose]);
}

/* --- Modal --- */
export interface ModalProps {
  open: boolean;
  title: string;
  onClose: () => void;
  size?: 'sm' | 'md' | 'lg';
  footer?: ReactNode;
  closeLabel?: string;
  children: ReactNode;
}

export function Modal({
  open,
  title,
  onClose,
  size = 'md',
  footer,
  closeLabel = 'Close',
  children,
}: ModalProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);

  useDialogLifecycle(open, onClose);

  useEffect(() => {
    if (!open || !panelRef.current) return;
    return animateDrawer(panelRef.current, { open: true, side: 'bottom' });
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="cf-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={cx('cf-dialog', `cf-dialog--${size}`)}
      >
        <div className="cf-dialog__header">
          <h2 id={titleId} className="cf-dialog__title">
            {title}
          </h2>
          <Button variant="ghost" size="sm" aria-label={closeLabel} onClick={onClose}>
            <X size={18} aria-hidden="true" />
          </Button>
        </div>
        <div className="cf-dialog__body">{children}</div>
        {footer ? <div className="cf-dialog__footer">{footer}</div> : null}
      </div>
    </div>
  );
}

/* --- Drawer --- */
export interface DrawerProps {
  open: boolean;
  title: string;
  onClose: () => void;
  side?: 'right' | 'left' | 'bottom';
  footer?: ReactNode;
  closeLabel?: string;
  children: ReactNode;
}

export function Drawer({
  open,
  title,
  onClose,
  side = 'right',
  footer,
  closeLabel = 'Close',
  children,
}: DrawerProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);

  useDialogLifecycle(open, onClose);

  useEffect(() => {
    if (!open || !panelRef.current) return;
    return animateDrawer(panelRef.current, { open: true, side });
  }, [open, side]);

  if (!open) return null;

  return (
    <div
      className={cx(
        'cf-backdrop',
        'cf-backdrop--drawer',
        side === 'left' && 'cf-backdrop--drawer-left',
        side === 'bottom' && 'cf-backdrop--drawer-bottom',
      )}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={cx(
          'cf-drawer',
          side === 'left' && 'cf-drawer--left',
          side === 'bottom' && 'cf-drawer--bottom',
        )}
      >
        <div className="cf-dialog__header">
          <h2 id={titleId} className="cf-dialog__title">
            {title}
          </h2>
          <Button variant="ghost" size="sm" aria-label={closeLabel} onClick={onClose}>
            <X size={18} aria-hidden="true" />
          </Button>
        </div>
        <div className="cf-dialog__body">{children}</div>
        {footer ? <div className="cf-dialog__footer">{footer}</div> : null}
      </div>
    </div>
  );
}

/* --- EmptyState --- */
export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({ icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div className={cx('cf-empty', className)}>
      {icon ? (
        <div className="cf-empty__icon" aria-hidden="true">
          {icon}
        </div>
      ) : null}
      <h3 className="cf-empty__title">{title}</h3>
      {description ? <p className="cf-empty__desc">{description}</p> : null}
      {action}
    </div>
  );
}

/* --- ToastHost --- */
export interface ToastItem {
  id: string;
  message: string;
  tone?: 'default' | 'info' | 'error';
}

export interface ToastHostProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
  dismissLabel?: string;
}

export function ToastHost({ toasts, onDismiss, dismissLabel = 'Dismiss' }: ToastHostProps) {
  if (toasts.length === 0) return null;

  return (
    <div className="cf-toast-host" aria-live="polite">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role={toast.tone === 'error' ? 'alert' : 'status'}
          className={cx('cf-toast', toast.tone && toast.tone !== 'default' && `cf-toast--${toast.tone}`)}
        >
          <span>{toast.message}</span>
          <button
            type="button"
            className="cf-toast__close"
            aria-label={dismissLabel}
            onClick={() => onDismiss(toast.id)}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}
