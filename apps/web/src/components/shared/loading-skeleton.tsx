import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/cn';

type LoadingSkeletonProps = {
  rows?: number;
  /** @deprecated use cols */
  columns?: number;
  cols?: number;
};

export function LoadingSkeleton({ rows = 5, columns, cols: colsProp }: LoadingSkeletonProps) {
  const cols = colsProp ?? columns ?? 5;

  return (
    <div className="w-full space-y-2" role="status" aria-busy="true" aria-label="Loading content">
      <span className="sr-only">Loading…</span>
      <div className="flex gap-4 border-b border-border pb-3" aria-hidden="true">
        {Array.from({ length: cols }).map((_, c) => (
          <Skeleton key={c} className={cn('h-4 flex-1', c > 2 && 'max-md:hidden')} />
        ))}
      </div>
      {Array.from({ length: rows }).map((_, r) => (
        <div key={r} className="flex gap-4 py-2" aria-hidden="true">
          {Array.from({ length: cols }).map((_, c) => (
            <Skeleton key={c} className={cn('h-4 flex-1', c > 2 && 'max-md:hidden')} />
          ))}
        </div>
      ))}
    </div>
  );
}
