import { useMemo } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Navigation,
  ShieldAlert,
  Snowflake,
  Wind,
} from 'lucide-react';
import type { DepartureAdvisory, RouteOption } from '../../api/types';
import { formatDurationSeconds, formatLocalIsoTimestamp } from '../../utils/formatters';
import { RiskBreakdownBar } from './RiskBreakdownBar';

interface RouteCardProps {
  route: RouteOption;
  isSelected: boolean;
  advisory: DepartureAdvisory | null;
  onSelect: (routeId: string) => void;
  onHover: (routeId: string | null) => void;
  onApplyAdvisory: () => void;
  onStartDirections?: () => void;
  googleMapsUrl?: string;
}

export function RouteCard({
  route,
  isSelected,
  advisory,
  onSelect,
  onHover,
  onApplyAdvisory,
  onStartDirections,
  googleMapsUrl,
}: RouteCardProps) {
  const telemetrySummary = useMemo(() => {
    if (route.checkpoints.length === 0) return null;
    let peakWind = 0;
    let peakGust = 0;
    let peakCrosswind = 0;
    let peakSnow = 0;
    let peakRain = 0;
    let freezeCount = 0;
    for (const cp of route.checkpoints) {
      if (cp.wind_mph > peakWind) peakWind = cp.wind_mph;
      if (cp.wind_gust_mph > peakGust) peakGust = cp.wind_gust_mph;
      if ((cp.crosswind_mph ?? 0) > peakCrosswind) peakCrosswind = cp.crosswind_mph ?? 0;
      if (cp.snow_in_hr > peakSnow) peakSnow = cp.snow_in_hr;
      if (cp.rain_in_hr > peakRain) peakRain = cp.rain_in_hr;
      if (cp.freezing_precip_risk) freezeCount += 1;
    }
    return { peakWind, peakGust, peakCrosswind, peakSnow, peakRain, freezeCount };
  }, [route.checkpoints]);

  const showAdvisoryBanner =
    route.has_no_travel &&
    advisory &&
    (advisory.suggested_route_id === route.route_id || route.is_recommended);

  return (
    <article
      data-testid={`route-card-${route.route_id}`}
      onMouseEnter={() => onHover(route.route_id)}
      onMouseLeave={() => onHover(null)}
      className={`rounded-xl border p-3.5 transition ${
        isSelected
          ? 'border-cyan-500 bg-cyan-50/75 shadow-md ring-1 ring-cyan-400/45 dark:border-cyan-400 dark:bg-cyan-950/35'
          : 'border-slate-300 bg-white hover:border-slate-400 dark:border-slate-800 dark:bg-slate-900/90 dark:hover:border-slate-700'
      }`}
    >
      {route.has_no_travel && (
        <div
          role="alert"
          className="mb-2.5 flex flex-col gap-1.5 rounded-lg border border-fuchsia-500/50 bg-fuchsia-500/15 px-3 py-2 text-xs text-fuchsia-800 dark:text-fuchsia-200"
        >
          <div className="flex items-center gap-1.5 font-bold">
            <ShieldAlert aria-hidden="true" className="h-4 w-4 shrink-0 text-fuchsia-400" />
            <span>
              NO TRAVEL TRIGGERED — {route.risk_breakdown.no_travel_miles.toFixed(1)} mi impassable
            </span>
          </div>
          {showAdvisoryBanner && advisory && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <span className="text-[11px] opacity-90">{advisory.reason}</span>
              <button
                type="button"
                onClick={onApplyAdvisory}
                className="min-h-8 rounded-md bg-fuchsia-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-fuchsia-500"
              >
                Apply +{advisory.delay_hours}h Departure
              </button>
            </div>
          )}
        </div>
      )}

      <button
        type="button"
        onClick={() => onSelect(route.route_id)}
        aria-pressed={isSelected}
        className="w-full text-left focus-visible:outline-2 focus-visible:outline-sky-500"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-bold uppercase opacity-60">
                Option {route.recommendation_rank}
              </span>
              {route.is_recommended && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 aria-hidden="true" className="h-3 w-3" />
                  RECOMMENDED
                </span>
              )}
              {route.load_escalated_count > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                  <AlertTriangle aria-hidden="true" className="h-3 w-3" />
                  {route.load_escalated_count} Load Escalated
                </span>
              )}
            </div>
            <h3 className="mt-1 text-sm leading-snug font-bold">{route.label}</h3>
          </div>

          <span className="font-mono-num shrink-0 rounded-lg border border-slate-300 px-2 py-1 text-xs font-bold dark:border-slate-700">
            Risk {route.avg_risk_score.toFixed(2)}
          </span>
        </div>

        <p className="mt-1.5 text-xs leading-relaxed opacity-80">{route.recommendation_reason}</p>

        <div className="font-mono-num mt-2.5 grid grid-cols-3 gap-2 rounded-lg bg-slate-100/90 px-2.5 py-2 text-xs dark:bg-slate-800/70">
          <div>
            <div className="text-[10px] uppercase opacity-65">Drive Time</div>
            <div className="font-bold">{formatDurationSeconds(route.duration_seconds)}</div>
          </div>
          <div>
            <div className="text-[10px] uppercase opacity-65">Distance</div>
            <div className="font-bold">{route.total_distance_miles.toLocaleString()} mi</div>
          </div>
          <div>
            <div className="flex items-center gap-1 text-[10px] uppercase opacity-65">
              <Clock aria-hidden="true" className="h-2.5 w-2.5" />
              Arrival
            </div>
            <div className="truncate font-bold">
              {formatLocalIsoTimestamp(route.eta_arrival_local)}
            </div>
          </div>
        </div>

        {telemetrySummary && (
          <div className="font-mono-num mt-2 flex flex-wrap items-center gap-1.5 text-[10px]">
            <span className="inline-flex items-center gap-1 rounded-md bg-sky-500/10 px-1.5 py-0.5 font-semibold text-[#0369a1] dark:text-cyan-300">
              <Wind aria-hidden="true" className="h-2.5 w-2.5" />
              Peak {telemetrySummary.peakWind.toFixed(0)} / Gust{' '}
              {telemetrySummary.peakGust.toFixed(0)} mph
            </span>
            {telemetrySummary.peakCrosswind > 0 && (
              <span
                className={`rounded-md px-1.5 py-0.5 font-semibold ${
                  telemetrySummary.peakCrosswind >= 25
                    ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                    : 'bg-slate-200/70 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                XW {telemetrySummary.peakCrosswind.toFixed(0)} mph
              </span>
            )}
            {telemetrySummary.peakSnow >= 0.05 ? (
              <span className="inline-flex items-center gap-1 rounded-md bg-indigo-500/10 px-1.5 py-0.5 font-semibold text-indigo-700 dark:text-indigo-300">
                <Snowflake aria-hidden="true" className="h-2.5 w-2.5" />
                {telemetrySummary.peakSnow.toFixed(2)} in/h snow
              </span>
            ) : (
              telemetrySummary.peakRain >= 0.02 && (
                <span className="rounded-md bg-sky-500/10 px-1.5 py-0.5 font-semibold text-sky-800 dark:text-sky-300">
                  {telemetrySummary.peakRain.toFixed(2)} in/h rain
                </span>
              )
            )}
            {telemetrySummary.freezeCount > 0 && (
              <span className="rounded-md bg-cyan-500/15 px-1.5 py-0.5 font-semibold text-cyan-800 dark:text-cyan-300">
                {telemetrySummary.freezeCount} icing pt
              </span>
            )}
          </div>
        )}

        <div className="mt-2">
          <RiskBreakdownBar
            breakdown={route.risk_breakdown}
            totalDistanceMiles={route.total_distance_miles}
          />
        </div>
      </button>

      {(googleMapsUrl ||
        (onStartDirections && route.directions && route.directions.length > 0)) && (
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 pt-2 dark:border-slate-800">
          {googleMapsUrl ? (
            <a
              href={googleMapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid={`route-gmaps-link-${route.route_id}`}
              aria-label={`Open ${route.label} in Google Maps`}
              className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-sky-200 bg-white px-2.5 text-xs font-semibold text-[#0369a1] no-underline transition hover:border-sky-400 hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-900 dark:text-cyan-300 dark:hover:bg-slate-800"
            >
              <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
              Google Maps
            </a>
          ) : (
            <span />
          )}
          {onStartDirections && route.directions && route.directions.length > 0 && (
            <button
              type="button"
              data-testid={`route-directions-btn-${route.route_id}`}
              onClick={onStartDirections}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-500/20 dark:text-emerald-300"
            >
              <Navigation aria-hidden="true" className="h-3.5 w-3.5" />
              Directions ({route.directions.length})
            </button>
          )}
        </div>
      )}
    </article>
  );
}
