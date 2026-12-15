import { Sparkles } from 'lucide-react';
import { GOLDEN_PRESETS, type GoldenPreset, useTripStore } from '../../store/useTripStore';

interface GoldenPresetsBarProps {
  compact?: boolean;
}

export function GoldenPresetsBar({ compact = false }: GoldenPresetsBarProps) {
  const applyGoldenPreset = useTripStore((s) => s.applyGoldenPreset);
  const isLoading = useTripStore((s) => s.isLoading);

  const handleSelect = (preset: GoldenPreset) => {
    void applyGoldenPreset(preset);
  };

  return (
    <div
      className={`rounded-xl border border-slate-300/90 bg-white/92 p-3 shadow-lg backdrop-blur-md dark:border-slate-700/80 dark:bg-slate-900/92 ${
        compact ? 'w-full' : 'max-w-md'
      }`}
    >
      <div className="flex items-center gap-1.5 text-xs font-bold tracking-wide uppercase opacity-80">
        <Sparkles aria-hidden="true" className="h-3.5 w-3.5 text-sky-400" />
        Quick US Trucking Corridors
      </div>
      <div className="mt-2 flex flex-col gap-1.5">
        {GOLDEN_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            disabled={isLoading}
            data-testid={`preset-${preset.id}`}
            onClick={() => handleSelect(preset)}
            className="flex min-h-11 flex-col items-start rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-left transition hover:border-sky-500 hover:bg-sky-500/10 disabled:opacity-50 dark:border-slate-800 dark:bg-slate-950/60 dark:hover:border-sky-500"
          >
            <span className="text-xs font-bold">{preset.title}</span>
            <span className="text-[11px] opacity-75">{preset.subtitle}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
