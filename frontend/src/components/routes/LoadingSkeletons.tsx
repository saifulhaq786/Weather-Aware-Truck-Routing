export function LoadingSkeletons() {
  return (
    <div className="flex flex-col gap-3" aria-busy="true" aria-label="Loading route analysis">
      <div className="rounded-xl border border-cyan-500/35 bg-cyan-50/90 px-3 py-2 text-xs font-medium text-[#0369a1] dark:border-cyan-500/30 dark:bg-cyan-950/40 dark:text-cyan-300">
        Computing 3 corridors, hourly checkpoint ETAs &amp; 48h weather grid...
      </div>
      {[0, 1, 2].map((i) => (
        <div key={i} className="aqua-kpi-card animate-pulse rounded-xl p-4">
          <div className="h-3 w-24 rounded bg-sky-200/70 dark:bg-slate-700" />
          <div className="mt-2 h-4 w-48 rounded bg-sky-200/70 dark:bg-slate-700" />
          <div className="mt-3 h-10 w-full rounded bg-sky-100/80 dark:bg-slate-800" />
          <div className="mt-3 h-2.5 w-full rounded-full bg-sky-200/70 dark:bg-slate-700" />
        </div>
      ))}
    </div>
  );
}
