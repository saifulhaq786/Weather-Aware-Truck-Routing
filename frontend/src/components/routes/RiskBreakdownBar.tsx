import type { RouteOption } from '../../api/types';

interface RiskBreakdownBarProps {
  breakdown: RouteOption['risk_breakdown'];
  totalDistanceMiles: number;
}

const SEGMENTS: Array<{
  key: keyof RouteOption['risk_breakdown'];
  label: string;
  barClass: string;
  chipClass: string;
}> = [
  {
    key: 'no_travel_miles',
    label: 'No Travel',
    barClass: 'bg-fuchsia-500',
    chipClass: 'text-fuchsia-600 dark:text-fuchsia-300',
  },
  {
    key: 'severe_miles',
    label: 'Severe',
    barClass: 'bg-red-500',
    chipClass: 'text-red-600 dark:text-red-300',
  },
  {
    key: 'high_miles',
    label: 'High',
    barClass: 'bg-orange-500',
    chipClass: 'text-orange-600 dark:text-orange-300',
  },
  {
    key: 'moderate_miles',
    label: 'Mod',
    barClass: 'bg-amber-400',
    chipClass: 'text-amber-600 dark:text-amber-300',
  },
  {
    key: 'low_miles',
    label: 'Low',
    barClass: 'bg-teal-400',
    chipClass: 'text-teal-600 dark:text-teal-300',
  },
];

export function RiskBreakdownBar({ breakdown, totalDistanceMiles }: RiskBreakdownBarProps) {
  const denom = Math.max(0.1, totalDistanceMiles);

  return (
    <div className="flex flex-col gap-1.5">
      <div
        className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"
        role="img"
        aria-label={`Risk breakdown: ${breakdown.no_travel_miles} No Travel, ${breakdown.severe_miles} Severe, ${breakdown.high_miles} High, ${breakdown.moderate_miles} Moderate, ${breakdown.low_miles} Low miles`}
      >
        {SEGMENTS.map((seg) => {
          const miles = breakdown[seg.key];
          if (miles <= 0) return null;
          const pct = Math.max(1.5, (miles / denom) * 100);
          return (
            <div
              key={seg.key}
              style={{ width: `${pct}%` }}
              className={`${seg.barClass} h-full transition-all`}
              title={`${seg.label}: ${miles.toFixed(1)} mi`}
            />
          );
        })}
      </div>

      <div className="font-mono-num flex flex-wrap gap-x-2.5 gap-y-0.5 text-[11px]">
        {SEGMENTS.map((seg) => {
          const miles = breakdown[seg.key];
          if (miles <= 0 && seg.key !== 'severe_miles' && seg.key !== 'high_miles') return null;
          return (
            <span key={seg.key} className={`font-medium ${seg.chipClass}`}>
              {seg.label}: {miles.toFixed(1)}m
            </span>
          );
        })}
      </div>
    </div>
  );
}
