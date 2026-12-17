import { type MouseEvent, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Edit3,
  History,
  List,
  Navigation,
  Truck,
} from 'lucide-react';
import { pingHealthWarmup } from '../../api/trips';
import { useTripStore } from '../../store/useTripStore';
import { TripInputForm } from '../input/TripInputForm';
import { RouteMap } from '../map/RouteMap';
import { DirectionsPanel } from '../routes/DirectionsPanel';
import { GoldenPresetsBar } from '../routes/GoldenPresetsBar';
import { RouteCardList } from '../routes/RouteCardList';
import { CorridorDashboardBar } from './CorridorDashboardBar';
import { ErrorBanner } from './ErrorBanner';

type MobileSnap = 'peek' | 'half' | 'full';

function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    return window.matchMedia?.('(min-width: 1024px)').matches ?? window.innerWidth >= 1024;
  });

  useEffect(() => {
    const mq = window.matchMedia?.('(min-width: 1024px)');
    if (!mq) return;
    setIsDesktop(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return isDesktop;
}

interface CommandCenterLayoutProps {
  onNavigateHome?: () => void;
}

export function CommandCenterLayout({ onNavigateHome }: CommandCenterLayoutProps) {
  const isDesktop = useIsDesktop();
  const analysis = useTripStore((s) => s.analysis);
  const origin = useTripStore((s) => s.origin);
  const destination = useTripStore((s) => s.destination);
  const loadWeightLbs = useTripStore((s) => s.loadWeightLbs);
  const intervalMiles = useTripStore((s) => s.intervalMiles);
  const error = useTripStore((s) => s.error);
  const isLoading = useTripStore((s) => s.isLoading);
  const hasUrlHydratedTrip = useTripStore((s) => s.hasUrlHydratedTrip);
  const recentTrips = useTripStore((s) => s.recentTrips);
  const selectedRouteId = useTripStore((s) => s.selectedRouteId);
  const sidebarTab = useTripStore((s) => s.sidebarTab);
  const activeStepIndex = useTripStore((s) => s.activeStepIndex);
  const clearError = useTripStore((s) => s.clearError);
  const runAnalysis = useTripStore((s) => s.runAnalysis);
  const loadRecentTrip = useTripStore((s) => s.loadRecentTrip);
  const setSidebarTab = useTripStore((s) => s.setSidebarTab);
  const syncSystemTheme = useTripStore((s) => s.syncSystemTheme);

  const [formCollapsed, setFormCollapsed] = useState(false);
  const [mobileSnap, setMobileSnap] = useState<MobileSnap>('half');
  const hydratedRunStartedRef = useRef(false);

  const activeRouteDirectionsCount =
    (
      analysis?.routes.find(
        (r) => r.route_id === (selectedRouteId ?? analysis.recommended_route_id)
      ) ?? analysis?.routes[0]
    )?.directions?.length ?? 0;

  useEffect(() => {
    if (!isDesktop && activeStepIndex !== null) {
      setMobileSnap('peek');
    }
  }, [isDesktop, activeStepIndex]);

  useEffect(() => {
    if (
      hasUrlHydratedTrip &&
      !hydratedRunStartedRef.current &&
      origin &&
      destination &&
      !analysis
    ) {
      hydratedRunStartedRef.current = true;
      void runAnalysis();
    }
  }, [hasUrlHydratedTrip, origin, destination, analysis, runAnalysis]);

  useEffect(() => {
    pingHealthWarmup();
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const onChange = () => syncSystemTheme();
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'spotter-color-scheme') syncSystemTheme();
    };
    mq?.addEventListener('change', onChange);
    window.addEventListener('storage', onStorage);
    return () => {
      mq?.removeEventListener('change', onChange);
      window.removeEventListener('storage', onStorage);
    };
  }, [syncSystemTheme]);

  useEffect(() => {
    if (analysis) {
      setFormCollapsed(true);
      setMobileSnap('half');
    }
  }, [analysis]);

  const showDemoPresets =
    (import.meta.env.VITE_ENABLE_DEMO_PRESETS as string | undefined) !== 'false';

  const mobileHeightClass =
    mobileSnap === 'peek' ? 'h-[120px]' : mobileSnap === 'half' ? 'h-[52dvh]' : 'h-[88dvh]';

  const cycleMobileSnap = () => {
    setMobileSnap((prev) => (prev === 'peek' ? 'half' : prev === 'half' ? 'full' : 'peek'));
  };

  const handleHomeClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    if (!onNavigateHome) return;
    e.preventDefault();
    onNavigateHome();
  };

  return (
    <div className="bg-whitish-canvas relative flex h-[100dvh] w-screen flex-col overflow-hidden lg:flex-row">
      {/* Desktop Sidebar Rail */}
      {isDesktop && (
        <aside
          aria-label="Trip controls and route recommendations"
          className="glass-surface flex h-full w-[420px] shrink-0 flex-col border-y-0 border-l-0"
        >
          <header className="flex items-center justify-between border-b border-sky-100/90 px-4 py-3 dark:border-slate-800">
            <a
              href="/"
              data-testid="back-to-home-link"
              onClick={handleHomeClick}
              aria-label="Spotter Truck Routing — Global weather dispatch console"
              className="group flex items-center gap-2.5 rounded-lg text-left no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500"
            >
              <div className="aqua-primary-btn flex h-9 w-9 items-center justify-center rounded-xl text-white shadow-sm transition">
                <Truck aria-hidden="true" className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-sm font-bold tracking-tight text-[#0f2537] dark:text-slate-100">
                  Spotter Truck Routing
                </h1>
                <p className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0369a1] dark:text-cyan-400">
                  {onNavigateHome ? (
                    <>
                      <ArrowLeft aria-hidden="true" className="h-3 w-3" />
                      Landing Overview
                    </>
                  ) : (
                    'Global Weather Dispatch'
                  )}
                </p>
              </div>
            </a>

            {analysis && (
              <button
                type="button"
                onClick={() => setFormCollapsed(!formCollapsed)}
                aria-expanded={!formCollapsed}
                className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-sky-200 bg-white/85 px-2.5 py-1 text-xs font-semibold text-[#0369a1] transition hover:border-cyan-500 hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-900 dark:text-cyan-300 dark:hover:bg-slate-800"
              >
                <Edit3
                  aria-hidden="true"
                  className="h-3.5 w-3.5 text-[#0284c7] dark:text-cyan-400"
                />
                {formCollapsed ? 'Edit Trip' : 'Hide Form'}
              </button>
            )}
          </header>

          <div className="scroller flex-1 space-y-4 overflow-y-auto p-4">
            {analysis && formCollapsed && (
              <div className="aqua-kpi-card flex items-center justify-between rounded-xl px-3 py-2.5 text-xs">
                <div className="min-w-0">
                  <div className="truncate font-semibold text-[#0f2537] dark:text-slate-100">
                    {origin?.label.split(',')[0]} → {destination?.label.split(',')[0]}
                  </div>
                  <div className="font-mono-num text-[11px] text-[#47647a] dark:text-slate-400">
                    {loadWeightLbs.toLocaleString()} lb · {intervalMiles} mi checkpoints
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setFormCollapsed(false)}
                  className="ml-2 shrink-0 text-xs font-semibold text-[#0369a1] hover:underline dark:text-cyan-400"
                >
                  Change
                </button>
              </div>
            )}

            {(!analysis || !formCollapsed) && (
              <TripInputForm onSubmitted={() => setFormCollapsed(true)} />
            )}

            {error && (
              <ErrorBanner
                message={error.message}
                onRetry={() => void runAnalysis()}
                onDismiss={clearError}
              />
            )}

            {analysis && (
              <div
                role="tablist"
                aria-label="Sidebar corridor view"
                className="grid grid-cols-2 gap-1 rounded-xl border border-sky-200/80 bg-slate-100/80 p-1 dark:border-slate-800 dark:bg-slate-900/80"
              >
                <button
                  type="button"
                  role="tab"
                  data-testid="sidebar-tab-routes"
                  aria-selected={sidebarTab === 'routes'}
                  onClick={() => setSidebarTab('routes')}
                  className={`inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition ${
                    sidebarTab === 'routes'
                      ? 'bg-white text-[#0369a1] shadow-xs dark:bg-slate-800 dark:text-cyan-300'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  <List aria-hidden="true" className="h-3.5 w-3.5" />
                  Routes ({analysis.routes.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  data-testid="sidebar-tab-directions"
                  aria-selected={sidebarTab === 'directions'}
                  onClick={() => setSidebarTab('directions')}
                  className={`inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition ${
                    sidebarTab === 'directions'
                      ? 'bg-white text-[#0369a1] shadow-xs dark:bg-slate-800 dark:text-cyan-300'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  <Navigation aria-hidden="true" className="h-3.5 w-3.5" />
                  Directions ({activeRouteDirectionsCount})
                </button>
              </div>
            )}

            {sidebarTab === 'directions' && analysis ? <DirectionsPanel /> : <RouteCardList />}

            {!analysis && recentTrips.length > 0 && (
              <div
                data-testid="recent-trips-list"
                className="glass-surface rounded-2xl p-3.5 shadow-sm"
              >
                <div className="flex items-center gap-1.5 text-xs font-bold tracking-wide text-[#0369a1] uppercase dark:text-cyan-300">
                  <History aria-hidden="true" className="h-3.5 w-3.5" />
                  Recent Corridors
                </div>
                <div className="mt-2 flex flex-col gap-1.5">
                  {recentTrips.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      disabled={isLoading}
                      onClick={() => void loadRecentTrip(item)}
                      className="flex min-h-10 flex-col items-start rounded-xl border border-sky-100 bg-white/85 px-3 py-1.5 text-left transition hover:border-cyan-500/70 hover:bg-sky-50/90 disabled:opacity-50 dark:border-slate-800 dark:bg-slate-950/60 dark:hover:border-cyan-500"
                    >
                      <span className="w-full truncate text-xs font-bold text-[#0f2537] dark:text-slate-100">
                        {item.origin.label.split(',')[0]} → {item.destination.label.split(',')[0]}
                      </span>
                      <span className="font-mono-num text-[11px] text-[#47647a] dark:text-slate-400">
                        {(item.loadWeightLbs / 1000).toFixed(0)}k lb · {item.intervalMiles} mi
                        spacing
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {!analysis && showDemoPresets && <GoldenPresetsBar compact />}
          </div>

          <footer className="border-t border-sky-100/90 px-4 py-2 text-[10px] text-[#47647a] dark:border-slate-800 dark:text-slate-400">
            Weather: Open-Meteo · Routing: TomTom/HERE/OSRM · Map: OpenFreeMap © OSM &amp; Esri
          </footer>
        </aside>
      )}

      {/* Main Workspace: Top KPI Dashboard + Full-World Interactive Map */}
      <main className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <CorridorDashboardBar />

        <div className="relative min-h-0 flex-1 overflow-hidden">
          <RouteMap />

          {!isDesktop && mobileSnap === 'peek' && (
            <div className="pointer-events-auto absolute right-3 bottom-4 left-3 z-20 flex justify-center">
              <button
                type="button"
                onClick={() => setMobileSnap('full')}
                className="glass-surface inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold text-[#0369a1] shadow-lg dark:text-cyan-300"
              >
                <Edit3
                  aria-hidden="true"
                  className="h-3.5 w-3.5 text-[#0284c7] dark:text-cyan-400"
                />
                {origin?.label.split(',')[0] ?? 'Origin'} →{' '}
                {destination?.label.split(',')[0] ?? 'Destination'} ·{' '}
                {(loadWeightLbs / 1000).toFixed(0)}k lb
              </button>
            </div>
          )}
        </div>
      </main>

      {/* Mobile 3-Snap Bottom Sheet */}
      {!isDesktop && (
        <section
          aria-label="Mobile trip drawer"
          className={`fixed right-0 bottom-0 left-0 z-30 flex flex-col rounded-t-2xl border-t border-sky-200/90 bg-white/95 shadow-2xl backdrop-blur-md transition-[height] duration-200 dark:border-slate-700 dark:bg-slate-950/95 ${mobileHeightClass}`}
        >
          <div className="flex w-full items-center justify-between border-b border-sky-100 px-3 py-2 dark:border-slate-800">
            <a
              href="/"
              onClick={handleHomeClick}
              aria-label="Return to landing overview"
              className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-lg border border-sky-200 px-2 text-[11px] font-semibold text-[#0369a1] no-underline hover:bg-sky-50 dark:border-slate-700 dark:text-cyan-300 dark:hover:bg-slate-800"
            >
              <ArrowLeft aria-hidden="true" className="h-3 w-3" />
              Home
            </a>
            <button
              type="button"
              onClick={cycleMobileSnap}
              aria-label="Toggle mobile route drawer size"
              className="flex min-w-0 flex-1 items-center justify-end gap-2 pl-2 text-xs font-bold text-[#0f2537] dark:text-slate-100"
            >
              <span className="truncate">
                {analysis
                  ? `Recommended: ${analysis.routes.find((r) => r.is_recommended)?.label ?? ''}`
                  : 'Plan Weather-Aware Route'}
              </span>
              {mobileSnap === 'full' ? (
                <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0" />
              ) : (
                <ChevronUp aria-hidden="true" className="h-4 w-4 shrink-0" />
              )}
            </button>
          </div>

          <div className="scroller flex-1 space-y-4 overflow-y-auto p-3.5">
            {error && (
              <ErrorBanner
                message={error.message}
                onRetry={() => void runAnalysis()}
                onDismiss={clearError}
              />
            )}
            {analysis && (
              <div
                role="tablist"
                aria-label="Mobile corridor view"
                className="grid grid-cols-2 gap-1 rounded-xl border border-sky-200/80 bg-slate-100/80 p-1 dark:border-slate-800 dark:bg-slate-900/80"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={sidebarTab === 'routes'}
                  onClick={() => setSidebarTab('routes')}
                  className={`inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition ${
                    sidebarTab === 'routes'
                      ? 'bg-white text-[#0369a1] shadow-xs dark:bg-slate-800 dark:text-cyan-300'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <List aria-hidden="true" className="h-3.5 w-3.5" />
                  Routes ({analysis.routes.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={sidebarTab === 'directions'}
                  onClick={() => setSidebarTab('directions')}
                  className={`inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition ${
                    sidebarTab === 'directions'
                      ? 'bg-white text-[#0369a1] shadow-xs dark:bg-slate-800 dark:text-cyan-300'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <Navigation aria-hidden="true" className="h-3.5 w-3.5" />
                  Directions ({activeRouteDirectionsCount})
                </button>
              </div>
            )}
            {sidebarTab === 'directions' && analysis ? <DirectionsPanel /> : <RouteCardList />}
            {(!analysis || mobileSnap === 'full') && (
              <>
                <TripInputForm onSubmitted={() => setMobileSnap('half')} />
                {!analysis && recentTrips.length > 0 && (
                  <div className="glass-surface rounded-2xl p-3 shadow-sm">
                    <div className="flex items-center gap-1.5 text-xs font-bold tracking-wide text-[#0369a1] uppercase dark:text-cyan-300">
                      <History aria-hidden="true" className="h-3.5 w-3.5" />
                      Recent Corridors
                    </div>
                    <div className="mt-2 flex flex-col gap-1.5">
                      {recentTrips.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          disabled={isLoading}
                          onClick={() => void loadRecentTrip(item)}
                          className="flex min-h-10 flex-col items-start rounded-xl border border-sky-100 bg-white/85 px-3 py-1.5 text-left transition hover:border-cyan-500/70 disabled:opacity-50 dark:border-slate-800 dark:bg-slate-950/60"
                        >
                          <span className="w-full truncate text-xs font-bold text-[#0f2537] dark:text-slate-100">
                            {item.origin.label.split(',')[0]} →{' '}
                            {item.destination.label.split(',')[0]}
                          </span>
                          <span className="font-mono-num text-[11px] text-[#47647a] dark:text-slate-400">
                            {(item.loadWeightLbs / 1000).toFixed(0)}k lb · {item.intervalMiles} mi
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {!analysis && showDemoPresets && <GoldenPresetsBar compact />}
              </>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
