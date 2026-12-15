import { CloudRain, Eye, EyeOff, Moon, Snowflake, Sun, TriangleAlert, Wind } from 'lucide-react';
import type { HeatmapMetric } from '../../api/types';
import { useTripStore } from '../../store/useTripStore';

const METRICS: Array<{ id: HeatmapMetric; label: string; Icon: typeof Wind }> = [
  { id: 'risk', label: 'Risk', Icon: TriangleAlert },
  { id: 'wind', label: 'Wind', Icon: Wind },
  { id: 'rain', label: 'Rain', Icon: CloudRain },
  { id: 'snow', label: 'Snow', Icon: Snowflake },
];

export function LayerSwitcher() {
  const heatmapMetric = useTripStore((s) => s.heatmapMetric);
  const heatmapVisible = useTripStore((s) => s.heatmapVisible);
  const heatmapOpacity = useTripStore((s) => s.heatmapOpacity);
  const resolvedTheme = useTripStore((s) => s.resolvedTheme);

  const setHeatmapMetric = useTripStore((s) => s.setHeatmapMetric);
  const setHeatmapVisible = useTripStore((s) => s.setHeatmapVisible);
  const setHeatmapOpacity = useTripStore((s) => s.setHeatmapOpacity);
  const toggleTheme = useTripStore((s) => s.toggleTheme);

  return (
    <div className="pointer-events-auto flex flex-col items-end gap-2">
      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-300/90 bg-white/92 p-1.5 shadow-lg backdrop-blur-md dark:border-slate-700/80 dark:bg-slate-900/92">
        <div role="tablist" aria-label="Weather heatmap layer" className="flex gap-1">
          {METRICS.map(({ id, label, Icon }) => {
            const active = heatmapMetric === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                data-testid={`layer-tab-${id}`}
                aria-selected={active}
                onClick={() => setHeatmapMetric(id)}
                className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition ${
                  active
                    ? 'bg-sky-600 text-white shadow-xs'
                    : 'text-slate-700 hover:bg-slate-200/70 dark:text-slate-200 dark:hover:bg-slate-800'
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
          onClick={() => setHeatmapVisible(!heatmapVisible)}
          aria-pressed={heatmapVisible}
          aria-label={heatmapVisible ? 'Hide weather heatmap' : 'Show weather heatmap'}
          className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg border border-slate-300 px-2 text-xs hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
        >
          {heatmapVisible ? (
            <Eye aria-hidden="true" className="h-4 w-4 text-sky-400" />
          ) : (
            <EyeOff aria-hidden="true" className="h-4 w-4 opacity-60" />
          )}
        </button>

        <button
          type="button"
          onClick={toggleTheme}
          data-testid="theme-toggle-btn"
          aria-label={
            resolvedTheme === 'dark' ? 'Switch to light map theme' : 'Switch to dark map theme'
          }
          className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg border border-slate-300 px-2 text-xs hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
        >
          {resolvedTheme === 'dark' ? (
            <Sun aria-hidden="true" className="h-4 w-4 text-amber-400" />
          ) : (
            <Moon aria-hidden="true" className="h-4 w-4 text-slate-700" />
          )}
        </button>
      </div>

      {heatmapVisible && (
        <div className="flex items-center gap-2 rounded-lg border border-slate-300/80 bg-white/88 px-2.5 py-1 text-[11px] shadow backdrop-blur-md dark:border-slate-700/80 dark:bg-slate-900/88">
          <label htmlFor="hm-opacity" className="font-medium opacity-75">
            Opacity
          </label>
          <input
            id="hm-opacity"
            type="range"
            min={0.25}
            max={0.85}
            step={0.05}
            value={heatmapOpacity}
            onChange={(e) => setHeatmapOpacity(Number(e.target.value))}
            className="w-20 accent-sky-500"
          />
          <span className="font-mono-num w-8 text-right font-semibold">
            {Math.round(heatmapOpacity * 100)}%
          </span>
        </div>
      )}
    </div>
  );
}
