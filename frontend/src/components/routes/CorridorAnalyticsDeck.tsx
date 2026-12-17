import { type RefObject, useId, useMemo, useState } from 'react';
import {
  type Activity,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Flame,
  Scale,
  ShieldAlert,
  Wind,
} from 'lucide-react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Checkpoint, RiskLevelCode, RouteOption } from '../../api/types';
import type { HeatmapEngineState } from '../../map/heatmapEngine';
import { type AnalyticsDeckTab, useTripStore } from '../../store/useTripStore';
import { HeatmapScrubberBar } from '../map/HeatmapScrubberBar';

interface CorridorAnalyticsDeckProps {
  engineRef: RefObject<HeatmapEngineState | null>;
  mapRef: RefObject<MapLibreMap | null>;
}

const RISK_ORDER: Record<RiskLevelCode, number> = {
  LOW: 1,
  MODERATE: 2,
  HIGH: 3,
  SEVERE: 4,
  NO_TRAVEL: 5,
};

const RISK_DOT_COLORS: Record<RiskLevelCode, string> = {
  LOW: '#0d9488',
  MODERATE: '#d97706',
  HIGH: '#ea580c',
  SEVERE: '#dc2626',
  NO_TRAVEL: '#c026d3',
};

const RISK_BADGE: Record<RiskLevelCode, string> = {
  LOW: 'bg-teal-500/15 text-teal-700 dark:text-teal-300',
  MODERATE: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  HIGH: 'bg-orange-500/15 text-orange-700 dark:text-orange-300',
  SEVERE: 'bg-red-500/15 text-red-700 dark:text-red-300',
  NO_TRAVEL: 'bg-fuchsia-500/20 text-fuchsia-700 dark:text-fuchsia-200',
};

function evaluateWhatIfWeightCount(
  checkpoints: Checkpoint[],
  loadWeightLbs: number
): { noTravel: number; severe: number } {
  let noTravel = 0;
  let severe = 0;
  for (const cp of checkpoints) {
    const w = cp.wind_mph;
    const r = cp.rain_in_hr;
    const s = cp.snow_in_hr;
    const windNt = w >= 55 || (w >= 45 && loadWeightLbs > 30_000);
    const rainNt = r > 1.0;
    const snowNt = s > 3.0;
    if (windNt || rainNt || snowNt) {
      noTravel += 1;
      continue;
    }
    const windSev = w >= 45 || (w >= 35 && loadWeightLbs > 40_000);
    const rainSev = r >= 0.5;
    const snowSev = s >= 2.0;
    if (windSev || rainSev || snowSev) {
      severe += 1;
    }
  }
  return { noTravel, severe };
}

interface HazardSegment {
  id: string;
  startMile: number;
  endMile: number;
  startEta: number;
  endEta: number;
  peakCp: Checkpoint;
  maxRisk: RiskLevelCode;
  maxWind: number;
  maxCrosswind: number;
  maxRain: number;
  maxSnow: number;
  minTemp: number | null;
  checkpointCount: number;
}

function buildHazardSegments(checkpoints: Checkpoint[]): HazardSegment[] {
  const segments: HazardSegment[] = [];
  let current: Checkpoint[] = [];

  const flush = () => {
    if (current.length === 0) return;
    let peakCp = current[0]!;
    let maxWind = peakCp.wind_mph;
    let maxCrosswind = peakCp.crosswind_mph ?? 0;
    let maxRain = peakCp.rain_in_hr;
    let maxSnow = peakCp.snow_in_hr;
    let minTemp = peakCp.temperature_f ?? null;

    for (const cp of current) {
      if (cp.wind_mph > maxWind) maxWind = cp.wind_mph;
      if ((cp.crosswind_mph ?? 0) > maxCrosswind) maxCrosswind = cp.crosswind_mph ?? 0;
      if (cp.rain_in_hr > maxRain) maxRain = cp.rain_in_hr;
      if (cp.snow_in_hr > maxSnow) maxSnow = cp.snow_in_hr;
      if (cp.temperature_f != null && (minTemp === null || cp.temperature_f < minTemp)) {
        minTemp = cp.temperature_f;
      }
      const cpOrd = RISK_ORDER[cp.final_risk];
      const peakOrd = RISK_ORDER[peakCp.final_risk];
      if (cpOrd > peakOrd || (cpOrd === peakOrd && cp.wind_mph > peakCp.wind_mph)) {
        peakCp = cp;
      }
    }

    const first = current[0]!;
    const last = current[current.length - 1]!;
    segments.push({
      id: `${first.checkpoint_index}-${last.checkpoint_index}`,
      startMile: first.mile_marker,
      endMile: last.mile_marker,
      startEta: first.eta_offset_hours,
      endEta: last.eta_offset_hours,
      peakCp,
      maxRisk: peakCp.final_risk,
      maxWind,
      maxCrosswind,
      maxRain,
      maxSnow,
      minTemp,
      checkpointCount: current.length,
    });
    current = [];
  };

  for (const cp of checkpoints) {
    if (cp.final_risk === 'LOW') {
      flush();
    } else {
      current.push(cp);
    }
  }
  flush();
  return segments;
}

export function CorridorAnalyticsDeck({ engineRef, mapRef }: CorridorAnalyticsDeckProps) {
  const analysis = useTripStore((s) => s.analysis);
  const selectedRouteId = useTripStore((s) => s.selectedRouteId);
  const selectedCheckpointIndex = useTripStore((s) => s.selectedCheckpointIndex);
  const bottomDeckTab = useTripStore((s) => s.bottomDeckTab);
  const setBottomDeckTab = useTripStore((s) => s.setBottomDeckTab);
  const setSelectedCheckpointIndex = useTripStore((s) => s.setSelectedCheckpointIndex);
  const setSliderHour = useTripStore((s) => s.setSliderHour);
  const setIsPlaying = useTripStore((s) => s.setIsPlaying);

  const [collapsed, setCollapsed] = useState(false);
  const [hoveredCpIdx, setHoveredCpIdx] = useState<number | null>(null);
  const tabBaseId = useId();

  const activeRoute: RouteOption | null = useMemo(() => {
    if (!analysis) return null;
    return (
      analysis.routes.find((r) => r.route_id === selectedRouteId) ??
      analysis.routes.find((r) => r.route_id === analysis.recommended_route_id) ??
      analysis.routes[0] ??
      null
    );
  }, [analysis, selectedRouteId]);

  const hazardSegments = useMemo(
    () => (activeRoute ? buildHazardSegments(activeRoute.checkpoints) : []),
    [activeRoute]
  );

  const whatIf = useMemo(() => {
    if (!activeRoute) return null;
    return {
      light: evaluateWhatIfWeightCount(activeRoute.checkpoints, 25_000),
      over30: evaluateWhatIfWeightCount(activeRoute.checkpoints, 35_000),
      over40: evaluateWhatIfWeightCount(activeRoute.checkpoints, 45_000),
    };
  }, [activeRoute]);

  if (!analysis || !activeRoute) return null;

  const checkpoints = activeRoute.checkpoints;
  const maxMile = Math.max(1, activeRoute.total_distance_miles);
  const maxWindVal = checkpoints.reduce(
    (acc, cp) => Math.max(acc, cp.wind_mph, cp.wind_gust_mph, cp.crosswind_mph ?? 0),
    62
  );
  const yMax = Math.ceil(maxWindVal / 10) * 10;

  const SVG_W = 580;
  const SVG_H = 122;
  const PAD_L = 30;
  const PAD_R = 12;
  const PAD_T = 10;
  const PAD_B = 20;
  const PLOT_W = SVG_W - PAD_L - PAD_R;
  const PLOT_H = SVG_H - PAD_T - PAD_B;

  const xOf = (mile: number) => PAD_L + (Math.min(maxMile, Math.max(0, mile)) / maxMile) * PLOT_W;
  const yOf = (mph: number) => PAD_T + PLOT_H - (Math.min(yMax, Math.max(0, mph)) / yMax) * PLOT_H;

  const windLine = checkpoints
    .map((cp) => `${xOf(cp.mile_marker).toFixed(1)},${yOf(cp.wind_mph).toFixed(1)}`)
    .join(' ');
  const gustLine = checkpoints
    .map((cp) => `${xOf(cp.mile_marker).toFixed(1)},${yOf(cp.wind_gust_mph).toFixed(1)}`)
    .join(' ');
  const hasCrosswind = checkpoints.some((cp) => cp.crosswind_mph != null);
  const crosswindLine = hasCrosswind
    ? checkpoints
        .map((cp) => `${xOf(cp.mile_marker).toFixed(1)},${yOf(cp.crosswind_mph ?? 0).toFixed(1)}`)
        .join(' ')
    : '';
  const windArea =
    checkpoints.length > 0
      ? `${xOf(checkpoints[0]!.mile_marker).toFixed(1)},${yOf(0).toFixed(1)} ${windLine} ${xOf(checkpoints[checkpoints.length - 1]!.mile_marker).toFixed(1)},${yOf(0).toFixed(1)}`
      : '';

  const inspectCp = (cp: Checkpoint) => {
    setSelectedCheckpointIndex(cp.checkpoint_index);
    setIsPlaying(false);
    setSliderHour(Math.min(48, Math.max(0, Math.round(cp.eta_offset_hours))));
  };

  const activeCp =
    checkpoints.find((c) => c.checkpoint_index === hoveredCpIdx) ??
    checkpoints.find((c) => c.checkpoint_index === selectedCheckpointIndex) ??
    null;

  const tabs: Array<{ id: AnalyticsDeckTab; label: string; Icon: typeof Activity }> = [
    { id: 'heatmap', label: '0–48h Heatmap', Icon: Flame },
    { id: 'profile', label: 'Wind & Load Profile', Icon: Wind },
    {
      id: 'segments',
      label: `Hazard Windows (${hazardSegments.length})`,
      Icon: AlertTriangle,
    },
  ];

  if (collapsed) {
    return (
      <div className="pointer-events-auto">
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          className="glass-surface inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold text-[#0369a1] shadow-lg dark:text-cyan-300"
        >
          <ChevronUp aria-hidden="true" className="h-3.5 w-3.5" />
          Telemetry &amp; Heatmap Deck
        </button>
      </div>
    );
  }

  return (
    <section
      data-testid="corridor-analytics-deck"
      aria-label="Corridor telemetry and weather analytics"
      className="glass-surface pointer-events-auto flex w-full max-w-[38rem] flex-col rounded-2xl px-3.5 py-2 shadow-xl"
    >
      <div className="flex items-center justify-between gap-2 border-b border-sky-200/70 pb-1.5 dark:border-slate-700/80">
        <div
          role="tablist"
          aria-label="Corridor analytics views"
          className="scroller flex items-center gap-1 overflow-x-auto"
        >
          {tabs.map(({ id, label, Icon }) => {
            const active = bottomDeckTab === id;
            return (
              <button
                key={id}
                id={`${tabBaseId}-tab-${id}`}
                type="button"
                role="tab"
                data-testid={`deck-tab-${id}`}
                aria-selected={active}
                aria-controls={`${tabBaseId}-panel-${id}`}
                onClick={() => setBottomDeckTab(id)}
                className={`inline-flex min-h-8 shrink-0 items-center gap-1.5 border-b-2 px-2.5 text-xs font-semibold whitespace-nowrap transition focus-visible:outline-2 focus-visible:outline-sky-500 ${
                  active
                    ? 'border-[#0284c7] text-[#0369a1] dark:border-cyan-400 dark:text-cyan-300'
                    : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <Icon aria-hidden="true" className="h-3.5 w-3.5" />
                {label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => setCollapsed(true)}
          aria-label="Minimize bottom telemetry deck"
          title="Minimize deck"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-500 hover:bg-slate-200/60 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
        >
          <ChevronDown aria-hidden="true" className="h-4 w-4" />
        </button>
      </div>

      {bottomDeckTab === 'heatmap' && (
        <div
          id={`${tabBaseId}-panel-heatmap`}
          role="tabpanel"
          aria-labelledby={`${tabBaseId}-tab-heatmap`}
        >
          <HeatmapScrubberBar embedded engineRef={engineRef} mapRef={mapRef} />
        </div>
      )}

      {bottomDeckTab === 'profile' && (
        <div
          id={`${tabBaseId}-panel-profile`}
          role="tabpanel"
          aria-labelledby={`${tabBaseId}-tab-profile`}
          data-testid="wind-profile-panel"
          className="pt-2"
        >
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-2.5 font-medium">
              <span className="inline-flex items-center gap-1 text-[#0284c7] dark:text-cyan-400">
                <span className="h-2 w-2 rounded-full bg-[#0284c7]" /> Wind
              </span>
              <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-300">
                <span className="h-0.5 w-3 border-t-2 border-dashed border-slate-500" /> Gusts
              </span>
              {hasCrosswind && (
                <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400">
                  <span className="h-2 w-2 rounded-full bg-rose-500" /> Crosswind
                </span>
              )}
            </div>

            {whatIf && (
              <div className="font-mono-num flex items-center gap-1.5 text-[10px]">
                <Scale aria-hidden="true" className="h-3 w-3 text-amber-500" />
                <span className="opacity-70">Load sensitivity:</span>
                <span
                  className={`rounded px-1.5 py-0.5 ${
                    analysis.load_weight_lbs <= 30_000
                      ? 'bg-sky-500/20 font-bold text-sky-700 dark:text-sky-300'
                      : 'bg-slate-200/70 dark:bg-slate-800'
                  }`}
                >
                  25k: {whatIf.light.noTravel} NT
                </span>
                <span
                  className={`rounded px-1.5 py-0.5 ${
                    analysis.load_weight_lbs > 30_000 && analysis.load_weight_lbs <= 40_000
                      ? 'bg-amber-500/25 font-bold text-amber-800 dark:text-amber-300'
                      : 'bg-slate-200/70 dark:bg-slate-800'
                  }`}
                >
                  35k: {whatIf.over30.noTravel} NT
                </span>
                <span
                  className={`rounded px-1.5 py-0.5 ${
                    analysis.load_weight_lbs > 40_000
                      ? 'bg-fuchsia-500/25 font-bold text-fuchsia-800 dark:text-fuchsia-200'
                      : 'bg-slate-200/70 dark:bg-slate-800'
                  }`}
                >
                  45k: {whatIf.over40.noTravel} NT / {whatIf.over40.severe} Sev
                </span>
              </div>
            )}
          </div>

          <svg
            viewBox={`0 0 ${SVG_W} ${SVG_H}`}
            role="img"
            aria-label={`Wind, gust, and crosswind speed profile across ${activeRoute.label}`}
            className="h-28 w-full overflow-visible select-none"
          >
            {/* Threshold guide lines */}
            {[
              { val: 55, label: '55 All NT', color: '#c026d3', active: true },
              {
                val: 45,
                label: '45 >30k NT',
                color: '#dc2626',
                active: analysis.load_weight_lbs > 30_000,
              },
              {
                val: 35,
                label: '35 >40k Sev',
                color: '#ea580c',
                active: analysis.load_weight_lbs > 40_000,
              },
            ].map((t) => {
              const y = yOf(t.val);
              return (
                <g key={t.val}>
                  <line
                    x1={PAD_L}
                    x2={SVG_W - PAD_R}
                    y1={y}
                    y2={y}
                    stroke={t.color}
                    strokeWidth={t.active ? 1.4 : 0.8}
                    strokeDasharray="4 3"
                    strokeOpacity={t.active ? 0.85 : 0.35}
                  />
                  <text
                    x={PAD_L + 3}
                    y={y - 2.5}
                    fontSize="8.5"
                    fontWeight={t.active ? '700' : '500'}
                    fill={t.color}
                    opacity={t.active ? 0.95 : 0.55}
                  >
                    {t.label}
                  </text>
                </g>
              );
            })}

            {/* Y-axis ticks */}
            {[0, 25, Math.round(yMax)].map((tick) => (
              <text
                key={tick}
                x={PAD_L - 4}
                y={yOf(tick) + 3}
                textAnchor="end"
                fontSize="8.5"
                fill="currentColor"
                opacity={0.55}
              >
                {tick}
              </text>
            ))}

            {/* X-axis mile markers */}
            {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
              const m = Math.round(maxMile * frac);
              return (
                <text
                  key={frac}
                  x={xOf(m)}
                  y={SVG_H - 4}
                  textAnchor={frac === 0 ? 'start' : frac === 1 ? 'end' : 'middle'}
                  fontSize="8.5"
                  fill="currentColor"
                  opacity={0.6}
                >
                  {m} mi
                </text>
              );
            })}

            {/* Wind filled area + lines */}
            {windArea && <polygon points={windArea} fill="#0284c7" fillOpacity={0.14} />}
            {gustLine && (
              <polyline
                fill="none"
                stroke="#64748b"
                strokeWidth="1.3"
                strokeDasharray="3 2"
                points={gustLine}
              />
            )}
            {crosswindLine && (
              <polyline fill="none" stroke="#e11d48" strokeWidth="1.5" points={crosswindLine} />
            )}
            {windLine && (
              <polyline fill="none" stroke="#0284c7" strokeWidth="2.1" points={windLine} />
            )}

            {/* Interactive checkpoint dots */}
            {checkpoints.map((cp) => {
              const cx = xOf(cp.mile_marker);
              const cy = yOf(cp.wind_mph);
              const isSelected = cp.checkpoint_index === selectedCheckpointIndex;
              const isHovered = cp.checkpoint_index === hoveredCpIdx;
              const isCritical =
                cp.final_risk === 'HIGH' ||
                cp.final_risk === 'SEVERE' ||
                cp.final_risk === 'NO_TRAVEL';
              return (
                <circle
                  key={cp.checkpoint_index}
                  cx={cx}
                  cy={cy}
                  r={isSelected || isHovered ? 5.5 : isCritical ? 3.8 : 2.5}
                  fill={RISK_DOT_COLORS[cp.final_risk]}
                  stroke="#ffffff"
                  strokeWidth={isSelected || isHovered ? 1.8 : 1}
                  className="cursor-pointer transition-all"
                  onMouseEnter={() => setHoveredCpIdx(cp.checkpoint_index)}
                  onMouseLeave={() => setHoveredCpIdx(null)}
                  onClick={() => inspectCp(cp)}
                />
              );
            })}
          </svg>

          <div className="font-mono-num mt-1 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-100/80 px-2.5 py-1 text-[11px] dark:bg-slate-800/70">
            {activeCp ? (
              <>
                <span className="font-semibold">
                  MP {activeCp.mile_marker.toFixed(0)} · {activeCp.final_risk.replace('_', ' ')}
                </span>
                <span>
                  Wind {activeCp.wind_mph.toFixed(1)} mph ({activeCp.wind_compass ?? '—'}) · Gust{' '}
                  {activeCp.wind_gust_mph.toFixed(0)}
                  {activeCp.crosswind_mph != null
                    ? ` · Crosswind ${activeCp.crosswind_mph.toFixed(1)} mph`
                    : ''}
                  {activeCp.temperature_f != null
                    ? ` · ${activeCp.temperature_f.toFixed(0)}°F`
                    : ''}
                </span>
              </>
            ) : (
              <span className="opacity-75">
                Hover or click any checkpoint dot along the corridor to jump map &amp; inspect
                wind/load telemetry.
              </span>
            )}
          </div>
        </div>
      )}

      {bottomDeckTab === 'segments' && (
        <div
          id={`${tabBaseId}-panel-segments`}
          role="tabpanel"
          aria-labelledby={`${tabBaseId}-tab-segments`}
          data-testid="hazard-windows-panel"
          className="scroller max-h-36 space-y-1.5 overflow-y-auto pt-2"
        >
          {analysis.active_alerts && analysis.active_alerts.length > 0 && (
            <div className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-800 dark:text-red-200">
              <ShieldAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <div className="min-w-0">
                <span className="font-bold">
                  {analysis.active_alerts.length} Active NWS Alert(s):{' '}
                </span>
                <span>{analysis.active_alerts.map((a) => a.event).join(', ')}</span>
              </div>
            </div>
          )}

          {hazardSegments.length === 0 ? (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200">
              Clear corridor — all {activeRoute.checkpoints.length} checkpoints along{' '}
              {activeRoute.label} ({activeRoute.total_distance_miles.toFixed(0)} mi) remain at Low
              risk for {analysis.load_weight_lbs.toLocaleString()} lb.
            </div>
          ) : (
            hazardSegments.map((seg) => (
              <button
                key={seg.id}
                type="button"
                onClick={() => inspectCp(seg.peakCp)}
                className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-white/80 px-2.5 py-1.5 text-left text-xs transition hover:border-cyan-500 dark:border-slate-700/80 dark:bg-slate-900/80 dark:hover:border-cyan-400"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                        RISK_BADGE[seg.maxRisk]
                      }`}
                    >
                      {seg.maxRisk.replace('_', ' ')}
                    </span>
                    <span className="font-mono-num font-bold">
                      MP {seg.startMile.toFixed(0)}–{seg.endMile.toFixed(0)}
                    </span>
                    <span className="font-mono-num text-[11px] opacity-70">
                      (+{seg.startEta.toFixed(1)}h to +{seg.endEta.toFixed(1)}h)
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-[11px] opacity-80">
                    {seg.peakCp.triggered_rules[0]?.reason ??
                      `Peak ${seg.maxWind.toFixed(0)} mph wind along ${seg.checkpointCount} checkpoints`}
                  </div>
                </div>
                <div className="font-mono-num shrink-0 text-right text-[11px]">
                  <div className="font-bold">{seg.maxWind.toFixed(0)} mph wind</div>
                  <div className="opacity-70">
                    {seg.maxCrosswind > 0 ? `XW ${seg.maxCrosswind.toFixed(0)} · ` : ''}
                    {seg.minTemp != null ? `${seg.minTemp.toFixed(0)}°F` : ''}
                  </div>
                </div>
              </button>
            ))
          )}
        </div>
      )}
    </section>
  );
}
