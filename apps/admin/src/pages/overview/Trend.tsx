import type { UseQueryResult } from '@tanstack/react-query';
import { BarChart } from '@/components/ui/BarChart';
import { InlineError } from '@/components/ui/InlineError';
import { Skeleton } from '@/components/ui/Skeleton';
import { formatDay } from '@/lib/format';
import type { OverviewTrends } from '@/lib/overview-api';

type Point = OverviewTrends['points'][number];

/** One small chart under a card's figures, with the same numbers as a list for screen readers. */
export function Trend({
  label,
  query,
  value,
  format,
  total,
  empty,
}: {
  label: string;
  query: UseQueryResult<OverviewTrends>;
  value: (p: Point) => number;
  format: (n: number) => string;
  /** The headline beside the label; left out where a sum would mislead (a shop signs in on many days). */
  total?: boolean;
  empty: string;
}) {
  if (query.isPending) return <Skeleton className="mt-3 h-16 w-full" />;
  if (query.isError) {
    return (
      <div className="mt-3">
        <InlineError error={query.error} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  const { points, bucketDays } = query.data;
  const sum = points.reduce((n, p) => n + value(p), 0);
  const when = (p: Point) => (bucketDays > 1 ? `Week from ${formatDay(p.start)}` : formatDay(p.start));
  return (
    <figure className="mt-3">
      <figcaption className="flex items-baseline justify-between gap-2 text-xs text-slate-500">
        <span>
          {label}, per {bucketDays > 1 ? 'week' : 'day'}
        </span>
        {total && sum > 0 && <span className="font-medium tabular-nums text-slate-900">{format(sum)}</span>}
      </figcaption>
      {sum === 0 ? (
        <p className="mt-1 text-xs text-slate-500">{empty}</p>
      ) : (
        <>
          <div className="mt-1">
            <BarChart height="h-12" colours={['bg-chart-1']} bars={points.map((p) => ({ key: p.start, title: `${when(p)}: ${format(value(p))}`, values: [value(p)] }))} />
          </div>
          <ul className="sr-only">
            {points.map((p) => (
              <li key={p.start}>
                {when(p)}: {format(value(p))}
              </li>
            ))}
          </ul>
        </>
      )}
    </figure>
  );
}
