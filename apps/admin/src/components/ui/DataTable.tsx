import clsx from 'clsx';
import type { ReactNode } from 'react';
import { buttonClass } from './button';
import { InlineError } from './InlineError';
import { Skeleton } from './Skeleton';
import { rowOpenProps } from '@/lib/row-open';
import { useIsPhone } from '@/lib/use-is-phone';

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
  /** On a phone, show each record as this card instead of a table row. */
  card?: (row: T) => ReactNode;
  /** Opens the record from anywhere on its row, the same way its name link or Details button does. */
  onOpen?: (row: T) => void;
};

/** A list of records: a captioned table with loading, error and empty states. Scrolls sideways on small screens
 * unless the list gives a card for phones. */
export function DataTable<T>({ caption, showCaption = false, columns, rows, rowKey, loading, error, onRetry, empty, card, onOpen }: DataTableProps<T>) {
  const phone = useIsPhone();
  if (error) return <InlineError error={error} onRetry={onRetry} />;
  if (card && phone) {
    if (loading && !rows) {
      return (
        <div aria-label="Loading…" className="space-y-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-24 w-full" />
          ))}
        </div>
      );
    }
    if (rows?.length === 0) return <p className="card px-4 py-8 text-center text-sm text-slate-500">{empty}</p>;
    return (
      <ul aria-label={caption} className="space-y-2">
        {rows?.map((row) => (
          <li key={rowKey(row)} className="card p-3 text-sm" {...rowOpenProps(onOpen && (() => onOpen(row)))}>
            {card(row)}
          </li>
        ))}
      </ul>
    );
  }
  return (
    <div className="table-card">
      <table className="data-table">
        <caption className={showCaption ? 'px-4 text-left' : 'sr-only'}>{caption}</caption>
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.key} scope="col" className={clsx('px-4 py-3 font-medium', column.numeric && 'text-right', column.className)}>
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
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
            <tr key={rowKey(row)} className="hover:bg-slate-50" {...rowOpenProps(onOpen && (() => onOpen(row)))}>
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
