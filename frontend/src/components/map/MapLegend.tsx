import type { HeatmapMetric } from '../../api/types';
import { useTripStore } from '../../store/useTripStore';

const SCALES: Record<
  HeatmapMetric,
  { title: string; items: Array<{ label: string; colorClass: string }> }
> = {
  risk: {
    title: 'Combined Risk (Load Applied)',
    items: [
      { label: 'Low', colorClass: 'bg-teal-400' },
      { label: 'Mod', colorClass: 'bg-amber-400' },
      { label: 'High', colorClass: 'bg-orange-500' },
      { label: 'Severe', colorClass: 'bg-red-500' },
      { label: 'No Travel', colorClass: 'bg-fuchsia-500' },
    ],
  },
  wind: {
    title: 'Sustained Wind (mph)',
    items: [
      { label: '<25', colorClass: 'bg-cyan-400' },
      { label: '25–34', colorClass: 'bg-amber-400' },
      { label: '35–44', colorClass: 'bg-orange-500' },
      { label: '45–54', colorClass: 'bg-red-500' },
      { label: '≥55', colorClass: 'bg-fuchsia-500' },
    ],
  },
  rain: {
    title: 'Liquid Rain (in/hr)',
    items: [
      { label: '<0.10', colorClass: 'bg-sky-300' },
      { label: '0.10–0.25', colorClass: 'bg-blue-500' },
      { label: '0.25–0.50', colorClass: 'bg-indigo-500' },
      { label: '0.50–1.00', colorClass: 'bg-purple-600' },
      { label: '>1.00', colorClass: 'bg-fuchsia-500' },
    ],
  },
  snow: {
    title: 'Snowfall (in/hr)',
    items: [
      { label: '<0.5', colorClass: 'bg-sky-100' },
      { label: '0.5–1.0', colorClass: 'bg-sky-300' },
      { label: '1.0–2.0', colorClass: 'bg-indigo-400' },
      { label: '2.0–3.0', colorClass: 'bg-purple-500' },
      { label: '>3.0', colorClass: 'bg-fuchsia-500' },
    ],
  },
};

export function MapLegend() {
  const metric = useTripStore((s) => s.heatmapMetric);
  const scale = SCALES[metric];

  return (
    <div className="pointer-events-auto rounded-xl border border-slate-300/90 bg-white/90 px-3 py-2 text-[11px] shadow-lg backdrop-blur-md dark:border-slate-700/80 dark:bg-slate-900/90">
      <div className="font-bold tracking-wide uppercase opacity-80">{scale.title}</div>
      <div className="mt-1.5 flex flex-wrap items-center gap-2.5">
        {scale.items.map((item) => (
          <div key={item.label} className="flex items-center gap-1">
            <span className={`inline-block h-2.5 w-2.5 rounded-full ${item.colorClass}`} />
            <span className="font-mono-num font-medium">{item.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
