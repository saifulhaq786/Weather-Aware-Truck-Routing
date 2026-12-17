import { useEffect, useMemo } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Compass,
  ExternalLink,
  Pause,
  Play,
  Wind,
  X,
} from 'lucide-react';
import type { NavigationStep, RouteOption } from '../../api/types';
import { useTripStore } from '../../store/useTripStore';
import { buildGoogleMapsDirectionsUrl } from '../../utils/exportBrief';
import { formatDurationSeconds } from '../../utils/formatters';
import { ManeuverIcon } from '../routes/ManeuverIcon';

export function NavigationHudBanner() {
  const analysis = useTripStore((s) => s.analysis);
  const selectedRouteId = useTripStore((s) => s.selectedRouteId);
  const activeStepIndex = useTripStore((s) => s.activeStepIndex);
  const isAutoDriving = useTripStore((s) => s.isAutoDriving);
  const mapPickTarget = useTripStore((s) => s.mapPickTarget);

  const nextNavigationStep = useTripStore((s) => s.nextNavigationStep);
  const prevNavigationStep = useTripStore((s) => s.prevNavigationStep);
  const setIsAutoDriving = useTripStore((s) => s.setIsAutoDriving);
  const exitNavigation = useTripStore((s) => s.exitNavigation);

  const activeRoute: RouteOption | null = useMemo(() => {
    if (!analysis) return null;
    return (
      analysis.routes.find((r) => r.route_id === selectedRouteId) ??
      analysis.routes.find((r) => r.route_id === analysis.recommended_route_id) ??
      analysis.routes[0] ??
      null
    );
  }, [analysis, selectedRouteId]);

  const steps: NavigationStep[] = activeRoute?.directions ?? [];
  const step = activeStepIndex !== null ? steps[activeStepIndex] : undefined;
  const nextStep = activeStepIndex !== null ? steps[activeStepIndex + 1] : undefined;

  useEffect(() => {
    if (activeStepIndex === null) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'Escape') {
        exitNavigation();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setIsAutoDriving(false);
        nextNavigationStep();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setIsAutoDriving(false);
        prevNavigationStep();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeStepIndex, exitNavigation, nextNavigationStep, prevNavigationStep, setIsAutoDriving]);

  if (!analysis || !step || !activeRoute || mapPickTarget || activeStepIndex === null) {
    return null;
  }

  return (
    <div
      data-testid="navigation-hud-banner"
      role="region"
      aria-label="Active turn-by-turn navigation guidance"
      className="pointer-events-auto flex w-[min(92vw,26rem)] flex-col overflow-hidden rounded-2xl border border-emerald-400/40 bg-[#064e3b]/95 text-white shadow-2xl backdrop-blur-md"
    >
      <div className="flex items-start gap-3 p-3">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-400/20 text-emerald-200 ring-1 ring-emerald-300/35">
          <ManeuverIcon maneuver={step.maneuver} className="h-6 w-6" />
        </div>

        <div className="min-w-0 flex-1">
          <div className="font-mono-num flex flex-wrap items-center gap-2 text-xs text-emerald-200">
            <span className="font-bold">
              {step.maneuver === 'arrive'
                ? 'Destination'
                : `${step.distance_miles.toFixed(1)} mi · ${formatDurationSeconds(step.duration_seconds)}`}
            </span>
            <span className="inline-flex items-center gap-1 opacity-85">
              <Compass aria-hidden="true" className="h-3 w-3" />
              {Math.round(step.bearing_deg)}°
            </span>
            {step.weather_risk !== 'LOW' && (
              <span className="inline-flex items-center gap-1 rounded bg-amber-400/25 px-1.5 py-0.5 text-[10px] font-bold text-amber-100">
                <Wind aria-hidden="true" className="h-2.5 w-2.5" />
                {step.weather_risk.replace('_', ' ')} ({step.wind_mph.toFixed(0)} mph)
              </span>
            )}
          </div>
          <p className="mt-0.5 text-sm leading-snug font-bold text-white">{step.instruction}</p>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <a
            href={buildGoogleMapsDirectionsUrl(analysis.origin, analysis.destination, activeRoute)}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Open optimal route in Google Maps"
            title="Open optimal route in Google Maps"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-white/10 text-emerald-100 no-underline hover:bg-white/20"
          >
            <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
          </a>
          <button
            type="button"
            onClick={exitNavigation}
            aria-label="Exit turn-by-turn navigation"
            title="Exit navigation (Esc)"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-emerald-200 hover:bg-white/10 hover:text-white"
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 bg-[#022c22]/90 px-3 py-1.5 text-[11px]">
        <div className="min-w-0 truncate text-emerald-200/90">
          {nextStep ? (
            <>
              <span className="font-semibold text-emerald-300">Then: </span>
              {nextStep.instruction}
            </>
          ) : (
            <span className="font-semibold text-emerald-300">Final leg to destination</span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <span className="font-mono-num mr-1 text-[10px] opacity-80">
            {activeStepIndex + 1}/{steps.length}
          </span>
          <button
            type="button"
            disabled={activeStepIndex <= 0}
            onClick={() => {
              setIsAutoDriving(false);
              prevNavigationStep();
            }}
            aria-label="Previous turn step"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-white/10 hover:bg-white/20 disabled:opacity-35"
          >
            <ChevronLeft aria-hidden="true" className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setIsAutoDriving(!isAutoDriving)}
            aria-label={isAutoDriving ? 'Pause auto-drive' : 'Play auto-drive'}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-white/10 hover:bg-white/20"
          >
            {isAutoDriving ? (
              <Pause aria-hidden="true" className="h-3.5 w-3.5" />
            ) : (
              <Play aria-hidden="true" className="h-3.5 w-3.5" />
            )}
          </button>
          <button
            type="button"
            disabled={activeStepIndex >= steps.length - 1}
            onClick={() => {
              setIsAutoDriving(false);
              nextNavigationStep();
            }}
            aria-label="Next turn step"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-white/10 hover:bg-white/20 disabled:opacity-35"
          >
            <ChevronRight aria-hidden="true" className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
