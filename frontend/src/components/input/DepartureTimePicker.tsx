import { useId } from 'react';
import { Clock } from 'lucide-react';

interface DepartureTimePickerProps {
  value: string;
  onChange: (val: string) => void;
  originTimezone?: string | null;
  error?: string;
  softWarning?: string;
}

export function DepartureTimePicker({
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

  return (
    <div className="flex flex-col gap-1">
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

      {error && (
        <p id={errorId} className="text-xs font-medium text-red-500">
          {error}
        </p>
      )}
      {!error && softWarning && <p className="text-xs text-amber-500">{softWarning}</p>}
    </div>
  );
}
