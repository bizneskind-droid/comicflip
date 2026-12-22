import type { ReactNode } from 'react';
import { PanelLeftClose, PanelLeftOpen, Plus } from 'lucide-react';
import { Button } from './primitives';

export interface NavItem {
  id: string;
  label: string;
  icon: ReactNode;
  mobile?: boolean;
}

export interface AppShellProps {
  brand?: string;
  items: NavItem[];
  activeId: string;
  onSelect: (id: string) => void;
  onImport?: () => void;
  importLabel?: string;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  expandLabel?: string;
  collapseLabel?: string;
  skipLabel?: string;
  navLabel?: string;
  footerSlot?: ReactNode;
  children: ReactNode;
}

export function AppShell({
  brand = 'ComicFlip',
  items,
  activeId,
  onSelect,
  onImport,
  importLabel = 'Import',
  collapsed = false,
  onToggleCollapse,
  expandLabel = 'Expand navigation',
  collapseLabel = 'Collapse navigation',
  skipLabel = 'Skip to content',
  navLabel = 'Primary navigation',
  footerSlot,
  children,
}: AppShellProps) {
  const mobileItems = items.filter((item) => item.mobile !== false).slice(0, 4);

  return (
    <div className="cf-shell">
      <a href="#main-content" className="skip-link">
        {skipLabel}
      </a>

      <aside
        className={collapsed ? 'cf-rail cf-rail--collapsed' : 'cf-rail'}
        aria-label={navLabel}
      >
        <div className="cf-rail__top">
          {!collapsed ? (
            <div className="cf-rail__brand">
              <span className="cf-rail__brand-mark" aria-hidden="true" />
              <span>{brand}</span>
            </div>
          ) : (
            <span className="cf-rail__brand-mark" aria-hidden="true" />
          )}
          {onToggleCollapse ? (
            <button
              type="button"
              className="cf-rail__toggle"
              aria-label={collapsed ? expandLabel : collapseLabel}
              aria-expanded={!collapsed}
              onClick={onToggleCollapse}
            >
              {collapsed ? (
                <PanelLeftOpen size={18} aria-hidden="true" />
              ) : (
                <PanelLeftClose size={18} aria-hidden="true" />
              )}
            </button>
          ) : null}
        </div>

        <nav className="cf-rail__nav">
          {items.map((item) => {
            const active = item.id === activeId;
            return (
              <button
                key={item.id}
                type="button"
                className={active ? 'cf-rail__item cf-rail__item--active' : 'cf-rail__item'}
                aria-current={active ? 'page' : undefined}
                title={collapsed ? item.label : undefined}
                onClick={() => onSelect(item.id)}
              >
                {item.icon}
                {!collapsed ? <span>{item.label}</span> : <span className="sr-only">{item.label}</span>}
              </button>
            );
          })}
        </nav>

        <div className="cf-rail__footer">
          {onImport ? (
            <Button
              variant="primary"
              size={collapsed ? 'sm' : 'md'}
              aria-label={collapsed ? importLabel : undefined}
              iconLeft={<Plus size={16} aria-hidden="true" />}
              onClick={onImport}
            >
              {!collapsed ? importLabel : null}
            </Button>
          ) : null}
          {!collapsed ? footerSlot : null}
        </div>
      </aside>

      <main id="main-content" className="cf-shell__main">
        {children}
      </main>

      <nav className="cf-bottom-bar" aria-label={navLabel}>
        {mobileItems.map((item) => {
          const active = item.id === activeId;
          return (
            <button
              key={item.id}
              type="button"
              className={
                active
                  ? 'cf-bottom-bar__item cf-bottom-bar__item--active'
                  : 'cf-bottom-bar__item'
              }
              aria-current={active ? 'page' : undefined}
              onClick={() => onSelect(item.id)}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          );
        })}
        {onImport ? (
          <button
            type="button"
            className="cf-bottom-bar__import"
            aria-label={importLabel}
            onClick={onImport}
          >
            <Plus size={20} aria-hidden="true" />
          </button>
        ) : null}
      </nav>
    </div>
  );
}
