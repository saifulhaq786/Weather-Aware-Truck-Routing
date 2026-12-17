import { useEffect, useId, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { type HeatmapEngineState, renderHeatmapFrame } from '../../map/heatmapEngine';
import { useTripStore } from '../../store/useTripStore';
import { formatSliderTimestamp } from '../../utils/formatters';

interface HeatmapScrubberBarProps {
  engineRef: React.RefObject<HeatmapEngineState | null>;
  mapRef: React.RefObject<MapLibreMap | null>;
  embedded?: boolean;
}

const SPEEDS: Array<1 | 2 | 4> = [1, 2, 4];

export function HeatmapScrubberBar({
  engineRef,
  mapRef,
  embedded = false,
}: HeatmapScrubberBarProps) {
  const analysis = useTripStore((s) => s.analysis);
  const heatmapMetric = useTripStore((s) => s.heatmapMetric);
  const isPlaying = useTripStore((s) => s.isPlaying);
  const playbackSpeed = useTripStore((s) => s.playbackSpeed);
  const sliderHour = useTripStore((s) => s.sliderHour);

  const setIsPlaying = useTripStore((s) => s.setIsPlaying);
  const setPlaybackSpeed = useTripStore((s) => s.setPlaybackSpeed);
  const setSliderHour = useTripStore((s) => s.setSliderHour);

  const sliderId = useId();
  const rangeRef = useRef<HTMLInputElement>(null);
  const labelRef = useRef<HTMLSpanElement>(null);
  const hourRef = useRef<number>(sliderHour);

  // Local display tick updated at most ~15 Hz during playback so RouteCardList/RouteMap never re-render
  const [displayHour, setDisplayHour] = useState(sliderHour);

  const baseUtc = analysis?.heatmap.base_utc ?? '';
  const originTz = analysis?.departure_timezone;

  // Sync external jumps (e.g. "Jump Heatmap to Arrival" or trip reset)
  useEffect(() => {
    hourRef.current = sliderHour;
    setDisplayHour(sliderHour);
    if (rangeRef.current) {
      rangeRef.current.value = String(sliderHour);
      rangeRef.current.style.setProperty('--attr-min', '0');
      rangeRef.current.style.setProperty('--attr-max', '48');
      rangeRef.current.style.setProperty('--control-value', String(sliderHour));
    }
    renderHeatmapFrame(engineRef.current, sliderHour, heatmapMetric, mapRef.current);
  }, [sliderHour, heatmapMetric, engineRef, mapRef]);

  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    let lastTs = performance.now();
    let lastDomSync = 0;

    const tick = (now: number) => {
      const dtSec = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;
      let next = hourRef.current + dtSec * playbackSpeed;
      if (next > 48) {
        next = 0;
      }
      hourRef.current = next;

      // Zero React re-renders: paint directly onto WebGL ImageSource + sync thumb DOM
      renderHeatmapFrame(engineRef.current, next, heatmapMetric, mapRef.current);

      if (rangeRef.current) {
        rangeRef.current.value = next.toFixed(2);
        rangeRef.current.style.setProperty('--control-value', String(next));
      }
      if (now - lastDomSync >= 66) {
        lastDomSync = now;
        if (labelRef.current && baseUtc) {
          labelRef.current.textContent = formatSliderTimestamp(baseUtc, next, originTz);
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      setSliderHour(Number(hourRef.current.toFixed(2)));
    };
  }, [
    isPlaying,
    playbackSpeed,
    heatmapMetric,
    baseUtc,
    originTz,
    engineRef,
    mapRef,
    setSliderHour,
  ]);

  if (!analysis) return null;

  const formattedLabel = formatSliderTimestamp(baseUtc, displayHour, originTz);

  const handleManualInput = (nextVal: number) => {
    if (isPlaying) setIsPlaying(false);
    hourRef.current = nextVal;
    setDisplayHour(nextVal);
    if (rangeRef.current) {
      rangeRef.current.style.setProperty('--control-value', String(nextVal));
    }
    renderHeatmapFrame(engineRef.current, nextVal, heatmapMetric, mapRef.current);
  };

  return (
    <div
      data-testid="heatmap-scrubber-bar"
      className={
        embedded
          ? 'flex w-full flex-col gap-1.5 pt-2'
          : 'glass-surface pointer-events-auto flex w-[min(94vw,38rem)] flex-col gap-1.5 rounded-2xl px-3.5 py-2.5 shadow-xl'
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="heatmap-play-btn"
            aria-label={
              isPlaying ? 'Pause 48 hour forecast playback' : 'Play 48 hour forecast playback'
            }
            onClick={() => setIsPlaying(!isPlaying)}
            className="aqua-primary-btn inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg px-2.5 text-white transition focus-visible:outline-2 focus-visible:outline-cyan-400"
          >
            {isPlaying ? (
              <Pause aria-hidden="true" className="h-4 w-4" />
            ) : (
              <Play aria-hidden="true" className="h-4 w-4" />
            )}
          </button>

          <div className="flex rounded-lg border border-slate-300 p-0.5 dark:border-slate-700">
            {SPEEDS.map((spd) => (
              <button
                key={spd}
                type="button"
                data-testid={`speed-${spd}x`}
                aria-pressed={playbackSpeed === spd}
                onClick={() => setPlaybackSpeed(spd)}
                className={`font-mono-num min-h-7 rounded-md px-2 text-xs font-semibold ${
                  playbackSpeed === spd
                    ? 'bg-cyan-500/20 text-[#0369a1] dark:text-cyan-300'
                    : 'opacity-70 hover:opacity-100'
                }`}
              >
                {spd}x
              </button>
            ))}
          </div>
        </div>

        <span
          ref={labelRef}
          className="font-mono-num text-xs font-semibold text-slate-800 dark:text-slate-100"
        >
          {formattedLabel}
        </span>
      </div>

      <div className="flex items-center gap-2.5">
        <span className="font-mono-num text-[11px] font-medium opacity-70">0h</span>
        <label htmlFor={sliderId} className="visually-hidden">
          Forecast hour offset slider from 0 to 48 hours
        </label>
        <input
          ref={rangeRef}
          id={sliderId}
          data-testid="heatmap-hour-slider"
          type="range"
          min={0}
          max={48}
          step={0.25}
          defaultValue={sliderHour}
          aria-valuetext={formattedLabel}
          onInput={(e) => handleManualInput(Number((e.target as HTMLInputElement).value))}
          onChange={(e) => setSliderHour(Number(e.target.value))}
          onKeyDown={(e) => {
            if (e.key === ' ') {
              e.preventDefault();
              setIsPlaying(!isPlaying);
            } else if (e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
              e.preventDefault();
              const delta = e.key === 'ArrowRight' ? 3 : -3;
              const next = Math.max(0, Math.min(48, Math.round(hourRef.current) + delta));
              handleManualInput(next);
              setSliderHour(next);
            }
          }}
          className="spotter-range"
        />
        <span className="font-mono-num text-[11px] font-medium opacity-70">48h</span>
      </div>
    </div>
  );
}
