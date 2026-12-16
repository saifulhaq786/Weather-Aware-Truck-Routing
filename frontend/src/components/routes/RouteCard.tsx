import { AlertTriangle, CheckCircle2, Clock, ShieldAlert } from 'lucide-react';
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
}

export function RouteCard({
  route,
  isSelected,
  advisory,
  onSelect,
  onHover,
  onApplyAdvisory,
}: RouteCardProps) {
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

        <div className="mt-2.5">
          <RiskBreakdownBar
            breakdown={route.risk_breakdown}
            totalDistanceMiles={route.total_distance_miles}
          />
        </div>
      </button>
    </article>
  );
}
