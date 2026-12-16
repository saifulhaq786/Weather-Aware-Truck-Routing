import { useEffect, useId, useRef } from 'react';
import { Scale } from 'lucide-react';

interface LoadWeightControlProps {
  value: number;
  onChange: (weightLbs: number) => void;
  error?: string;
}

const PRESETS = [
  { label: 'Empty 15k', value: 15_000 },
  { label: 'Light 25k', value: 25_000 },
  { label: '35k (>30k)', value: 35_000 },
  { label: '45k (>40k)', value: 45_000 },
  { label: 'Max 80k', value: 80_000 },
];

export function LoadWeightControl({ value, onChange, error }: LoadWeightControlProps) {
  const sliderId = useId();
  const numId = useId();
  const errorId = useId();
  const rangeRef = useRef<HTMLInputElement>(null);

  const clampedSlider = Math.max(10_000, Math.min(80_000, value));

  useEffect(() => {
    if (!rangeRef.current) return;
    rangeRef.current.style.setProperty('--attr-min', '10000');
    rangeRef.current.style.setProperty('--attr-max', '80000');
    rangeRef.current.style.setProperty('--control-value', String(clampedSlider));
  }, [clampedSlider]);

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={numId}
          className="flex items-center gap-1.5 text-xs font-semibold tracking-wide uppercase opacity-80"
        >
          <Scale aria-hidden="true" className="h-3.5 w-3.5 text-sky-400" />
          Load Weight (lb)
        </label>
        <div className="flex items-center gap-1.5">
          <input
            id={numId}
            name="load_weight_lbs"
            type="number"
            min={0}
            max={120_000}
            step={500}
            aria-invalid={error ? 'true' : 'false'}
            aria-describedby={error ? errorId : undefined}
            value={Number.isNaN(value) ? '' : value}
            onChange={(e) => {
              const parsed = Number(e.target.value);
              onChange(Number.isFinite(parsed) ? Math.max(0, Math.min(120_000, parsed)) : 0);
            }}
            className="font-mono-num min-h-10 w-28 rounded-xl border border-[#7eaac7] bg-white/95 px-2.5 py-1 text-right text-base font-semibold text-[#0f2537] focus-visible:outline-2 focus-visible:outline-[#0284c7] dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
          />
          <span className="text-xs font-medium opacity-70">lb</span>
        </div>
      </div>

      <label htmlFor={sliderId} className="visually-hidden">
        Load weight slider in pounds
      </label>
      <input
        ref={rangeRef}
        id={sliderId}
        type="range"
        min={10_000}
        max={80_000}
        step={500}
        value={clampedSlider}
        aria-valuetext={`${clampedSlider.toLocaleString()} pounds`}
        onChange={(e) => onChange(Number(e.target.value))}
        className="spotter-range"
      />

      {/* Load rule threshold landmarks directly aligned with 10k-80k slider scale */}
      <div className="flex items-center justify-between text-[11px] opacity-75">
        <span className={value > 30_000 ? 'font-semibold text-amber-500' : ''}>
          &gt;30k lb: 45–54 mph → No Travel
        </span>
        <span className={value > 40_000 ? 'font-semibold text-orange-500' : ''}>
          &gt;40k lb: 35–44 mph → Severe
        </span>
      </div>

      <div className="flex flex-wrap gap-1.5 pt-0.5">
        {PRESETS.map((p) => {
          const active = value === p.value;
          return (
            <button
              key={p.value}
              type="button"
              onClick={() => onChange(p.value)}
              className={`min-h-8 rounded-md border px-2 py-1 text-xs font-medium transition ${
                active
                  ? 'border-[#0284c7] bg-cyan-500/15 text-[#0369a1] dark:border-cyan-400 dark:text-cyan-300'
                  : 'border-slate-300 bg-slate-100/70 text-slate-700 hover:bg-slate-200 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {p.label}
            </button>
          );
        })}
      </div>

      {error && (
        <p id={errorId} className="text-xs font-medium text-red-500">
          {error}
        </p>
      )}
    </div>
  );
}
