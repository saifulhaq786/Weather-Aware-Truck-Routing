import { AlertTriangle, ArrowRight, CheckCircle2, Scale, ShieldAlert, Wind } from 'lucide-react';
import { useState } from 'react';
import { GOLDEN_PRESETS, type GoldenPreset } from '../../store/useTripStore';

interface HeroTelemetryPreviewProps {
  onLaunchPreset: (preset: GoldenPreset) => void;
  onPreloadDashboard: () => void;
}

const WEIGHT_SCENARIOS = [
  {
    lbs: 25_000,
    label: '25k lb (Light)',
    i80Status: 'SEVERE',
    i80Rule: 'Base wind 47.2 mph falls below >30k lb escalation cutoff',
    i80NoTravelMiles: '0.0 mi',
    winner: 'I-80 W via Rawlins',
    winnerNote: 'Fastest direct corridor remains passable at 25,000 lb.',
    escalated: false,
  },
  {
    lbs: 38_000,
    label: '38k lb (>30k Rule)',
    i80Status: 'NO TRAVEL',
    i80Rule: 'LOAD_WIND_45_54_OVER_30K · 47.2 mph + 38,000 lb -> Impassable',
    i80NoTravelMiles: '50.0 mi',
    winner: 'I-25 S / I-70 W via Grand Junction',
    winnerNote: 'Tier-0 safety gate disqualifies I-80 W; promotes passable southern alternate.',
    escalated: true,
  },
  {
    lbs: 45_000,
    label: '45k lb (>40k Rule)',
    i80Status: 'NO TRAVEL',
    i80Rule: 'Triggers both >30k No Travel & >40k Severe escalation bands',
    i80NoTravelMiles: '75.0 mi',
    winner: 'I-25 S / I-70 W via Grand Junction',
    winnerNote: '35-44 mph gusts escalate to Severe; Tier-0 avoids windward I-80 closure.',
    escalated: true,
  },
] as const;

export function HeroTelemetryPreview({
  onLaunchPreset,
  onPreloadDashboard,
}: HeroTelemetryPreviewProps) {
  const [selectedIdx, setSelectedIdx] = useState(1);
  const scenario = WEIGHT_SCENARIOS[selectedIdx] ?? WEIGHT_SCENARIOS[1];
  const primaryPreset = GOLDEN_PRESETS[0]!;

  return (
    <div aria-labelledby="hero-sim-heading" className="landing-card min-w-0 rounded-2xl p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
        <div>
          <p className="text-[11px] font-bold tracking-wider text-[var(--brand-accent)] uppercase">
            Interactive Rule Simulator · I-80 Corridor
          </p>
          <h2
            id="hero-sim-heading"
            className="mt-0.5 text-sm font-bold text-[var(--text-primary)] sm:text-base"
          >
            Cheyenne, WY → Salt Lake City, UT
          </h2>
        </div>
        <span className="font-mono-num inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--landing-surface-soft)] px-2.5 py-1 text-[11px] font-semibold">
          <Wind aria-hidden="true" className="h-3.5 w-3.5 text-amber-500" />
          47.2 mph Rawlins Ridge
        </span>
      </div>

      {/* Interactive Stylized Corridor Schematic SVG */}
      <div className="landing-soft-panel relative mt-3 overflow-hidden rounded-xl p-3">
        <svg
          role="img"
          aria-label="Schematic showing direct I-80 West route encountering a 47 mph wind corridor near Rawlins compared with the recommended I-25 South and I-70 West detour"
          viewBox="0 0 460 156"
          className="h-auto w-full"
        >
          {/* Hazard Corridor Glow */}
          <ellipse
            cx="248"
            cy="46"
            rx="62"
            ry="24"
            fill={scenario.escalated ? 'rgb(217 70 239 / 0.24)' : 'rgb(239 68 68 / 0.2)'}
          />
          <ellipse
            cx="248"
            cy="46"
            rx="34"
            ry="14"
            fill={scenario.escalated ? 'rgb(217 70 239 / 0.35)' : 'rgb(239 68 68 / 0.32)'}
          />

          {/* I-80 Direct Path */}
          <path
            d="M 54 68 C 118 42, 190 40, 248 46 C 304 52, 354 58, 404 68"
            fill="none"
            stroke={scenario.escalated ? '#d946ef' : '#ef4444'}
            strokeWidth={scenario.escalated ? '3.5' : '4.5'}
            strokeDasharray={scenario.escalated ? '7 5' : undefined}
            strokeLinecap="round"
          />

          {/* I-25 / I-70 Southern Recommended Alternate */}
          <path
            d="M 54 68 C 96 106, 162 128, 242 124 C 314 120, 366 96, 404 68"
            fill="none"
            stroke="#0284c7"
            strokeWidth={scenario.escalated ? '4.5' : '2.75'}
            strokeDasharray={!scenario.escalated ? '6 4' : undefined}
            strokeLinecap="round"
          />

          {/* Checkpoints */}
          <circle cx="152" cy="49" r="3.5" fill="#10b981" />
          <circle cx="248" cy="46" r="5" fill={scenario.escalated ? '#d946ef' : '#ef4444'} />
          <circle cx="150" cy="116" r="3.5" fill="#10b981" />
          <circle cx="242" cy="124" r="3.5" fill="#10b981" />
          <circle cx="332" cy="108" r="3.5" fill="#10b981" />

          {/* Origin A & Dest B */}
          <circle cx="54" cy="68" r="10" fill="#059669" />
          <text x="54" y="72" textAnchor="middle" fontSize="10" fontWeight="700" fill="#ffffff">
            A
          </text>
          <circle cx="404" cy="68" r="10" fill="#0284c7" />
          <text x="404" y="72" textAnchor="middle" fontSize="10" fontWeight="700" fill="#ffffff">
            B
          </text>

          <text
            x="248"
            y="24"
            textAnchor="middle"
            fontSize="10"
            fontWeight="700"
            fill="currentColor"
          >
            I-80 W (Rawlins Wind Zone)
          </text>
          <text
            x="242"
            y="144"
            textAnchor="middle"
            fontSize="10"
            fontWeight="600"
            fill="currentColor"
          >
            I-25 S / I-70 W Alternate
          </text>
        </svg>
      </div>

      {/* Interactive Load-Weight Toggle */}
      <div className="mt-3">
        <div className="flex items-center justify-between text-xs font-semibold">
          <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]">
            <Scale aria-hidden="true" className="h-3.5 w-3.5 text-[var(--brand-accent)]" />
            Test Load-Weight Escalation:
          </span>
          <span className="font-mono-num text-[var(--text-primary)]">
            {scenario.lbs.toLocaleString()} lb
          </span>
        </div>

        <div
          role="group"
          aria-label="Select simulated trailer weight"
          className="mt-2 grid grid-cols-3 gap-1.5"
        >
          {WEIGHT_SCENARIOS.map((item, idx) => {
            const active = selectedIdx === idx;
            return (
              <button
                key={item.lbs}
                type="button"
                data-testid={`hero-weight-${item.lbs}`}
                aria-pressed={active}
                onClick={() => setSelectedIdx(idx)}
                className={`min-h-10 rounded-lg border px-2 py-1.5 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 ${
                  active
                    ? 'border-[var(--brand-accent)] bg-[var(--landing-surface-badge)] text-[var(--text-primary)]'
                    : 'border-[var(--border-subtle)] bg-[var(--surface-canvas)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Live Verdict Comparison Readout */}
      <div className="mt-3 space-y-2 text-xs">
        <div
          data-testid="hero-i80-status"
          className="flex items-start justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-2.5"
        >
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 font-bold">
              {scenario.escalated ? (
                <ShieldAlert aria-hidden="true" className="h-4 w-4 shrink-0 text-fuchsia-500" />
              ) : (
                <AlertTriangle aria-hidden="true" className="h-4 w-4 shrink-0 text-red-500" />
              )}
              <span>I-80 W via Rawlins</span>
            </div>
            <p className="mt-1 text-[11px] leading-snug text-[var(--text-muted)]">
              {scenario.i80Rule}
            </p>
          </div>
          <span
            style={{
              backgroundColor: scenario.escalated
                ? 'var(--landing-danger-bg)'
                : 'var(--landing-warn-bg)',
              color: scenario.escalated ? 'var(--landing-danger-fg)' : 'var(--landing-warn-fg)',
            }}
            className="font-mono-num shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold"
          >
            {scenario.i80Status}
          </span>
        </div>

        <div className="flex items-start justify-between gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 font-bold">
              <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0 text-emerald-500" />
              <span>Recommended: {scenario.winner}</span>
            </div>
            <p className="mt-1 text-[11px] leading-snug text-[var(--text-muted)]">
              {scenario.winnerNote}
            </p>
          </div>
          <span className="font-mono-num shrink-0 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[11px] font-bold text-emerald-600 dark:text-emerald-300">
            RANK #1
          </span>
        </div>
      </div>

      <button
        type="button"
        onPointerEnter={onPreloadDashboard}
        onFocus={onPreloadDashboard}
        onClick={() => onLaunchPreset(primaryPreset)}
        className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--landing-surface-soft)] px-4 py-2 text-xs font-semibold text-[var(--text-primary)] transition hover:border-[var(--brand-accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500"
      >
        Simulate Cheyenne → Salt Lake City Live in Dashboard
        <ArrowRight aria-hidden="true" className="h-3.5 w-3.5 text-[var(--brand-accent)]" />
      </button>
    </div>
  );
}
