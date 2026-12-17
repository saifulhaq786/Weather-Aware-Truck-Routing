import { useId } from 'react';
import { Clock, Radio } from 'lucide-react';
import type { DepartureMode } from '../../api/types';
import {
  getNextRoundedHourLocalValue,
  getOffsetLocalValue,
  getTomorrowMorningLocalValue,
} from '../../utils/formatters';

interface DepartureTimePickerProps {
  mode?: DepartureMode;
  onModeChange?: (mode: DepartureMode) => void;
  value: string;
  onChange: (val: string) => void;
  originTimezone?: string | null;
  error?: string;
  softWarning?: string;
}

export function DepartureTimePicker({
  mode = 'scheduled',
  onModeChange,
  value,
  onChange,
  originTimezone,
  error,
  softWarning,
}: DepartureTimePickerProps) {
  const inputId = useId();
  const hintId = useId();
  const errorId = useId();

  const tzLabel = originTimezone ? originTimezone.replace('_', ' ') : 'Origin local time';
  const isLive = mode === 'live';

  const switchToMode = (next: DepartureMode) => {
    onModeChange?.(next);
    if (next === 'live') {
      onChange(getNextRoundedHourLocalValue());
    }
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={inputId}
          className="flex items-center gap-1.5 text-xs font-semibold tracking-wide uppercase opacity-80"
        >
          <Clock aria-hidden="true" className="h-3.5 w-3.5 text-sky-400" />
          Departure
        </label>
        <span
          id={hintId}
          className="rounded bg-slate-200/80 px-1.5 py-0.5 text-[11px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300"
        >
          {tzLabel}
        </span>
      </div>

      {onModeChange && (
        <div
          role="group"
          aria-label="Departure timing mode"
          className="grid grid-cols-2 gap-1.5 rounded-xl border border-slate-200 bg-slate-100/80 p-1 dark:border-slate-700 dark:bg-slate-900/80"
        >
          <button
            type="button"
            aria-pressed={isLive}
            data-testid="departure-mode-live"
            onClick={() => switchToMode('live')}
            className={`inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-sky-500 ${
              isLive
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-slate-700 hover:bg-white/70 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <Radio aria-hidden="true" className={`h-3.5 w-3.5 ${isLive ? 'animate-pulse' : ''}`} />
            Depart Now (Live)
          </button>
          <button
            type="button"
            aria-pressed={!isLive}
            data-testid="departure-mode-scheduled"
            onClick={() => switchToMode('scheduled')}
            className={`inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-sky-500 ${
              !isLive
                ? 'bg-sky-600 text-white shadow-xs'
                : 'text-slate-700 hover:bg-white/70 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <Clock aria-hidden="true" className="h-3.5 w-3.5" />
            Schedule
          </button>
        </div>
      )}

      {isLive && onModeChange ? (
        <div
          id={hintId}
          className="flex min-h-11 items-center justify-between gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-950 dark:text-emerald-200"
        >
          <span className="flex items-center gap-2 font-medium">
            <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />
            Real-time conditions + 48h forecast from now
          </span>
          <button
            type="button"
            onClick={() => switchToMode('scheduled')}
            className="shrink-0 font-semibold text-sky-700 underline hover:text-sky-600 dark:text-sky-300"
          >
            Pick time
          </button>
        </div>
      ) : (
        <>
          <input
            id={inputId}
            name="departure_local"
            type="datetime-local"
            required
            value={value}
            aria-invalid={error ? 'true' : 'false'}
            aria-describedby={error ? `${hintId} ${errorId}` : hintId}
            onChange={(e) => onChange(e.target.value)}
            className="font-mono-num min-h-12 w-full rounded-xl border border-[#7eaac7] bg-white/95 px-3 text-base text-[#0f2537] focus-visible:outline-2 focus-visible:outline-[#0284c7] dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
          />
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { label: '+2h', getValue: () => getOffsetLocalValue(2) },
              { label: '+6h', getValue: () => getOffsetLocalValue(6) },
              { label: 'Tom 6 AM', getValue: () => getTomorrowMorningLocalValue() },
            ].map((chip) => (
              <button
                key={chip.label}
                type="button"
                onClick={() => onChange(chip.getValue())}
                className="rounded-md border border-slate-300 bg-white/80 px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-sky-50 focus-visible:outline-2 focus-visible:outline-sky-500 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300 dark:hover:bg-slate-700"
              >
                {chip.label}
              </button>
            ))}
          </div>
        </>
      )}

      {error && (
        <p id={errorId} className="text-xs font-medium text-red-500">
          {error}
        </p>
      )}
      {!error && softWarning && <p className="text-xs text-amber-500">{softWarning}</p>}
    </div>
  );
}
