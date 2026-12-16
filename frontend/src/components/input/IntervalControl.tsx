import { useId } from 'react';
import type { SamplingInterval } from '../../api/types';

interface IntervalControlProps {
  value: SamplingInterval;
  onChange: (interval: SamplingInterval) => void;
}

const OPTIONS: Array<{ value: SamplingInterval; title: string; sub: string }> = [
  { value: 10, title: '10 mi', sub: 'High Detail' },
  { value: 25, title: '25 mi', sub: 'Balanced' },
  { value: 50, title: '50 mi', sub: 'Overview' },
];

export function IntervalControl({ value, onChange }: IntervalControlProps) {
  const groupName = useId();

  return (
    <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
      <legend className="mb-1 text-xs font-semibold tracking-wide uppercase opacity-80">
        Weather Checkpoint Interval
      </legend>
      <div className="grid grid-cols-3 gap-2">
        {OPTIONS.map((opt) => {
          const checked = value === opt.value;
          const radioId = `${groupName}-${opt.value}`;
          return (
            <div key={opt.value} className="relative">
              <input
                id={radioId}
                type="radio"
                name={groupName}
                value={opt.value}
                checked={checked}
                onChange={() => onChange(opt.value)}
                className="visually-hidden peer"
              />
              <label
                htmlFor={radioId}
                className={`flex min-h-12 cursor-pointer flex-col items-center justify-center rounded-lg border px-2 py-1.5 text-center transition peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-sky-500 ${
                  checked
                    ? 'border-[#0284c7] bg-cyan-500/15 text-[#0369a1] dark:border-cyan-400 dark:text-cyan-200'
                    : 'border-slate-300 bg-slate-100/60 text-slate-700 hover:bg-slate-200/70 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <span className="font-mono-num text-sm font-bold">{opt.title}</span>
                <span className="text-[11px] opacity-75">{opt.sub}</span>
              </label>
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}
