export function LoadingSkeletons() {
  return (
    <div className="flex flex-col gap-3" aria-busy="true" aria-label="Loading route analysis">
      <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs font-medium text-sky-700 dark:text-sky-300">
        Computing 3 corridors, hourly checkpoint ETAs &amp; 48h weather grid...
      </div>
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className="animate-pulse rounded-xl border border-slate-200 bg-slate-100 p-4 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="h-3 w-24 rounded bg-slate-300 dark:bg-slate-700" />
          <div className="mt-2 h-4 w-48 rounded bg-slate-300 dark:bg-slate-700" />
          <div className="mt-3 h-10 w-full rounded bg-slate-200 dark:bg-slate-800" />
          <div className="mt-3 h-2.5 w-full rounded-full bg-slate-300 dark:bg-slate-700" />
        </div>
      ))}
    </div>
  );
}
