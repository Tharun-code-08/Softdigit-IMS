import clsx from 'clsx';

/** A grey placeholder block while data loads. Hidden from screen readers; pair it with a text status. */
export function Skeleton({ className }: { className?: string }) {
  return <span aria-hidden="true" className={clsx('block animate-pulse rounded bg-slate-200', className)} />;
}
