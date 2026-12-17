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
    <div className={`glass-surface rounded-2xl p-3.5 shadow-lg ${compact ? 'w-full' : 'max-w-md'}`}>
      <div className="flex items-center gap-1.5 text-xs font-bold tracking-wide text-[#0369a1] uppercase dark:text-cyan-300">
        <Sparkles aria-hidden="true" className="h-3.5 w-3.5 text-[#0096c7] dark:text-cyan-400" />
        {compact ? 'Sample Storm Corridors' : 'Quick Global & US Corridors'}
      </div>
      <div className="mt-2.5 flex flex-col gap-1.5">
        {GOLDEN_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            disabled={isLoading}
            data-testid={`preset-${preset.id}`}
            onClick={() => handleSelect(preset)}
            className="flex min-h-11 flex-col items-start rounded-xl border border-sky-100 bg-white/85 px-3 py-2 text-left transition hover:border-cyan-500/70 hover:bg-sky-50/90 disabled:opacity-50 dark:border-slate-800 dark:bg-slate-950/60 dark:hover:border-cyan-500"
          >
            <span className="text-xs font-bold text-[#0f2537] dark:text-slate-100">
              {preset.title}
            </span>
            <span className="text-[11px] text-[#47647a] dark:text-slate-400">
              {preset.subtitle}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
