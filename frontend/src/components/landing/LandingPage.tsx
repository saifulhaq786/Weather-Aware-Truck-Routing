import {
  Activity,
  ArrowRight,
  ChevronDown,
  Clock,
  Layers,
  MapPin,
  Route,
  Scale,
  Server,
  ShieldCheck,
  Sparkles,
  Wind,
} from 'lucide-react';
import type { MouseEvent } from 'react';
import { GOLDEN_PRESETS, type GoldenPreset } from '../../store/useTripStore';
import { HeroTelemetryPreview } from './HeroTelemetryPreview';
import { SiteNavbar } from './SiteNavbar';
import './landing.css';

interface LandingPageProps {
  onNavigateDashboard: () => void;
  onLaunchPreset: (preset: GoldenPreset) => void;
  onPreloadDashboard: () => void;
}

const CAPABILITY_PILLARS = [
  {
    value: '3 Candidates',
    label: 'Primary, alternate & 2-wave orthogonal detours ranked by Tier-0 safety',
  },
  {
    value: '10 / 25 / 50 mi',
    label: 'Checkpoint spacing sampled strictly at each segment ETA & local timezone',
  },
  {
    value: '49h · 60 fps',
    label: 'Pre-quantized WebGL ImageSource Risk, Wind, Rain & Snow frames (0–48h)',
  },
  {
    value: '1D Voronoi',
    label: 'Checkpoint mileage weights sum identically to total highway distance',
  },
];

const WORKFLOW_STEPS = [
  {
    step: '01',
    title: 'Geocode & Local Dispatch Window',
    description:
      'Resolve global cities, ports, and hubs via Geoapify, TomTom, Open-Meteo, and Photon. Departure timestamps automatically resolve the origin IANA timezone and DST rules.',
    Icon: MapPin,
  },
  {
    step: '02',
    title: 'ETA-Aligned Hazard & Load Scoring',
    description:
      'Every 10, 25, or 50-mile checkpoint interpolates sustained wind at exact UTC ETA, checks hourly rain/snowfall rates, and enforces >30k lb & >40k lb stability thresholds.',
    Icon: Scale,
  },
  {
    step: '03',
    title: '0–48h Heatmap & Departure Shifts',
    description:
      'Inspect corridor-wide weather evolution at 60fps across Risk, Wind, Rain, and Snow layers—or apply automatic +1h to +24h departure advisories when storms close all routes.',
    Icon: Clock,
  },
];

const HAZARD_MATRIX = [
  {
    hazard: 'Sustained Wind (mph)',
    low: '< 25',
    moderate: '25 – 34',
    high: '35 – 44',
    severe: '45 – 54',
    noTravel: '>= 55',
  },
  {
    hazard: 'Liquid Rain (in/hr)',
    low: '< 0.10',
    moderate: '0.10 – 0.25',
    high: '0.25 – 0.50',
    severe: '0.50 – 1.00',
    noTravel: '> 1.00',
  },
  {
    hazard: 'Snowfall (in/hr)',
    low: '< 0.5',
    moderate: '0.5 – 1.0',
    high: '1.0 – 2.0',
    severe: '2.0 – 3.0',
    noTravel: '> 3.0',
  },
];

const ARCHITECTURE_CARDS = [
  {
    title: '60fps Web Mercator Heatmap',
    body: 'Pre-encodes up to 49 hourly frames into quantized Uint8 buffers rendered via a single GPU ImageSource canvas swap in under 0.5 ms per tick—zero network calls during timeline scrubbing.',
    Icon: Layers,
  },
  {
    title: 'Multi-Provider Resilience Mesh',
    body: 'TomTom Commercial Truck Routing v1, HERE v8, and OSRM orthogonal detours pair with adaptive-grid Open-Meteo bulk forecasts, NOAA NWS fallback, and Redis circuit-broken caching.',
    Icon: Server,
  },
  {
    title: 'Pure Domain Engine & Typed Contract',
    body: 'All distance splitting, timezone math, detour geometry, and load rules live in a zero-Django Python domain layer guarded by import-linter and auto-typed into OpenAPI TypeScript.',
    Icon: ShieldCheck,
  },
];

const FAQ_ITEMS = [
  {
    q: 'How does cargo load weight change route safety classifications?',
    a: 'Spotter evaluates weather against monotonic stability thresholds. Winds >= 55 mph always trigger No Travel. Loads over 30,000 lb escalate 45–54 mph winds to No Travel (LOAD_WIND_45_54_OVER_30K), and loads over 40,000 lb escalate 35–44 mph winds to Severe (LOAD_WIND_35_44_OVER_40K).',
  },
  {
    q: 'What if all three candidate routes pass through a No Travel storm window?',
    a: 'If zero passable corridors exist at your requested departure time, the engine searches in-memory shifts from +1h to +24h over the cached weather grid and recommends the earliest departure window that eliminates or minimizes No Travel exposure.',
  },
  {
    q: 'Why does Spotter offer 10, 25, and 50-mile checkpoint spacing?',
    a: 'Mountain passes and front lines (like I-70 or I-80) shift sharply over short distances—10 mi spacing captures localized gusts and pass snowfall, 25 mi balances continental precision and speed, and 50 mi provides fast multi-day coast-to-coast screening.',
  },
  {
    q: 'What happens if a trip exceeds the 48-hour heatmap window or commercial API quotas?',
    a: 'The interactive raster heatmap scrubs hours 0–48 while route checkpoints score up to 7 days of hourly forecasts. If Geoapify, TomTom, or Redis experience transient faults, automatic singleflight failover routes seamlessly through Open-Meteo, OSRM, NOAA NWS, and local memory cache.',
  },
];

export function LandingPage({
  onNavigateDashboard,
  onLaunchPreset,
  onPreloadDashboard,
}: LandingPageProps) {
  const handleDashboardLink = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onNavigateDashboard();
  };

  return (
    <div id="top" className="landing-shell flex flex-col">
      <a href="#landing-main" className="visually-hidden skip-link">
        Skip to main content
      </a>

      <SiteNavbar
        onNavigateDashboard={onNavigateDashboard}
        onPreloadDashboard={onPreloadDashboard}
      />

      <main id="landing-main" tabIndex={-1} className="landing-main-target flex-1 outline-none">
        {/* Hero Section */}
        <section className="mx-auto max-w-[78rem] px-4 pt-10 pb-12 sm:px-6 lg:px-8 lg:pt-14 lg:pb-16">
          <div className="grid items-center gap-10 lg:grid-cols-[minmax(0,1.06fr)_minmax(0,0.94fr)] lg:gap-12">
            <div className="min-w-0">
              <div className="inline-flex items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3 py-1 text-xs font-semibold text-[var(--text-primary)] shadow-xs">
                <span
                  aria-hidden="true"
                  className="inline-block h-2 w-2 rounded-full bg-emerald-500"
                />
                <span>Global Truck Routing · Streets, Satellite &amp; 3D Globe Maps</span>
              </div>

              <h1 className="mt-5 text-3xl font-bold tracking-tight text-[var(--text-primary)] sm:text-5xl sm:leading-[1.1]">
                Route Heavy Loads Around Severe Weather Before Dispatch.
              </h1>

              <p className="mt-4 max-w-2xl text-base leading-relaxed text-[var(--text-muted)] sm:text-lg">
                Spotter evaluates up to <strong>3 truck corridors</strong> across{' '}
                <strong>10, 25, or 50-mile ETA-synced checkpoints</strong>, applies load-weight wind
                stability rules (<code>&gt;30k lb</code> &amp; <code>&gt;40k lb</code>), and streams
                a <strong>60fps 0–48h radar &amp; risk heatmap</strong>.
              </p>

              <div className="mt-7 flex flex-wrap items-center gap-3">
                <a
                  href="/dashboard"
                  data-testid="hero-launch-dashboard-cta"
                  onPointerEnter={onPreloadDashboard}
                  onFocus={onPreloadDashboard}
                  onClick={handleDashboardLink}
                  className="aqua-primary-btn inline-flex min-h-12 items-center gap-2 rounded-xl px-6 py-3 text-sm font-semibold text-white no-underline shadow-md transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500"
                >
                  Launch Routing Dashboard
                  <ArrowRight aria-hidden="true" className="h-4 w-4" />
                </a>

                <a
                  href="#risk-matrix"
                  className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-5 py-3 text-sm font-semibold text-[var(--text-primary)] no-underline transition hover:bg-[var(--surface-elevated)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500"
                >
                  Inspect Risk Matrix
                </a>
              </div>

              <ul
                aria-label="Core dispatch engine capabilities"
                className="mt-8 grid grid-cols-1 gap-3 sm:grid-cols-2"
              >
                {CAPABILITY_PILLARS.map((pillar) => (
                  <li
                    key={pillar.value}
                    className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)]/90 px-3.5 py-3"
                  >
                    <div className="font-mono-num text-sm font-bold text-[var(--brand-accent)]">
                      {pillar.value}
                    </div>
                    <p className="mt-0.5 text-xs leading-snug text-[var(--text-muted)]">
                      {pillar.label}
                    </p>
                  </li>
                ))}
              </ul>
            </div>

            <HeroTelemetryPreview
              onLaunchPreset={onLaunchPreset}
              onPreloadDashboard={onPreloadDashboard}
            />
          </div>
        </section>

        {/* Featured Corridor Presets */}
        <section
          id="corridors"
          className="scroll-mt-20 border-y border-[var(--border-subtle)] bg-[var(--surface-panel)]/70 py-14"
        >
          <div className="mx-auto max-w-[78rem] px-4 sm:px-6 lg:px-8">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="inline-flex items-center gap-1.5 text-xs font-bold tracking-wider text-[var(--brand-accent)] uppercase">
                  <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />
                  Launch-Ready Freight Corridors
                </p>
                <h2 className="mt-1 text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-3xl">
                  Test Live Global Weather Corridors in One Click
                </h2>
              </div>
              <a
                href="/dashboard"
                onPointerEnter={onPreloadDashboard}
                onFocus={onPreloadDashboard}
                onClick={handleDashboardLink}
                className="inline-flex min-h-10 items-center gap-1 text-sm font-semibold text-[var(--brand-accent)] no-underline hover:underline"
              >
                Open custom route planner
                <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </a>
            </div>

            <div className="mt-7 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
              {GOLDEN_PRESETS.map((preset) => (
                <article
                  key={preset.id}
                  className="landing-card scroll-reveal-card flex flex-col justify-between rounded-2xl p-4"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono-num rounded-md bg-[var(--landing-surface-badge)] px-2 py-0.5 font-bold text-[var(--brand-accent)]">
                        {preset.intervalMiles} mi grid
                      </span>
                      <span className="font-mono-num font-semibold text-[var(--text-muted)]">
                        {(preset.loadWeightLbs / 1000).toFixed(0)}k lb
                      </span>
                    </div>
                    <h3 className="mt-3 text-base font-bold text-[var(--text-primary)]">
                      {preset.title}
                    </h3>
                    <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-muted)]">
                      {preset.subtitle}
                    </p>
                  </div>

                  <button
                    type="button"
                    data-testid={`landing-preset-${preset.id}`}
                    onPointerEnter={onPreloadDashboard}
                    onFocus={onPreloadDashboard}
                    onClick={() => onLaunchPreset(preset)}
                    className="mt-4 inline-flex min-h-10 w-full items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--landing-surface-soft)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)] transition hover:border-[var(--brand-accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500"
                  >
                    <span>Analyze on Map</span>
                    <Route aria-hidden="true" className="h-3.5 w-3.5 text-[var(--brand-accent)]" />
                  </button>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Dispatch Workflow + Hazard Thresholds Matrix */}
        <section id="risk-matrix" className="scroll-mt-20 py-14 sm:py-16">
          <div className="mx-auto max-w-[78rem] px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <p className="inline-flex items-center gap-1.5 text-xs font-bold tracking-wider text-[var(--brand-accent)] uppercase">
                <Activity aria-hidden="true" className="h-3.5 w-3.5" />
                Deterministic Safety &amp; Ranking Logic
              </p>
              <h2 className="mt-1 text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-3xl">
                Three-Stage Corridor Evaluation &amp; Hazard Matrix
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">
                Every route segment uses continuous gap-free intervals combined with truck load
                escalation before ranking via Tier-0 safety priority.
              </p>
            </div>

            <ol className="mt-8 grid gap-4 md:grid-cols-3">
              {WORKFLOW_STEPS.map(({ step, title, description, Icon }) => (
                <li key={step} className="landing-card scroll-reveal-card rounded-2xl p-5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono-num text-xs font-bold text-[var(--brand-accent)]">
                      STEP {step}
                    </span>
                    <Icon aria-hidden="true" className="h-5 w-5 text-[var(--brand-accent)]" />
                  </div>
                  <h3 className="mt-3 text-base font-bold text-[var(--text-primary)]">{title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">
                    {description}
                  </p>
                </li>
              ))}
            </ol>

            {/* Threshold Table + Monotonic Load Callouts */}
            <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,0.85fr)]">
              <div className="landing-card min-w-0 overflow-hidden rounded-2xl">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[34rem] border-collapse text-left text-xs sm:text-sm">
                    <caption className="border-b border-[var(--border-subtle)] bg-[var(--landing-surface-soft)] px-4 py-3 text-left text-xs font-bold tracking-wider text-[var(--text-primary)] uppercase">
                      Weather Risk Thresholds (Continuous Intervals at Checkpoint ETA)
                    </caption>
                    <thead>
                      <tr className="border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[11px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
                        <th scope="col" className="px-4 py-3">
                          Hazard
                        </th>
                        <th
                          scope="col"
                          className="px-3 py-3 text-emerald-600 dark:text-emerald-400"
                        >
                          Low (1)
                        </th>
                        <th scope="col" className="px-3 py-3 text-amber-600 dark:text-amber-400">
                          Mod (2)
                        </th>
                        <th scope="col" className="px-3 py-3 text-orange-600 dark:text-orange-400">
                          High (3)
                        </th>
                        <th scope="col" className="px-3 py-3 text-red-600 dark:text-red-400">
                          Severe (4)
                        </th>
                        <th
                          scope="col"
                          className="px-3 py-3 text-fuchsia-700 dark:text-fuchsia-300"
                        >
                          No Travel (5)
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                      {HAZARD_MATRIX.map((row) => (
                        <tr key={row.hazard}>
                          <th
                            scope="row"
                            className="px-4 py-3.5 font-semibold text-[var(--text-primary)]"
                          >
                            {row.hazard}
                          </th>
                          <td className="font-mono-num px-3 py-3.5 text-[var(--text-muted)]">
                            {row.low}
                          </td>
                          <td className="font-mono-num px-3 py-3.5 text-[var(--text-muted)]">
                            {row.moderate}
                          </td>
                          <td className="font-mono-num px-3 py-3.5 text-[var(--text-muted)]">
                            {row.high}
                          </td>
                          <td className="font-mono-num px-3 py-3.5 font-semibold text-red-600 dark:text-red-400">
                            {row.severe}
                          </td>
                          <td className="font-mono-num px-3 py-3.5 font-bold text-fuchsia-700 dark:text-fuchsia-300">
                            {row.noTravel}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="flex min-w-0 flex-col gap-4">
                <div className="landing-card rounded-2xl p-5">
                  <div className="flex items-center gap-2 text-xs font-bold tracking-wider text-amber-600 uppercase dark:text-amber-400">
                    <Wind aria-hidden="true" className="h-4 w-4" />
                    Load-Weight Wind Rules
                  </div>
                  <ul className="mt-3 space-y-2.5 text-xs leading-relaxed text-[var(--text-muted)]">
                    <li>
                      <strong className="text-[var(--text-primary)]">&gt; 30,000 lb load:</strong>{' '}
                      45–54 mph winds escalate from Severe to{' '}
                      <strong className="text-fuchsia-600 dark:text-fuchsia-300">No Travel</strong>.
                    </li>
                    <li>
                      <strong className="text-[var(--text-primary)]">&gt; 40,000 lb load:</strong>{' '}
                      35–44 mph winds escalate from High to{' '}
                      <strong className="text-red-600 dark:text-red-400">Severe</strong>.
                    </li>
                    <li>
                      <strong className="text-[var(--text-primary)]">&ge; 55 mph wind:</strong>{' '}
                      Always{' '}
                      <strong className="text-fuchsia-600 dark:text-fuchsia-300">No Travel</strong>{' '}
                      regardless of trailer load.
                    </li>
                  </ul>
                </div>

                <div className="landing-card rounded-2xl p-5">
                  <div className="text-xs font-bold tracking-wider text-[var(--brand-accent)] uppercase">
                    Tier-0 Recommendation Order
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-[var(--text-muted)]">
                    Ranked strictly by: (1) fewest No Travel miles, (2) fewest Severe miles, (3)
                    fewest High miles, (4) lowest distance-weighted risk score (1.00–5.00), and (5)
                    shortest highway travel duration.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* System Architecture */}
        <section
          id="architecture"
          className="scroll-mt-20 border-y border-[var(--border-subtle)] bg-[var(--surface-panel)]/70 py-14"
        >
          <div className="mx-auto max-w-[78rem] px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <p className="text-xs font-bold tracking-wider text-[var(--brand-accent)] uppercase">
                Production Engineering
              </p>
              <h2 className="mt-1 text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-3xl">
                Built for Speed, Determinism &amp; Provider Failover
              </h2>
            </div>

            <div className="mt-7 grid gap-5 md:grid-cols-3">
              {ARCHITECTURE_CARDS.map(({ title, body, Icon }) => (
                <article key={title} className="landing-card scroll-reveal-card rounded-2xl p-5">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--landing-surface-badge)] text-[var(--brand-accent)]">
                    <Icon aria-hidden="true" className="h-5 w-5" />
                  </div>
                  <h3 className="mt-4 text-base font-bold text-[var(--text-primary)]">{title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">{body}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* FAQ + Closing CTA */}
        <section id="faq" className="scroll-mt-20 py-14 sm:py-16">
          <div className="mx-auto max-w-[58rem] px-4 sm:px-6 lg:px-8">
            <div className="text-center">
              <p className="text-xs font-bold tracking-wider text-[var(--brand-accent)] uppercase">
                Dispatch Questions
              </p>
              <h2 className="mt-1 text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-3xl">
                Frequently Asked Questions
              </h2>
            </div>

            <div className="mt-8 space-y-3">
              {FAQ_ITEMS.map((item) => (
                <details key={item.q} name="spotter-faq" className="faq-item">
                  <summary className="faq-summary">
                    <span>{item.q}</span>
                    <ChevronDown aria-hidden="true" className="faq-chevron h-4 w-4" />
                  </summary>
                  <p className="faq-body">{item.a}</p>
                </details>
              ))}
            </div>

            <div className="landing-card mt-12 rounded-2xl p-6 text-center sm:p-8">
              <h2 className="text-xl font-bold text-[var(--text-primary)] sm:text-2xl">
                Ready to evaluate your next corridor?
              </h2>
              <p className="mx-auto mt-2 max-w-xl text-sm text-[var(--text-muted)]">
                Enter any origin and destination worldwide, pick your trailer weight and checkpoint
                detail, and inspect all 3 ranked routes on the live interactive 3D globe &amp; WebGL
                map.
              </p>
              <div className="mt-6 flex flex-wrap justify-center gap-3">
                <a
                  href="/dashboard"
                  data-testid="footer-launch-dashboard-cta"
                  onPointerEnter={onPreloadDashboard}
                  onFocus={onPreloadDashboard}
                  onClick={handleDashboardLink}
                  className="aqua-primary-btn inline-flex min-h-12 items-center gap-2 rounded-xl px-6 py-3 text-sm font-semibold text-white no-underline shadow-md transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500"
                >
                  Open Live Dispatch Dashboard
                  <ArrowRight aria-hidden="true" className="h-4 w-4" />
                </a>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[var(--border-subtle)] bg-[var(--surface-panel)] py-8 text-xs text-[var(--text-muted)]">
        <div className="mx-auto flex max-w-[78rem] flex-col gap-4 px-4 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
          <div>
            <div className="font-bold text-[var(--text-primary)]">
              Spotter Weather-Aware Truck Routing
            </div>
            <p className="mt-1">
              Weather: Open-Meteo (CC BY 4.0) · Geocoding: Geoapify/Photon · Routing:
              TomTom/HERE/OSRM · Basemap: OpenFreeMap © OpenStreetMap contributors &amp; Esri
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4 font-semibold">
            <a
              href="#corridors"
              className="text-[var(--text-muted)] no-underline hover:text-[var(--text-primary)]"
            >
              Corridors
            </a>
            <a
              href="#risk-matrix"
              className="text-[var(--text-muted)] no-underline hover:text-[var(--text-primary)]"
            >
              Risk Matrix
            </a>
            <a
              href="/dashboard"
              onPointerEnter={onPreloadDashboard}
              onFocus={onPreloadDashboard}
              onClick={handleDashboardLink}
              className="text-[var(--brand-accent)] no-underline hover:underline"
            >
              Dashboard
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
