import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import type { RouteOption } from '../../api/types';
import { formatDurationSeconds } from '../../utils/formatters';

interface RouteComparisonModalProps {
  open: boolean;
  routes: RouteOption[];
  rationale: string;
  onClose: () => void;
}

export function RouteComparisonModal({
  open,
  routes,
  rationale,
  onClose,
}: RouteComparisonModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      aria-labelledby="cmp-modal-title"
      className="m-auto w-[min(94vw,46rem)] rounded-2xl border border-slate-300 bg-white p-5 text-slate-900 shadow-2xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 id="cmp-modal-title" className="text-lg font-bold">
            4-Tier Route Recommendation Matrix
          </h2>
          <p className="mt-1 text-xs opacity-80">{rationale}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close route comparison dialog"
          className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg border border-slate-300 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
        >
          <X aria-hidden="true" className="h-4 w-4" />
        </button>
      </div>

      <div className="mt-4 overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <caption className="visually-hidden">
            Comparison of route options across safety gate and four priority tiers
          </caption>
          <thead>
            <tr className="border-b border-slate-300 dark:border-slate-700">
              <th scope="col" className="py-2 pr-3 font-semibold">
                Ranking Criterion
              </th>
              {routes.map((r) => (
                <th key={r.route_id} scope="col" className="px-2 py-2 font-bold">
                  #{r.recommendation_rank} {r.label}
                  {r.is_recommended && (
                    <span className="ml-1.5 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-700 dark:text-emerald-300">
                      BEST
                    </span>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="font-mono-num divide-y divide-slate-200 dark:divide-slate-800">
            <tr>
              <th scope="row" className="py-2.5 pr-3 font-sans font-semibold">
                Tier 0 · No Travel Miles (Safety Gate)
              </th>
              {routes.map((r) => (
                <td key={r.route_id} className="px-2 py-2.5">
                  {r.risk_breakdown.no_travel_miles.toFixed(1)} mi
                </td>
              ))}
            </tr>
            <tr>
              <th scope="row" className="py-2.5 pr-3 font-sans font-semibold">
                Tier 1 · Fewest Severe Miles
              </th>
              {routes.map((r) => (
                <td key={r.route_id} className="px-2 py-2.5">
                  {r.risk_breakdown.severe_miles.toFixed(1)} mi
                </td>
              ))}
            </tr>
            <tr>
              <th scope="row" className="py-2.5 pr-3 font-sans font-semibold">
                Tier 2 · Fewest High Miles
              </th>
              {routes.map((r) => (
                <td key={r.route_id} className="px-2 py-2.5">
                  {r.risk_breakdown.high_miles.toFixed(1)} mi
                </td>
              ))}
            </tr>
            <tr>
              <th scope="row" className="py-2.5 pr-3 font-sans font-semibold">
                Tier 3 · Lowest Avg Risk (1.0–5.0)
              </th>
              {routes.map((r) => (
                <td key={r.route_id} className="px-2 py-2.5">
                  {r.avg_risk_score.toFixed(3)}
                </td>
              ))}
            </tr>
            <tr>
              <th scope="row" className="py-2.5 pr-3 font-sans font-semibold">
                Tier 4 · Shortest Travel Time
              </th>
              {routes.map((r) => (
                <td key={r.route_id} className="px-2 py-2.5">
                  {formatDurationSeconds(r.duration_seconds)} ({r.total_distance_miles} mi)
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </dialog>
  );
}
