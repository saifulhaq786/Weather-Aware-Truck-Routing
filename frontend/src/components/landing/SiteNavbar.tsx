import { ArrowRight, Menu, Moon, Sun, Truck } from 'lucide-react';
import { type MouseEvent, useCallback, useEffect, useRef, useState } from 'react';
import { useTripStore } from '../../store/useTripStore';

interface SiteNavbarProps {
  onNavigateDashboard: () => void;
  onPreloadDashboard: () => void;
}

const NAV_ITEMS = [
  { href: '#top', label: 'Overview', isCurrent: true },
  { href: '#corridors', label: 'Corridors', isCurrent: false },
  { href: '#risk-matrix', label: 'Risk Matrix', isCurrent: false },
  { href: '#architecture', label: 'Architecture', isCurrent: false },
  { href: '#faq', label: 'FAQ', isCurrent: false },
];

export function SiteNavbar({ onNavigateDashboard, onPreloadDashboard }: SiteNavbarProps) {
  const resolvedTheme = useTripStore((s) => s.resolvedTheme);
  const toggleTheme = useTripStore((s) => s.toggleTheme);

  const headerRef = useRef<HTMLElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);

  const [isWide, setIsWide] = useState(true);
  const [fallbackOpen, setFallbackOpen] = useState(false);

  const supportsPopover =
    typeof HTMLElement !== 'undefined' && Object.hasOwn(HTMLElement.prototype, 'popover');

  const syncLayout = useCallback(() => {
    const header = headerRef.current;
    const inner = innerRef.current;
    const menu = menuRef.current;
    if (!header || !inner || !menu) return;

    const wasOpen = supportsPopover && menu.matches(':popover-open');
    header.classList.add('is-measuring');
    header.classList.add('is-wide');
    menu.removeAttribute('popover');

    // Measure natural single-row fit without hardcoded viewport breakpoints
    const fitsInline = inner.scrollWidth <= inner.clientWidth + 1;

    setIsWide(fitsInline);
    if (!fitsInline) {
      header.classList.remove('is-wide');
      if (supportsPopover) {
        menu.setAttribute('popover', 'auto');
        if (wasOpen) {
          menu.showPopover();
        }
      }
    } else {
      setFallbackOpen(false);
    }

    requestAnimationFrame(() => {
      header.classList.remove('is-measuring');
    });
  }, [supportsPopover]);

  useEffect(() => {
    syncLayout();
    if (typeof ResizeObserver === 'undefined') return;
    const inner = innerRef.current;
    const menu = menuRef.current;
    if (!inner || !menu) return;

    const observer = new ResizeObserver(() => syncLayout());
    observer.observe(inner);
    observer.observe(menu);
    return () => observer.disconnect();
  }, [syncLayout]);

  const handleLinkClick = () => {
    if (supportsPopover && menuRef.current?.matches(':popover-open')) {
      menuRef.current.hidePopover();
    }
    setFallbackOpen(false);
  };

  const handleDashboardClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    handleLinkClick();
    onNavigateDashboard();
  };

  const handleMenuToggleClick = () => {
    if (!supportsPopover) {
      setFallbackOpen((prev) => !prev);
    }
  };

  return (
    <header ref={headerRef} className={`site-header ${isWide ? 'is-wide' : ''}`}>
      <div ref={innerRef} className="header-inner">
        <a
          href="#top"
          className="inline-flex min-h-10 items-center gap-2 rounded-lg text-left no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 sm:gap-2.5"
        >
          <span className="aqua-primary-btn flex h-8 w-8 items-center justify-center rounded-xl text-white shadow-sm sm:h-9 sm:w-9">
            <Truck aria-hidden="true" className="h-4 w-4 sm:h-5 sm:w-5" />
          </span>
          <span className="flex flex-col leading-tight">
            <span className="text-sm font-bold tracking-tight text-[var(--text-primary)]">
              Spotter
              <span className="hidden sm:inline"> Routing</span>
            </span>
            <span className="hidden text-[11px] font-medium text-[var(--text-muted)] sm:block">
              Freight Weather Engine
            </span>
          </span>
        </a>

        <nav className="site-nav" aria-label="Primary">
          <button
            type="button"
            className="menu-button"
            popoverTarget="spotter-site-menu"
            popoverTargetAction="toggle"
            aria-controls="spotter-site-menu"
            aria-expanded={!supportsPopover ? fallbackOpen : undefined}
            onClick={handleMenuToggleClick}
          >
            <Menu aria-hidden="true" className="h-4 w-4" />
            <span>Menu</span>
          </button>

          <ul
            ref={menuRef}
            id="spotter-site-menu"
            className={`site-menu ${!supportsPopover && !isWide && fallbackOpen ? 'site-menu-fallback-open' : ''} ${!supportsPopover && !isWide && !fallbackOpen ? 'hidden' : ''}`}
          >
            {NAV_ITEMS.map((item) => (
              <li key={item.href}>
                <a
                  href={item.href}
                  aria-current={item.isCurrent ? 'page' : undefined}
                  onClick={handleLinkClick}
                  className="site-nav-link"
                >
                  {item.label}
                </a>
              </li>
            ))}
          </ul>

          <button
            type="button"
            onClick={toggleTheme}
            data-testid="theme-toggle-btn"
            aria-label={
              resolvedTheme === 'dark'
                ? 'Switch to light color theme'
                : 'Switch to dark color theme'
            }
            className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-primary)] transition hover:bg-[var(--surface-elevated)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500"
          >
            {resolvedTheme === 'dark' ? (
              <Sun aria-hidden="true" className="h-4 w-4 text-amber-400" />
            ) : (
              <Moon aria-hidden="true" className="h-4 w-4" />
            )}
          </button>

          <a
            href="/dashboard"
            data-testid="nav-open-dashboard"
            onPointerEnter={onPreloadDashboard}
            onFocus={onPreloadDashboard}
            onClick={handleDashboardClick}
            className="aqua-primary-btn inline-flex min-h-9 items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold text-white no-underline shadow-sm transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500 sm:min-h-10 sm:gap-1.5 sm:px-3.5 sm:py-2 sm:text-sm"
          >
            <span>
              <span className="hidden sm:inline">Open </span>Dashboard
            </span>
            <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
          </a>
        </nav>
      </div>
    </header>
  );
}
