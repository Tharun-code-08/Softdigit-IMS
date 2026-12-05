import type { ReactNode } from 'react';
import { Skeleton } from './Skeleton';

/** One figure with its label. Loading and failure show on the tile only, so one bad source never blanks a page. */
export function StatTile({ label, value, hint, loading, error }: { label: string; value?: ReactNode; hint?: ReactNode; loading?: boolean; error?: string | null }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
      {loading ? (
        <Skeleton className="mt-2 h-7 w-24" />
      ) : error ? (
        <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>
      ) : (
        <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">{value}</p>
      )}
      {hint && !loading && !error && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}
