import { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, Edit3, Truck } from 'lucide-react';
import { pingHealthWarmup } from '../../api/trips';
import { useTripStore } from '../../store/useTripStore';
import { TripInputForm } from '../input/TripInputForm';
import { RouteMap } from '../map/RouteMap';
import { GoldenPresetsBar } from '../routes/GoldenPresetsBar';
import { RouteCardList } from '../routes/RouteCardList';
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

export function CommandCenterLayout() {
  const isDesktop = useIsDesktop();
  const analysis = useTripStore((s) => s.analysis);
  const origin = useTripStore((s) => s.origin);
  const destination = useTripStore((s) => s.destination);
  const loadWeightLbs = useTripStore((s) => s.loadWeightLbs);
  const intervalMiles = useTripStore((s) => s.intervalMiles);
  const error = useTripStore((s) => s.error);
  const clearError = useTripStore((s) => s.clearError);
  const runAnalysis = useTripStore((s) => s.runAnalysis);
  const syncSystemTheme = useTripStore((s) => s.syncSystemTheme);

  const [formCollapsed, setFormCollapsed] = useState(false);
  const [mobileSnap, setMobileSnap] = useState<MobileSnap>('half');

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

  return (
    <div className="relative flex h-[100dvh] w-screen flex-col overflow-hidden bg-slate-50 text-slate-900 lg:flex-row dark:bg-slate-950 dark:text-slate-100">
      {/* Desktop Sidebar Rail */}
      {isDesktop && (
        <aside
          aria-label="Trip controls and route recommendations"
          className="flex h-full w-[420px] shrink-0 flex-col border-r border-slate-300 bg-white dark:border-slate-800 dark:bg-slate-950"
        >
          <header className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-600 text-white shadow-sm">
                <Truck aria-hidden="true" className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-sm font-bold tracking-tight">Spotter Truck Routing</h1>
                <p className="text-[11px] opacity-70">Weather, Load &amp; Time Risk Engine</p>
              </div>
            </div>

            {analysis && (
              <button
                type="button"
                onClick={() => setFormCollapsed(!formCollapsed)}
                aria-expanded={!formCollapsed}
                className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
              >
                <Edit3 aria-hidden="true" className="h-3.5 w-3.5 text-sky-400" />
                {formCollapsed ? 'Edit Trip' : 'Hide Form'}
              </button>
            )}
          </header>

          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            {analysis && formCollapsed && (
              <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-100/80 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900">
                <div className="min-w-0">
                  <div className="truncate font-semibold">
                    {origin?.label.split(',')[0]} → {destination?.label.split(',')[0]}
                  </div>
                  <div className="font-mono-num text-[11px] opacity-70">
                    {loadWeightLbs.toLocaleString()} lb · {intervalMiles} mi checkpoints
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setFormCollapsed(false)}
                  className="ml-2 shrink-0 text-xs font-semibold text-sky-500 hover:underline"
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

            <RouteCardList />

            {!analysis && showDemoPresets && <GoldenPresetsBar compact />}
          </div>

          <footer className="border-t border-slate-200 px-4 py-2 text-[10px] opacity-65 dark:border-slate-800">
            Weather: Open-Meteo (CC BY 4.0) · Geocoding: Geoapify · Map: OpenFreeMap © OSM
          </footer>
        </aside>
      )}

      {/* Main Map Stage */}
      <main className="relative flex-1 overflow-hidden">
        <RouteMap />

        {/* Mobile Floating Top Trip Summary Bar */}
        {!isDesktop && (
          <div className="pointer-events-none absolute top-3 right-14 left-12 z-20 flex justify-center">
            <button
              type="button"
              onClick={() => setMobileSnap('full')}
              className="pointer-events-auto truncate rounded-full border border-slate-300/90 bg-white/92 px-3 py-1.5 text-xs font-semibold shadow-md backdrop-blur dark:border-slate-700/80 dark:bg-slate-900/92"
            >
              {origin?.label.split(',')[0] ?? 'Origin'} →{' '}
              {destination?.label.split(',')[0] ?? 'Destination'} ·{' '}
              {(loadWeightLbs / 1000).toFixed(0)}k lb
            </button>
          </div>
        )}
      </main>

      {/* Mobile 3-Snap Bottom Sheet */}
      {!isDesktop && (
        <section
          aria-label="Mobile trip drawer"
          className={`fixed right-0 bottom-0 left-0 z-30 flex flex-col rounded-t-2xl border-t border-slate-300 bg-white shadow-2xl transition-[height] duration-200 dark:border-slate-700 dark:bg-slate-950 ${mobileHeightClass}`}
        >
          <button
            type="button"
            onClick={cycleMobileSnap}
            aria-label="Toggle mobile route drawer size"
            className="flex w-full items-center justify-between border-b border-slate-200 px-4 py-2.5 text-xs font-bold dark:border-slate-800"
          >
            <span>
              {analysis
                ? `Recommended: ${analysis.routes.find((r) => r.is_recommended)?.label ?? ''}`
                : 'Plan Weather-Aware Route'}
            </span>
            {mobileSnap === 'full' ? (
              <ChevronDown aria-hidden="true" className="h-4 w-4" />
            ) : (
              <ChevronUp aria-hidden="true" className="h-4 w-4" />
            )}
          </button>

          <div className="flex-1 space-y-4 overflow-y-auto p-3.5">
            {error && (
              <ErrorBanner
                message={error.message}
                onRetry={() => void runAnalysis()}
                onDismiss={clearError}
              />
            )}
            <RouteCardList />
            {mobileSnap === 'full' && (
              <>
                <TripInputForm onSubmitted={() => setMobileSnap('half')} />
                {!analysis && showDemoPresets && <GoldenPresetsBar compact />}
              </>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
