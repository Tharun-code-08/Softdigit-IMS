import clsx from 'clsx';
import type { ReactNode } from 'react';
import { buttonClass } from './button';
import { InlineError } from './InlineError';
import { Skeleton } from './Skeleton';

export type Column<T> = {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  className?: string;
  /** Right-align numbers. */
  numeric?: boolean;
};

type DataTableProps<T> = {
  caption: string;
  /** Show the caption visually; otherwise it is for screen readers only. */
  showCaption?: boolean;
  columns: Column<T>[];
  rows: T[] | undefined;
  rowKey: (row: T) => string;
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  empty: ReactNode;
};

/** A list of records: a captioned table with loading, error and empty states. Scrolls sideways on small screens. */
export function DataTable<T>({ caption, showCaption = false, columns, rows, rowKey, loading, error, onRetry, empty }: DataTableProps<T>) {
  if (error) return <InlineError error={error} onRetry={onRetry} />;
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="w-full text-left text-sm">
        <caption className={showCaption ? 'px-4 text-left' : 'sr-only'}>{caption}</caption>
        <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
          <tr>
            {columns.map((column) => (
              <th key={column.key} scope="col" className={clsx('px-4 py-3 font-medium', column.numeric && 'text-right', column.className)}>
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {loading && !rows && (
            <>
              <tr className="sr-only">
                <td colSpan={columns.length}>Loading…</td>
              </tr>
              {[0, 1, 2].map((i) => (
                <tr key={i} aria-hidden="true">
                  {columns.map((column) => (
                    <td key={column.key} className="px-4 py-3">
                      <Skeleton className="h-4 w-3/4" />
                    </td>
                  ))}
                </tr>
              ))}
            </>
          )}
          {rows?.length === 0 && (
            <tr>
              <td colSpan={columns.length} className="px-4 py-8 text-center text-slate-500">
                {empty}
              </td>
            </tr>
          )}
          {rows?.map((row) => (
            <tr key={rowKey(row)} className="hover:bg-slate-50">
              {columns.map((column) => (
                <td key={column.key} className={clsx('px-4 py-3', column.numeric && 'text-right tabular-nums', column.className)}>
                  {column.cell(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Previous / next buttons for a cursor-paged list (see useCursorPages). */
export function Pager({ hasPrevious, hasNext, onPrevious, onNext, busy }: { hasPrevious: boolean; hasNext: boolean; onPrevious: () => void; onNext: () => void; busy?: boolean }) {
  if (!hasPrevious && !hasNext) return null;
  return (
    <nav aria-label="Pages" className="flex justify-end gap-2">
      <button type="button" disabled={!hasPrevious || busy} onClick={onPrevious} className={buttonClass('secondary')}>
        Previous
      </button>
      <button type="button" disabled={!hasNext || busy} onClick={onNext} className={buttonClass('secondary')}>
        Next
      </button>
    </nav>
  );
}
