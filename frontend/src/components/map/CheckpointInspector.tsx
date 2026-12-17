import { useEffect } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  Navigation2,
  ShieldAlert,
  Snowflake,
  Thermometer,
  X,
} from 'lucide-react';
import { useTripStore } from '../../store/useTripStore';
import { formatLocalIsoTimestamp, formatOffsetHours } from '../../utils/formatters';

const BADGE_STYLES: Record<string, string> = {
  LOW: 'bg-teal-500/20 text-teal-700 dark:text-teal-300',
  MODERATE: 'bg-amber-500/20 text-amber-700 dark:text-amber-300',
  HIGH: 'bg-orange-500/20 text-orange-700 dark:text-orange-300',
  SEVERE: 'bg-red-500/20 text-red-700 dark:text-red-300',
  NO_TRAVEL: 'bg-fuchsia-500/25 text-fuchsia-700 dark:text-fuchsia-200',
};

export function CheckpointInspector() {
  const analysis = useTripStore((s) => s.analysis);
  const selectedRouteId = useTripStore((s) => s.selectedRouteId);
  const selectedCheckpointIndex = useTripStore((s) => s.selectedCheckpointIndex);

  const setSelectedCheckpointIndex = useTripStore((s) => s.setSelectedCheckpointIndex);
  const setSliderHour = useTripStore((s) => s.setSliderHour);
  const setIsPlaying = useTripStore((s) => s.setIsPlaying);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && selectedCheckpointIndex !== null) {
        setSelectedCheckpointIndex(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedCheckpointIndex, setSelectedCheckpointIndex]);

  if (!analysis || selectedRouteId === null || selectedCheckpointIndex === null) {
    return null;
  }

  const route = analysis.routes.find((r) => r.route_id === selectedRouteId);
  const cp = route?.checkpoints.find((c) => c.checkpoint_index === selectedCheckpointIndex);
  if (!route || !cp) return null;

  const canPrev = cp.checkpoint_index > 0;
  const canNext = cp.checkpoint_index < route.checkpoints.length - 1;
  const jumpHour = Math.min(48, Math.round(cp.eta_offset_hours));

  return (
    <aside
      data-testid="checkpoint-inspector"
      aria-label="Checkpoint telemetry inspector"
      className="glass-surface pointer-events-auto w-[min(92vw,20.5rem)] shrink-0 rounded-2xl p-3.5 shadow-2xl"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-[11px] font-semibold opacity-70">{route.label}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
            <span className="font-mono-num text-sm font-bold">
              Mile {cp.mile_marker.toFixed(1)}
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                BADGE_STYLES[cp.final_risk] ?? ''
              }`}
            >
              {cp.load_escalated
                ? `${cp.base_risk} → ${cp.final_risk}`
                : cp.final_risk.replace('_', ' ')}
            </span>
            {cp.load_escalated && (
              <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                <ShieldAlert aria-hidden="true" className="h-2.5 w-2.5" />
                LOAD ESCALATED
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={!canPrev}
            onClick={() => setSelectedCheckpointIndex(cp.checkpoint_index - 1)}
            aria-label="Previous checkpoint"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-300 disabled:opacity-35 dark:border-slate-700"
          >
            <ChevronLeft aria-hidden="true" className="h-4 w-4" />
          </button>
          <button
            type="button"
            disabled={!canNext}
            onClick={() => setSelectedCheckpointIndex(cp.checkpoint_index + 1)}
            aria-label="Next checkpoint"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-300 disabled:opacity-35 dark:border-slate-700"
          >
            <ChevronRight aria-hidden="true" className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setSelectedCheckpointIndex(null)}
            aria-label="Close checkpoint inspector"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-300 dark:border-slate-700"
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg bg-slate-100/90 px-2.5 py-2 text-xs dark:bg-slate-800/80">
        <div>
          <div className="font-semibold">
            {formatLocalIsoTimestamp(cp.eta_local)} ({cp.timezone_abbr})
          </div>
          <div className="font-mono-num text-[11px] opacity-70">
            {formatOffsetHours(cp.eta_offset_hours)} from departure
          </div>
        </div>
        {cp.eta_offset_hours <= 48 && (
          <button
            type="button"
            data-testid="jump-to-arrival-btn"
            onClick={() => {
              setIsPlaying(false);
              setSliderHour(jumpHour);
            }}
            className="aqua-primary-btn inline-flex min-h-8 shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-white"
          >
            <Clock aria-hidden="true" className="h-3 w-3" />
            Jump +{jumpHour}h
          </button>
        )}
      </div>

      <div className="font-mono-num mt-2.5 grid grid-cols-3 gap-2 text-xs">
        <div className="rounded-lg border border-slate-200 p-2 dark:border-slate-800">
          <div className="text-[10px] uppercase opacity-65">Wind</div>
          <div className="font-bold">
            {cp.wind_mph.toFixed(1)} mph{' '}
            {cp.wind_compass && (
              <span className="text-[10px] font-semibold">({cp.wind_compass})</span>
            )}
          </div>
          <div className="text-[10px] opacity-65">
            Gust {cp.wind_gust_mph.toFixed(0)}
            {cp.crosswind_mph != null ? ` · XW ${cp.crosswind_mph.toFixed(0)}` : ''}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 p-2 dark:border-slate-800">
          <div className="text-[10px] uppercase opacity-65">Rain</div>
          <div className="font-bold">{cp.rain_in_hr.toFixed(2)} in/hr</div>
          {cp.visibility_miles != null && (
            <div className="mt-0.5 flex items-center gap-1 text-[10px] opacity-70">
              <Eye aria-hidden="true" className="h-2.5 w-2.5" />
              {cp.visibility_miles.toFixed(1)} mi vis
            </div>
          )}
        </div>
        <div className="rounded-lg border border-slate-200 p-2 dark:border-slate-800">
          <div className="text-[10px] uppercase opacity-65">Snow / Temp</div>
          <div className="font-bold">{cp.snow_in_hr.toFixed(2)} in/hr</div>
          {cp.temperature_f != null && (
            <div className="mt-0.5 flex items-center gap-1 text-[10px] opacity-75">
              <Thermometer aria-hidden="true" className="h-2.5 w-2.5" />
              {cp.temperature_f.toFixed(0)}°F
            </div>
          )}
        </div>
      </div>

      {(cp.crosswind_mph != null || cp.route_bearing_deg != null || cp.freezing_precip_risk) && (
        <div className="font-mono-num mt-2 flex flex-wrap items-center gap-1.5 text-[10px]">
          {cp.route_bearing_deg != null && (
            <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
              <Navigation2
                aria-hidden="true"
                className="h-2.5 w-2.5"
                style={{ transform: `rotate(${cp.route_bearing_deg}deg)` }}
              />
              Hdg {Math.round(cp.route_bearing_deg)}°
            </span>
          )}
          {cp.crosswind_mph != null && (
            <span
              className={`rounded-md px-2 py-0.5 font-semibold ${
                cp.crosswind_mph >= 25
                  ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                  : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              Crosswind {cp.crosswind_mph.toFixed(1)} mph
            </span>
          )}
          {cp.freezing_precip_risk && (
            <span className="inline-flex items-center gap-1 rounded-md bg-cyan-500/15 px-2 py-0.5 font-semibold text-cyan-800 dark:text-cyan-300">
              <Snowflake aria-hidden="true" className="h-2.5 w-2.5" />
              Freeze / Road Icing
            </span>
          )}
        </div>
      )}

      {cp.triggered_rules.length > 0 && (
        <ul className="mt-2.5 flex flex-col gap-1 text-[11px]">
          {cp.triggered_rules.map((rule, idx) => (
            <li
              key={`${rule.code}-${idx}`}
              className="rounded-md bg-slate-100 px-2 py-1 text-slate-800 dark:bg-slate-800/90 dark:text-slate-200"
            >
              {rule.reason}
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
