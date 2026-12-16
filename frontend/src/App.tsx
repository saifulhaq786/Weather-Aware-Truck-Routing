import { type ComponentType, Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { Truck } from 'lucide-react';
import { LandingPage } from './components/landing/LandingPage';
import { type GoldenPreset, useTripStore } from './store/useTripStore';

type AppRoute = 'landing' | 'dashboard';
type DashboardComponent = ComponentType<{ onNavigateHome?: () => void }>;

function importCommandCenterModule() {
  return import('./components/layout/CommandCenterLayout');
}

let dashboardModulePromise: Promise<{ default: DashboardComponent }> | null = null;
let ResolvedCommandCenterLayout: DashboardComponent | null = null;

const loadCommandCenter = () => {
  if (!dashboardModulePromise) {
    dashboardModulePromise = importCommandCenterModule().then((mod) => {
      ResolvedCommandCenterLayout = mod.CommandCenterLayout;
      return { default: mod.CommandCenterLayout };
    });
  }
  return dashboardModulePromise;
};

const LazyCommandCenterLayout = lazy(() => loadCommandCenter());

function getRouteFromPathname(pathname: string): AppRoute {
  if (pathname === '/dashboard' || pathname.startsWith('/dashboard/')) {
    return 'dashboard';
  }
  return 'landing';
}

function DashboardLoadingShell() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex h-[100dvh] w-screen flex-col items-center justify-center gap-3 bg-[var(--surface-canvas)] text-[var(--text-primary)]"
    >
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-600 text-white shadow-md">
        <Truck aria-hidden="true" className="h-6 w-6" />
      </div>
      <p className="text-sm font-semibold">Loading Dispatch Map &amp; Risk Engine…</p>
    </div>
  );
}

export function App() {
  const syncSystemTheme = useTripStore((s) => s.syncSystemTheme);
  const [route, setRoute] = useState<AppRoute>(() =>
    typeof window !== 'undefined' ? getRouteFromPathname(window.location.pathname) : 'landing'
  );

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const onThemeChange = () => syncSystemTheme();
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'spotter-color-scheme') syncSystemTheme();
    };
    const onPopState = () => {
      setRoute(getRouteFromPathname(window.location.pathname));
    };

    mq?.addEventListener('change', onThemeChange);
    window.addEventListener('storage', onStorage);
    window.addEventListener('popstate', onPopState);
    return () => {
      mq?.removeEventListener('change', onThemeChange);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('popstate', onPopState);
    };
  }, [syncSystemTheme]);

  // Idle-prefetch the MapLibre dashboard chunk while user reads the landing page
  useEffect(() => {
    if (route !== 'landing') return;
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === 'function') {
      const id = win.requestIdleCallback(() => void loadCommandCenter(), { timeout: 1000 });
      return () => win.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(() => void loadCommandCenter(), 300);
    return () => window.clearTimeout(timer);
  }, [route]);

  useEffect(() => {
    document.title =
      route === 'dashboard'
        ? 'Dashboard | Spotter — Weather-Aware Truck Routing'
        : 'Spotter — Weather-Aware Commercial Truck Routing';
  }, [route]);

  const navigate = useCallback((target: AppRoute) => {
    const nextPath = target === 'dashboard' ? '/dashboard' : '/';
    if (window.location.pathname !== nextPath) {
      window.history.pushState(null, '', nextPath);
    }
    if (target === 'dashboard') {
      void loadCommandCenter();
    }
    setRoute(target);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const handleLaunchPreset = useCallback(
    (preset: GoldenPreset) => {
      void loadCommandCenter();
      void useTripStore.getState().applyGoldenPreset(preset);
      navigate('dashboard');
    },
    [navigate]
  );

  if (route === 'dashboard') {
    const ActiveDashboard = ResolvedCommandCenterLayout ?? LazyCommandCenterLayout;
    return (
      <Suspense fallback={<DashboardLoadingShell />}>
        <ActiveDashboard onNavigateHome={() => navigate('landing')} />
      </Suspense>
    );
  }

  return (
    <LandingPage
      onNavigateDashboard={() => navigate('dashboard')}
      onLaunchPreset={handleLaunchPreset}
      onPreloadDashboard={() => {
        void loadCommandCenter();
      }}
    />
  );
}

export default App;
