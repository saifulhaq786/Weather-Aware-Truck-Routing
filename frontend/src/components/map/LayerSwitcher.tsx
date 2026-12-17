import {
  CloudRain,
  Compass,
  Crosshair,
  Eye,
  EyeOff,
  Globe2,
  Layers,
  Map as MapIcon,
  Moon,
  Satellite,
  Snowflake,
  Sun,
  TriangleAlert,
  Wind,
} from 'lucide-react';
import { useState } from 'react';
import type { BasemapStyle, HeatmapMetric } from '../../api/types';
import { useTripStore } from '../../store/useTripStore';

const METRICS: Array<{ id: HeatmapMetric; label: string; Icon: typeof Wind }> = [
  { id: 'risk', label: 'Risk', Icon: TriangleAlert },
  { id: 'wind', label: 'Wind', Icon: Wind },
  { id: 'rain', label: 'Rain', Icon: CloudRain },
  { id: 'snow', label: 'Snow', Icon: Snowflake },
];

const BASEMAPS: Array<{ id: BasemapStyle; label: string; Icon: typeof MapIcon }> = [
  { id: 'liberty', label: 'World Streets', Icon: MapIcon },
  { id: 'positron', label: 'Clean', Icon: MapIcon },
  { id: 'satellite', label: 'Satellite', Icon: Satellite },
  { id: 'dark', label: 'Night', Icon: Moon },
];

export function LayerSwitcher() {
  const analysis = useTripStore((s) => s.analysis);
  const heatmapMetric = useTripStore((s) => s.heatmapMetric);
  const heatmapVisible = useTripStore((s) => s.heatmapVisible);
  const heatmapOpacity = useTripStore((s) => s.heatmapOpacity);
  const resolvedTheme = useTripStore((s) => s.resolvedTheme);
  const basemapStyle = useTripStore((s) => s.basemapStyle);
  const mapProjection = useTripStore((s) => s.mapProjection);
  const autoRotateCamera = useTripStore((s) => s.autoRotateCamera);

  const setHeatmapMetric = useTripStore((s) => s.setHeatmapMetric);
  const setHeatmapVisible = useTripStore((s) => s.setHeatmapVisible);
  const setHeatmapOpacity = useTripStore((s) => s.setHeatmapOpacity);
  const toggleTheme = useTripStore((s) => s.toggleTheme);
  const setBasemapStyle = useTripStore((s) => s.setBasemapStyle);
  const setMapProjection = useTripStore((s) => s.setMapProjection);
  const setAutoRotateCamera = useTripStore((s) => s.setAutoRotateCamera);
  const triggerFitBounds = useTripStore((s) => s.triggerFitBounds);
  const [mobileOptionsOpen, setMobileOptionsOpen] = useState(false);

  return (
    <div className="pointer-events-auto flex max-w-full flex-col items-end gap-1.5 sm:gap-2">
      <div className="glass-surface flex flex-wrap items-center justify-end gap-1 rounded-2xl p-1 shadow-lg sm:gap-1.5 sm:p-1.5">
        <div role="tablist" aria-label="Weather heatmap layer" className="flex gap-0.5 sm:gap-1">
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
                className={`inline-flex min-h-8 items-center gap-1 rounded-xl px-2 text-[11px] font-semibold transition sm:min-h-9 sm:gap-1.5 sm:px-2.5 sm:text-xs ${
                  active
                    ? 'aqua-primary-btn text-white shadow-xs'
                    : 'text-[#1e3a52] hover:bg-sky-50 dark:text-slate-200 dark:hover:bg-slate-800'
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
          title={heatmapVisible ? 'Hide weather overlay' : 'Show weather overlay'}
          className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-xl border border-sky-200/80 bg-white/80 px-1.5 text-xs transition hover:border-sky-400 hover:bg-sky-50 sm:min-h-9 sm:min-w-9 sm:px-2 dark:border-slate-700 dark:bg-slate-900/80 dark:hover:bg-slate-800"
        >
          {heatmapVisible ? (
            <Eye
              aria-hidden="true"
              className="h-3.5 w-3.5 text-[#0088cc] sm:h-4 sm:w-4 dark:text-cyan-400"
            />
          ) : (
            <EyeOff aria-hidden="true" className="h-3.5 w-3.5 opacity-60 sm:h-4 sm:w-4" />
          )}
        </button>

        <button
          type="button"
          onClick={() => setMapProjection(mapProjection === 'globe' ? 'mercator' : 'globe')}
          data-testid="projection-toggle-btn"
          aria-pressed={mapProjection === 'globe'}
          aria-label={
            mapProjection === 'globe' ? 'Switch to 2D flat map' : 'Switch to 3D earth globe'
          }
          title={
            mapProjection === 'globe'
              ? '3D Globe active (click for 2D flat)'
              : '2D Flat active (click for 3D Globe)'
          }
          className={`inline-flex min-h-8 items-center gap-1 rounded-xl border px-2 text-xs font-semibold transition sm:min-h-9 sm:px-2.5 ${
            mapProjection === 'globe'
              ? 'border-cyan-500/50 bg-cyan-50/90 text-[#0369a1] dark:border-cyan-500/40 dark:bg-cyan-950/60 dark:text-cyan-300'
              : 'border-sky-200/80 bg-white/80 text-[#335068] hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-900/80 dark:text-slate-200'
          }`}
        >
          <Globe2 aria-hidden="true" className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">
            {mapProjection === 'globe' ? '3D Globe' : '2D Map'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setAutoRotateCamera(!autoRotateCamera)}
          data-testid="orient-toggle-btn"
          aria-pressed={autoRotateCamera}
          aria-label={
            autoRotateCamera
              ? 'Route-Up camera orientation active (click for North-Up)'
              : 'North-Up camera active (click for Route-Up orientation)'
          }
          title={
            autoRotateCamera
              ? 'Route-Up: automatically rotates map along corridor & turns'
              : 'North-Up: locks map facing North'
          }
          className={`inline-flex min-h-8 items-center gap-1 rounded-xl border px-2 text-xs font-semibold transition sm:min-h-9 sm:px-2.5 ${
            autoRotateCamera
              ? 'border-cyan-500/50 bg-cyan-50/90 text-[#0369a1] dark:border-cyan-500/40 dark:bg-cyan-950/60 dark:text-cyan-300'
              : 'border-sky-200/80 bg-white/80 text-[#335068] hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-900/80 dark:text-slate-200'
          }`}
        >
          <Compass aria-hidden="true" className="h-3.5 w-3.5" />
          <span className="hidden md:inline">{autoRotateCamera ? 'Route-Up' : 'North-Up'}</span>
        </button>

        {analysis && (
          <button
            type="button"
            onClick={triggerFitBounds}
            data-testid="fit-route-btn"
            aria-label="Center map on active corridor"
            title="Fit active corridor"
            className="hidden min-h-9 items-center gap-1 rounded-xl border border-sky-200/80 bg-white/80 px-2.5 text-xs font-semibold text-[#0369a1] transition hover:border-sky-400 hover:bg-sky-50 sm:inline-flex dark:border-slate-700 dark:bg-slate-900/80 dark:text-cyan-300"
          >
            <Crosshair aria-hidden="true" className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Fit</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setMobileOptionsOpen((v) => !v)}
          aria-expanded={mobileOptionsOpen}
          aria-label="Toggle basemap styles and opacity"
          className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-xl border border-sky-200/80 bg-white/80 px-1.5 text-xs text-[#0369a1] sm:hidden dark:border-slate-700 dark:bg-slate-900/80 dark:text-cyan-300"
        >
          <Layers aria-hidden="true" className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={toggleTheme}
          data-testid="theme-toggle-btn"
          aria-label={
            resolvedTheme === 'dark' ? 'Switch to light map theme' : 'Switch to dark map theme'
          }
          className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-xl border border-sky-200/80 bg-white/80 px-1.5 text-xs transition hover:border-sky-400 hover:bg-sky-50 sm:min-h-9 sm:min-w-9 sm:px-2 dark:border-slate-700 dark:bg-slate-900/80 dark:hover:bg-slate-800"
        >
          {resolvedTheme === 'dark' ? (
            <Sun aria-hidden="true" className="h-3.5 w-3.5 text-amber-400 sm:h-4 sm:w-4" />
          ) : (
            <Moon aria-hidden="true" className="h-3.5 w-3.5 text-[#0369a1] sm:h-4 sm:w-4" />
          )}
        </button>
      </div>

      <div
        className={`${
          mobileOptionsOpen ? 'flex' : 'hidden sm:flex'
        } flex-wrap items-center justify-end gap-2`}
      >
        <div
          role="group"
          aria-label="Basemap style"
          className="glass-surface flex items-center gap-1 rounded-xl p-1 text-[11px] shadow-md"
        >
          {BASEMAPS.map(({ id, label, Icon }) => {
            const active = basemapStyle === id;
            return (
              <button
                key={id}
                type="button"
                data-testid={`basemap-${id}`}
                aria-pressed={active}
                onClick={() => setBasemapStyle(id)}
                className={`inline-flex min-h-7 items-center gap-1 rounded-lg px-2 font-semibold transition ${
                  active
                    ? 'bg-[#0369a1] text-white dark:bg-cyan-600'
                    : 'text-[#335068] hover:bg-sky-50 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <Icon aria-hidden="true" className="h-3 w-3" />
                {label}
              </button>
            );
          })}
        </div>

        {heatmapVisible && (
          <div className="glass-surface flex items-center gap-2 rounded-xl px-2.5 py-1 text-[11px] shadow-md">
            <label htmlFor="hm-opacity" className="font-medium text-[#335068] dark:text-slate-300">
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
              className="w-20 accent-[#0088cc]"
            />
            <span className="font-mono-num w-8 text-right font-semibold">
              {Math.round(heatmapOpacity * 100)}%
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
