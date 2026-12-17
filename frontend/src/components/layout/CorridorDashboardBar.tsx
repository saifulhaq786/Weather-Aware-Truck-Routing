import {
  Activity,
  BarChart3,
  Check,
  ChevronDown,
  ChevronUp,
  CloudSnow,
  Compass,
  Crosshair,
  ExternalLink,
  Globe2,
  Navigation,
  RefreshCw,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Weight,
  Wind,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Checkpoint, RiskLevelCode, RouteOption } from '../../api/types';
import { useTripStore } from '../../store/useTripStore';
import { buildGoogleMapsDirectionsUrl } from '../../utils/exportBrief';
import { formatDurationSeconds } from '../../utils/formatters';

function formatObservedTime(utcIso?: string | null): string {
  if (!utcIso) return 'Live';
  const ts = Date.parse(utcIso);
  if (Number.isNaN(ts)) return 'Live';
  const minsAgo = Math.max(0, Math.round((Date.now() - ts) / 60_000));
  if (minsAgo < 2) return 'Observed just now';
  if (minsAgo < 60) return `Observed ${minsAgo}m ago`;
  const d = new Date(ts);
  return `Observed ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} UTC`;
}

const RISK_ORDINAL: Record<RiskLevelCode, number> = {
  LOW: 1,
  MODERATE: 2,
  HIGH: 3,
  SEVERE: 4,
  NO_TRAVEL: 5,
};

function findWorstCheckpoint(checkpoints: Checkpoint[]): Checkpoint | null {
  if (checkpoints.length === 0) return null;
  let worst = checkpoints[0]!;
  for (const cp of checkpoints) {
    const score = RISK_ORDINAL[cp.final_risk];
    const worstScore = RISK_ORDINAL[worst.final_risk];
    if (
      score > worstScore ||
      (score === worstScore &&
        cp.wind_mph + cp.snow_in_hr * 15 + cp.rain_in_hr * 20 >
          worst.wind_mph + worst.snow_in_hr * 15 + worst.rain_in_hr * 20)
    ) {
      worst = cp;
    }
  }
  return worst;
}

export function CorridorDashboardBar() {
  const analysis = useTripStore((s) => s.analysis);
  const selectedRouteId = useTripStore((s) => s.selectedRouteId);
  const origin = useTripStore((s) => s.origin);
  const destination = useTripStore((s) => s.destination);
  const loadWeightLbs = useTripStore((s) => s.loadWeightLbs);
  const intervalMiles = useTripStore((s) => s.intervalMiles);
  const isLoading = useTripStore((s) => s.isLoading);

  const setSelectedCheckpointIndex = useTripStore((s) => s.setSelectedCheckpointIndex);
  const setSliderHour = useTripStore((s) => s.setSliderHour);
  const setIsPlaying = useTripStore((s) => s.setIsPlaying);
  const setComparisonOpen = useTripStore((s) => s.setComparisonOpen);
  const triggerFitBounds = useTripStore((s) => s.triggerFitBounds);
  const refreshLiveAnalysis = useTripStore((s) => s.refreshLiveAnalysis);
  const startNavigation = useTripStore((s) => s.startNavigation);

  const [mobileExpanded, setMobileExpanded] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const activeRoute: RouteOption | null = useMemo(() => {
    if (!analysis) return null;
    return (
      analysis.routes.find((r) => r.route_id === selectedRouteId) ??
      analysis.routes.find((r) => r.route_id === analysis.recommended_route_id) ??
      analysis.routes[0] ??
      null
    );
  }, [analysis, selectedRouteId]);

  const metrics = useMemo(() => {
    if (!activeRoute || activeRoute.checkpoints.length === 0) return null;
    let peakWind = activeRoute.checkpoints[0]!;
    let peakCrosswind = activeRoute.checkpoints[0]!;
    let peakSnow = activeRoute.checkpoints[0]!;
    let peakRain = activeRoute.checkpoints[0]!;
    for (const cp of activeRoute.checkpoints) {
      if (cp.wind_mph > peakWind.wind_mph) peakWind = cp;
      if ((cp.crosswind_mph ?? 0) > (peakCrosswind.crosswind_mph ?? 0)) peakCrosswind = cp;
      if (cp.snow_in_hr > peakSnow.snow_in_hr) peakSnow = cp;
      if (cp.rain_in_hr > peakRain.rain_in_hr) peakRain = cp;
    }
    const worstCp = findWorstCheckpoint(activeRoute.checkpoints);
    const totalMi = Math.max(0.1, activeRoute.total_distance_miles);
    const clearPct = Math.round(
      ((activeRoute.risk_breakdown.low_miles + activeRoute.risk_breakdown.moderate_miles) /
        totalMi) *
        100
    );
    return { peakWind, peakCrosswind, peakSnow, peakRain, worstCp, clearPct };
  }, [activeRoute]);

  const handleCopyShareUrl = () => {
    if (typeof window === 'undefined' || !navigator.clipboard) return;
    void navigator.clipboard.writeText(window.location.href).then(() => {
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
    });
  };

  const jumpToCheckpoint = (cp: Checkpoint | null) => {
    if (!cp) return;
    setSelectedCheckpointIndex(cp.checkpoint_index);
    setIsPlaying(false);
    setSliderHour(Math.min(48, Math.max(0, Math.round(cp.eta_offset_hours))));
  };

  if (!analysis || !activeRoute || !metrics) {
    return (
      <header className="glass-surface z-20 shrink-0 border-x-0 border-t-0 px-4 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#0284c7] to-[#06b6d4] text-white shadow-sm">
              <Globe2 aria-hidden="true" className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="truncate text-sm font-bold text-[#0f2537] dark:text-slate-100">
                  Global Route &amp; Weather Dashboard
                </h2>
                <span className="hidden rounded-full border border-cyan-500/35 bg-cyan-500/10 px-2 py-0.5 text-[10px] font-bold tracking-wide text-[#0369a1] uppercase sm:inline-flex dark:text-cyan-300">
                  World Map Ready
                </span>
              </div>
              <p className="truncate text-xs text-[#47647a] dark:text-slate-400">
                {origin?.label ?? 'Select Origin'} → {destination?.label ?? 'Select Destination'} ·{' '}
                {(loadWeightLbs / 1000).toFixed(0)}k lb · {intervalMiles} mi spacing
              </p>
            </div>
          </div>

          <div className="hidden items-center gap-2 text-[11px] font-medium text-[#335068] md:flex dark:text-slate-300">
            <span className="inline-flex items-center gap-1 rounded-lg border border-sky-200/80 bg-white/80 px-2.5 py-1 dark:border-slate-700 dark:bg-slate-900/70">
              <Compass
                aria-hidden="true"
                className="h-3.5 w-3.5 text-[#0284c7] dark:text-cyan-400"
              />
              3-Route Detour Engine
            </span>
            <span className="inline-flex items-center gap-1 rounded-lg border border-sky-200/80 bg-white/80 px-2.5 py-1 dark:border-slate-700 dark:bg-slate-900/70">
              <Activity
                aria-hidden="true"
                className="h-3.5 w-3.5 text-[#0284c7] dark:text-cyan-400"
              />
              0–48h Weather Grid
            </span>
          </div>
        </div>
      </header>
    );
  }

  return (
    <header
      aria-label="Corridor telemetry dashboard"
      data-testid="corridor-dashboard-bar"
      className="glass-surface z-20 shrink-0 border-x-0 border-t-0 px-3 py-2.5 lg:px-4"
    >
      {/* Mobile summary toggle row */}
      <div className="flex items-center justify-between gap-2 lg:hidden">
        <div className="flex min-w-0 items-center gap-2">
          {activeRoute.has_no_travel ? (
            <ShieldAlert
              aria-hidden="true"
              className="h-4 w-4 shrink-0 text-red-600 dark:text-red-400"
            />
          ) : (
            <ShieldCheck
              aria-hidden="true"
              className="h-4 w-4 shrink-0 text-[#0284c7] dark:text-cyan-400"
            />
          )}
          <span className="truncate text-xs font-bold text-[#0f2537] dark:text-slate-100">
            {activeRoute.label} · {metrics.peakWind.wind_mph.toFixed(0)} mph peak
          </span>
        </div>
        <button
          type="button"
          onClick={() => setMobileExpanded((v) => !v)}
          className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-lg border border-sky-200 bg-white/90 px-2.5 text-[11px] font-semibold text-[#0369a1] dark:border-slate-700 dark:bg-slate-900 dark:text-cyan-300"
        >
          Dashboard
          {mobileExpanded ? (
            <ChevronUp aria-hidden="true" className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />
          )}
        </button>
      </div>

      {/* 4-card KPI grid (always visible on lg+, toggleable on mobile) */}
      <div
        className={`${
          mobileExpanded ? 'mt-2 grid' : 'hidden lg:grid'
        } grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4`}
      >
        {/* KPI 1: Selected Route Status */}
        <div className="aqua-kpi-card relative overflow-hidden rounded-xl px-3 py-2">
          <div className="absolute top-0 right-0 left-0 h-0.5 bg-gradient-to-r from-[#0284c7] via-[#06b6d4] to-transparent" />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold tracking-wider text-[#47647a] uppercase dark:text-slate-400">
              Active Corridor
            </span>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                activeRoute.has_no_travel
                  ? 'bg-red-500/15 text-red-700 dark:text-red-300'
                  : 'bg-cyan-500/15 text-[#0369a1] dark:text-cyan-300'
              }`}
            >
              {activeRoute.has_no_travel ? (
                <ShieldAlert aria-hidden="true" className="h-3 w-3" />
              ) : (
                <ShieldCheck aria-hidden="true" className="h-3 w-3" />
              )}
              {activeRoute.has_no_travel ? 'NO TRAVEL' : 'PASSABLE'}
            </span>
          </div>
          <div className="mt-0.5 flex items-baseline justify-between gap-2">
            <span className="truncate text-sm font-bold text-[#0f2537] dark:text-slate-100">
              {activeRoute.label}
            </span>
            <span className="font-mono-num shrink-0 text-xs font-semibold text-[#0369a1] dark:text-cyan-300">
              {activeRoute.total_distance_miles} mi ·{' '}
              {formatDurationSeconds(activeRoute.duration_seconds)}
            </span>
          </div>
        </div>

        {/* KPI 2: Peak Wind */}
        <div className="aqua-kpi-card rounded-xl px-3 py-2">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1 text-[10px] font-bold tracking-wider text-[#47647a] uppercase dark:text-slate-400">
              <Wind aria-hidden="true" className="h-3 w-3 text-[#0284c7] dark:text-cyan-400" />
              Peak Wind / Gust / XW
            </span>
            <button
              type="button"
              onClick={() => jumpToCheckpoint(metrics.peakWind)}
              className="text-[10px] font-semibold text-[#0369a1] underline-offset-2 hover:underline dark:text-cyan-300"
            >
              MP {metrics.peakWind.mile_marker.toFixed(0)}{' '}
              {metrics.peakWind.wind_compass ? `(${metrics.peakWind.wind_compass})` : ''}
            </button>
          </div>
          <div className="font-mono-num mt-0.5 flex items-baseline justify-between gap-2">
            <span className="text-sm font-bold text-[#0f2537] dark:text-slate-100">
              {metrics.peakWind.wind_mph.toFixed(1)} mph
            </span>
            <span className="text-xs text-[#47647a] dark:text-slate-400">
              Gust {metrics.peakWind.wind_gust_mph.toFixed(0)}
              {(metrics.peakCrosswind.crosswind_mph ?? 0) > 0
                ? ` · XW ${(metrics.peakCrosswind.crosswind_mph ?? 0).toFixed(0)}`
                : ''}
            </span>
          </div>
        </div>

        {/* KPI 3: Precip + Load Stability */}
        <div className="aqua-kpi-card flex flex-col justify-between rounded-xl px-3 py-2">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1 text-[10px] font-bold tracking-wider text-[#47647a] uppercase dark:text-slate-400">
              <CloudSnow aria-hidden="true" className="h-3 w-3 text-[#0284c7] dark:text-cyan-400" />
              Peak Precip &amp; Load
            </span>
            <span className="inline-flex shrink-0 items-center gap-1 text-[10px] font-semibold text-[#335068] dark:text-slate-300">
              <Weight aria-hidden="true" className="h-3 w-3 text-[#0284c7]" />
              {(analysis.load_weight_lbs / 1000).toFixed(0)}k lb
            </span>
          </div>
          <div className="font-mono-num mt-0.5 flex items-baseline justify-between gap-2 text-xs">
            <span className="text-sm font-bold whitespace-nowrap text-[#0f2537] dark:text-slate-100">
              {metrics.peakSnow.snow_in_hr.toFixed(2)}&quot;/h snow
            </span>
            <span className="truncate text-[#47647a] dark:text-slate-400">
              {metrics.peakRain.rain_in_hr.toFixed(2)}&quot;/h rain ·{' '}
              {activeRoute.load_escalated_count > 0
                ? `${activeRoute.load_escalated_count} escalated`
                : 'clear'}
            </span>
          </div>
        </div>

        {/* KPI 4: Safety Score & Quick Actions */}
        <div className="aqua-kpi-card flex flex-col justify-between rounded-xl px-3 py-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold tracking-wider text-[#47647a] uppercase dark:text-slate-400">
              {formatObservedTime(analysis.meta.weather_observed_at_utc)}
            </span>
            <span className="font-mono-num text-xs font-bold whitespace-nowrap text-[#0f2537] dark:text-slate-100">
              {activeRoute.avg_risk_score.toFixed(2)}/5 ·{' '}
              <span className="text-[#0369a1] dark:text-cyan-300">{metrics.clearPct}% clr</span>
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center justify-end gap-1">
            {activeRoute.directions && activeRoute.directions.length > 0 && (
              <button
                type="button"
                data-testid="top-start-directions-btn"
                onClick={() => startNavigation(activeRoute.route_id, 0)}
                title="Start Google-Maps-style turn-by-turn directions with route camera rotation"
                className="inline-flex min-h-7 items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/15 px-2 text-[11px] font-semibold text-[#0369a1] transition hover:bg-sky-500/25 dark:text-cyan-300"
              >
                <Navigation aria-hidden="true" className="h-3 w-3" />
                Directions
              </button>
            )}
            <a
              href={buildGoogleMapsDirectionsUrl(
                analysis.origin,
                analysis.destination,
                activeRoute
              )}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="top-google-maps-link"
              aria-label="Open optimal route in Google Maps"
              title="Open selected corridor in Google Maps with waypoints"
              className="inline-flex min-h-7 items-center gap-1 rounded-lg border border-sky-200 bg-white px-2 text-[11px] font-semibold text-[#0369a1] no-underline transition hover:border-sky-400 hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-900 dark:text-cyan-300 dark:hover:bg-slate-800"
            >
              <ExternalLink aria-hidden="true" className="h-3 w-3" />
              Maps
            </a>
            {metrics.worstCp && (
              <button
                type="button"
                onClick={() => jumpToCheckpoint(metrics.worstCp)}
                title="Inspect highest-risk checkpoint on map and timeline"
                className="inline-flex min-h-7 items-center gap-1 rounded-lg border border-sky-200 bg-white px-2 text-[11px] font-semibold text-[#0369a1] transition hover:border-sky-400 hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-900 dark:text-cyan-300 dark:hover:bg-slate-800"
              >
                <Crosshair aria-hidden="true" className="h-3 w-3" />
                Peak
              </button>
            )}
            <button
              type="button"
              onClick={() => setComparisonOpen(true)}
              title="Open 4-tier route comparison matrix & exports"
              className="inline-flex min-h-7 items-center gap-1 rounded-lg border border-sky-200 bg-white px-2 text-[11px] font-semibold text-[#0369a1] transition hover:border-sky-400 hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-900 dark:text-cyan-300 dark:hover:bg-slate-800"
            >
              <BarChart3 aria-hidden="true" className="h-3 w-3" />
              Matrix
            </button>
            <button
              type="button"
              onClick={triggerFitBounds}
              title="Recenter map onto route corridor"
              className="inline-flex min-h-7 items-center rounded-lg border border-sky-200 bg-white px-2 text-[11px] font-semibold text-[#0369a1] transition hover:border-sky-400 hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-900 dark:text-cyan-300 dark:hover:bg-slate-800"
            >
              Fit
            </button>
            <button
              type="button"
              disabled={isLoading}
              data-testid="refresh-live-btn"
              onClick={() => void refreshLiveAnalysis()}
              aria-label="Refresh live weather and NWS alerts"
              title="Re-fetch live Open-Meteo telemetry and NWS alerts now"
              className="inline-flex min-h-7 items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2 text-[11px] font-semibold text-emerald-800 transition hover:bg-emerald-500/20 disabled:opacity-50 dark:text-emerald-300"
            >
              <RefreshCw
                aria-hidden="true"
                className={`h-3 w-3 ${isLoading ? 'animate-spin' : ''}`}
              />
              Live
            </button>
            <button
              type="button"
              onClick={handleCopyShareUrl}
              aria-label="Copy shareable route URL"
              title="Copy shareable route link"
              className="inline-flex min-h-7 items-center gap-1 rounded-lg border border-sky-200 bg-white px-2 text-[11px] font-semibold text-[#0369a1] transition hover:border-sky-400 hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-900 dark:text-cyan-300 dark:hover:bg-slate-800"
            >
              {copiedLink ? (
                <Check aria-hidden="true" className="h-3 w-3 text-emerald-500" />
              ) : (
                <Share2 aria-hidden="true" className="h-3 w-3" />
              )}
            </button>
          </div>
        </div>
      </div>

      {analysis.active_alerts && analysis.active_alerts.length > 0 && (
        <div
          data-testid="nws-alerts-banner"
          className="mt-2 flex items-center gap-2 overflow-x-auto rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-1.5 text-xs text-red-900 dark:text-red-200"
        >
          <span className="inline-flex shrink-0 items-center gap-1 font-bold">
            <ShieldAlert
              aria-hidden="true"
              className="h-3.5 w-3.5 text-red-600 dark:text-red-400"
            />
            NWS Live Alerts ({analysis.active_alerts.length}):
          </span>
          <div className="flex items-center gap-2 whitespace-nowrap">
            {analysis.active_alerts.map((al, i) => (
              <span
                key={`${al.event}-${i}`}
                title={`${al.headline}\n${al.area_desc}`}
                className="inline-flex items-center gap-1 rounded-md border border-red-500/35 bg-white/75 px-2 py-0.5 text-[11px] font-semibold text-red-900 dark:bg-slate-900/80 dark:text-red-200"
              >
                <span className="uppercase opacity-75">[{al.severity}]</span>
                <span>{al.event}</span>
                {al.area_desc && (
                  <span className="max-w-[14rem] truncate font-normal opacity-75">
                    — {al.area_desc}
                  </span>
                )}
              </span>
            ))}
          </div>
        </div>
      )}
    </header>
  );
}
