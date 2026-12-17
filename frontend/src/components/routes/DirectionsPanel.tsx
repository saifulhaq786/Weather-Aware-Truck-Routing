import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Compass,
  ExternalLink,
  Navigation,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
  Wind,
} from 'lucide-react';
import type { NavigationStep, RiskLevelCode, RouteOption } from '../../api/types';
import { useTripStore } from '../../store/useTripStore';
import { buildGoogleMapsDirectionsUrl } from '../../utils/exportBrief';
import { formatDurationSeconds, formatLocalIsoTimestamp } from '../../utils/formatters';
import { ManeuverIcon } from './ManeuverIcon';

const STEP_RISK_BADGE: Record<RiskLevelCode, string> = {
  LOW: 'bg-teal-500/15 text-teal-700 dark:text-teal-300',
  MODERATE: 'bg-amber-500/20 text-amber-800 dark:text-amber-300',
  HIGH: 'bg-orange-500/20 text-orange-800 dark:text-orange-300',
  SEVERE: 'bg-red-500/20 text-red-800 dark:text-red-300',
  NO_TRAVEL: 'bg-fuchsia-500/20 text-fuchsia-800 dark:text-fuchsia-200',
};

export function DirectionsPanel() {
  const analysis = useTripStore((s) => s.analysis);
  const selectedRouteId = useTripStore((s) => s.selectedRouteId);
  const activeStepIndex = useTripStore((s) => s.activeStepIndex);
  const isAutoDriving = useTripStore((s) => s.isAutoDriving);
  const autoRotateCamera = useTripStore((s) => s.autoRotateCamera);

  const startNavigation = useTripStore((s) => s.startNavigation);
  const setActiveStepIndex = useTripStore((s) => s.setActiveStepIndex);
  const nextNavigationStep = useTripStore((s) => s.nextNavigationStep);
  const exitNavigation = useTripStore((s) => s.exitNavigation);
  const setIsAutoDriving = useTripStore((s) => s.setIsAutoDriving);
  const setAutoRotateCamera = useTripStore((s) => s.setAutoRotateCamera);
  const setSliderHour = useTripStore((s) => s.setSliderHour);
  const setIsPlaying = useTripStore((s) => s.setIsPlaying);

  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const activeBtnRef = useRef<HTMLButtonElement | null>(null);

  const activeRoute: RouteOption | null = useMemo(() => {
    if (!analysis) return null;
    return (
      analysis.routes.find((r) => r.route_id === selectedRouteId) ??
      analysis.routes.find((r) => r.route_id === analysis.recommended_route_id) ??
      analysis.routes[0] ??
      null
    );
  }, [analysis, selectedRouteId]);

  const steps: NavigationStep[] = useMemo(() => activeRoute?.directions ?? [], [activeRoute]);

  useEffect(() => {
    if (!isAutoDriving || activeStepIndex === null) return;
    const timer = window.setInterval(() => {
      nextNavigationStep();
    }, 2600);
    return () => window.clearInterval(timer);
  }, [isAutoDriving, activeStepIndex, nextNavigationStep]);

  useEffect(() => {
    if (activeStepIndex === null) return;
    const step = steps[activeStepIndex];
    if (!step) return;
    setIsPlaying(false);
    setSliderHour(Math.min(48, Math.max(0, Math.round(step.eta_offset_hours))));
    activeBtnRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });

    if (voiceEnabled && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const distPhrase =
        step.distance_miles >= 0.2 ? ` for ${step.distance_miles.toFixed(1)} miles` : '';
      const alertPhrase =
        step.weather_risk !== 'LOW'
          ? `. Weather alert: ${step.weather_risk.replace('_', ' ')}, wind ${Math.round(step.wind_mph)} miles per hour.`
          : '';
      const utter = new SpeechSynthesisUtterance(`${step.instruction}${distPhrase}${alertPhrase}`);
      utter.rate = 1.05;
      window.speechSynthesis.speak(utter);
    }
  }, [activeStepIndex, steps, voiceEnabled, setIsPlaying, setSliderHour]);

  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  if (!analysis || !activeRoute) return null;

  const isNavigating = activeStepIndex !== null;
  const googleMapsUrl = buildGoogleMapsDirectionsUrl(
    analysis.origin,
    analysis.destination,
    activeRoute
  );

  return (
    <section
      data-testid="directions-panel"
      aria-label="Turn-by-turn truck directions"
      className="flex flex-col gap-2.5"
    >
      <div className="aqua-kpi-card rounded-xl p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate text-xs font-bold text-[#0f2537] dark:text-slate-100">
              {activeRoute.label}
            </div>
            <div className="font-mono-num text-[11px] text-[#47647a] dark:text-slate-400">
              {activeRoute.total_distance_miles.toLocaleString()} mi ·{' '}
              {formatDurationSeconds(activeRoute.duration_seconds)} · Arrive{' '}
              {formatLocalIsoTimestamp(activeRoute.eta_arrival_local)}
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              const next = !voiceEnabled;
              setVoiceEnabled(next);
              if (!next && typeof window !== 'undefined' && 'speechSynthesis' in window) {
                window.speechSynthesis.cancel();
              }
            }}
            aria-pressed={voiceEnabled}
            aria-label={voiceEnabled ? 'Mute voice guidance' : 'Enable voice guidance'}
            title={voiceEnabled ? 'Voice guidance on' : 'Voice guidance muted'}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-sky-200 bg-white text-[#0369a1] hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-900 dark:text-cyan-300"
          >
            {voiceEnabled ? (
              <Volume2 aria-hidden="true" className="h-4 w-4" />
            ) : (
              <VolumeX aria-hidden="true" className="h-4 w-4 opacity-70" />
            )}
          </button>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {!isNavigating ? (
            <button
              type="button"
              data-testid="start-navigation-btn"
              disabled={steps.length === 0}
              onClick={() => startNavigation(activeRoute.route_id, 0)}
              className="aqua-primary-btn inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold text-white disabled:opacity-50"
            >
              <Navigation aria-hidden="true" className="h-3.5 w-3.5" />
              Start Directions
            </button>
          ) : (
            <>
              <button
                type="button"
                data-testid="auto-drive-btn"
                onClick={() => setIsAutoDriving(!isAutoDriving)}
                className="aqua-primary-btn inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold text-white"
              >
                {isAutoDriving ? (
                  <>
                    <Pause aria-hidden="true" className="h-3.5 w-3.5" />
                    Pause Preview
                  </>
                ) : (
                  <>
                    <Play aria-hidden="true" className="h-3.5 w-3.5" />
                    Auto-Drive
                  </>
                )}
              </button>
              <button
                type="button"
                data-testid="exit-navigation-btn"
                onClick={exitNavigation}
                className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
                Overview
              </button>
            </>
          )}

          <button
            type="button"
            aria-pressed={autoRotateCamera}
            onClick={() => setAutoRotateCamera(!autoRotateCamera)}
            title="Automatically rotate map to match driving heading"
            className={`inline-flex min-h-9 items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold transition ${
              autoRotateCamera
                ? 'border-cyan-500/60 bg-cyan-500/15 text-[#0369a1] dark:text-cyan-300'
                : 'border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
            }`}
          >
            <Compass aria-hidden="true" className="h-3.5 w-3.5" />
            {autoRotateCamera ? 'Heading' : 'North'}
          </button>

          <a
            href={googleMapsUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="directions-google-maps-link"
            aria-label="Open optimal route in Google Maps"
            title="Open this route with waypoints in Google Maps"
            className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-sky-300 bg-white px-2.5 text-xs font-semibold text-[#0369a1] no-underline transition hover:border-sky-500 hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-900 dark:text-cyan-300 dark:hover:bg-slate-800"
          >
            <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
            Google Maps
          </a>
        </div>
      </div>

      {steps.length === 0 ? (
        <div className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white/80 p-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-300">
          <p>
            Turn-by-turn street instructions unavailable here — launch this exact corridor directly
            in Google Maps.
          </p>
          <a
            href={googleMapsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="aqua-primary-btn inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold text-white no-underline"
          >
            <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
            Open Optimal Route in Google Maps
          </a>
        </div>
      ) : (
        <ol className="flex flex-col gap-1.5" aria-label="Driving maneuver steps">
          {steps.map((step, idx) => {
            const isActive = activeStepIndex === idx;
            return (
              <li key={`${step.step_index}-${idx}`}>
                <button
                  ref={isActive ? activeBtnRef : undefined}
                  type="button"
                  data-testid={`direction-step-${idx}`}
                  aria-current={isActive ? 'step' : undefined}
                  onClick={() => {
                    setIsAutoDriving(false);
                    setActiveStepIndex(idx);
                  }}
                  className={`flex w-full items-start gap-2.5 rounded-xl border p-2.5 text-left transition ${
                    isActive
                      ? 'border-cyan-500 bg-cyan-50/85 ring-1 ring-cyan-400/45 dark:border-cyan-400 dark:bg-cyan-950/40'
                      : 'border-slate-200 bg-white/90 hover:border-sky-300 dark:border-slate-800 dark:bg-slate-900/80 dark:hover:border-slate-700'
                  }`}
                >
                  <span
                    className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                      step.maneuver === 'arrive'
                        ? 'bg-emerald-600 text-white'
                        : step.maneuver === 'depart'
                          ? 'bg-sky-600 text-white'
                          : isActive
                            ? 'bg-cyan-600 text-white'
                            : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200'
                    }`}
                  >
                    <ManeuverIcon maneuver={step.maneuver} className="h-4 w-4" />
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs leading-snug font-semibold text-[#0f2537] dark:text-slate-100">
                        {step.instruction}
                      </span>
                      {step.weather_risk !== 'LOW' && (
                        <span
                          className={`inline-flex shrink-0 items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                            STEP_RISK_BADGE[step.weather_risk] ?? ''
                          }`}
                        >
                          <Wind aria-hidden="true" className="h-2.5 w-2.5" />
                          {step.weather_risk.replace('_', ' ')}
                        </span>
                      )}
                    </div>

                    <div className="font-mono-num mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#47647a] dark:text-slate-400">
                      <span>
                        {step.maneuver === 'arrive'
                          ? `Total ${step.cumulative_miles.toFixed(1)} mi`
                          : `${step.distance_miles.toFixed(1)} mi · ${formatDurationSeconds(step.duration_seconds)}`}
                      </span>
                      <span>· MP {step.cumulative_miles.toFixed(0)}</span>
                      <span>· {Math.round(step.bearing_deg)}°</span>
                      <span>
                        · {formatLocalIsoTimestamp(step.eta_local)} ({step.timezone_abbr})
                      </span>
                    </div>
                  </div>
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
