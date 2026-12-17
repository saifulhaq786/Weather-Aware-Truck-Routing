import { BarChart3 } from 'lucide-react';
import { useTripStore } from '../../store/useTripStore';
import { buildGoogleMapsDirectionsUrl } from '../../utils/exportBrief';
import { LoadingSkeletons } from './LoadingSkeletons';
import { RouteCard } from './RouteCard';
import { RouteComparisonModal } from './RouteComparisonModal';

export function RouteCardList() {
  const analysis = useTripStore((s) => s.analysis);
  const isLoading = useTripStore((s) => s.isLoading);
  const selectedRouteId = useTripStore((s) => s.selectedRouteId);
  const isComparisonOpen = useTripStore((s) => s.isComparisonOpen);

  const setSelectedRouteId = useTripStore((s) => s.setSelectedRouteId);
  const setHoveredRouteId = useTripStore((s) => s.setHoveredRouteId);
  const setComparisonOpen = useTripStore((s) => s.setComparisonOpen);
  const applyDepartureAdvisory = useTripStore((s) => s.applyDepartureAdvisory);
  const startNavigation = useTripStore((s) => s.startNavigation);

  if (isLoading) {
    return <LoadingSkeletons />;
  }

  if (!analysis) {
    return null;
  }

  return (
    <section
      aria-label="Route options"
      className="flex flex-col gap-2.5"
      data-testid="route-card-list"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-bold tracking-wide text-[#335068] uppercase dark:text-slate-300">
          {analysis.routes.length} Route Options Evaluated
        </h2>
        <button
          type="button"
          onClick={() => setComparisonOpen(true)}
          className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-sky-200 bg-white/90 px-2.5 py-1 text-xs font-semibold text-[#0369a1] transition hover:border-cyan-500 hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-900 dark:text-cyan-300 dark:hover:bg-slate-800"
        >
          <BarChart3 aria-hidden="true" className="h-3.5 w-3.5 text-[#0284c7] dark:text-cyan-400" />
          Compare All {analysis.routes.length}
        </button>
      </div>

      {analysis.warnings.length > 0 && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
          {analysis.warnings.map((w, idx) => (
            <p key={idx}>{w}</p>
          ))}
        </div>
      )}

      {analysis.routes.map((route) => (
        <RouteCard
          key={route.route_id}
          route={route}
          isSelected={route.route_id === selectedRouteId}
          advisory={analysis.departure_advisory ?? null}
          onSelect={(id) => setSelectedRouteId(id)}
          onHover={(id) => setHoveredRouteId(id)}
          onApplyAdvisory={() => void applyDepartureAdvisory()}
          onStartDirections={() => startNavigation(route.route_id, 0)}
          googleMapsUrl={buildGoogleMapsDirectionsUrl(analysis.origin, analysis.destination, route)}
        />
      ))}

      <RouteComparisonModal
        open={isComparisonOpen}
        routes={analysis.routes}
        rationale={analysis.recommendation_rationale}
        onClose={() => setComparisonOpen(false)}
      />
    </section>
  );
}
