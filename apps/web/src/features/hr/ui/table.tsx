import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { cn } from '@/lib/cn';
import { rowOpenProps } from '@/lib/row-open';
import { Avatar } from './basics';
import { Checkbox } from './fields';
import { HrIcon } from './icons';

export type SortOrder = 'given' | 'up' | 'down';

export type Column<T> = {
  key: string;
  header: ReactNode;
  /** In px, without the gap between columns. Leave it out for the column that takes the rest. */
  width?: number;
  right?: boolean;
  cell: (row: T) => ReactNode;
  /** The value rows are ordered by when the heading is pressed. */
  sortBy?: (row: T) => string | number;
};

type Sort = { key: string; order: SortOrder };
export type Sorting = { sort: Sort; onSort: (sort: Sort) => void };

type Selection = {
  keys: ReadonlySet<string>;
  onChange: (keys: Set<string>) => void;
  labelOf: (key: string) => string;
  /** Left out: every row has a check box. */
  canSelect?: (key: string) => boolean;
  /** For the check box in the heading. */
  allLabel?: string;
};

type DataTableProps<T> = {
  caption: string;
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  /** Left out: the table sorts its rows itself. A table that shows one page of its rows gets it from usePages. */
  sorting?: Sorting;
  selection?: Selection;
  /** A press anywhere on a row, or Enter on it, does what the row's View button or name link does. */
  onOpen?: (row: T) => void;
  /** Left out: every row has something to open. */
  canOpen?: (row: T) => boolean;
  foot?: ReactNode;
  children?: ReactNode;
};

const CELL = 'px-2 py-2.5 first:pl-4 last:pr-4';

function sortRows<T>(rows: T[], columns: Column<T>[], { key, order }: Sort): T[] {
  const sortBy = columns.find((column) => column.key === key)?.sortBy;
  if (!sortBy || order === 'given') return rows;
  return [...rows].sort((a, b) => {
    const [x, y] = [sortBy(a), sortBy(b)];
    const compared = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
    return order === 'up' ? compared : -compared;
  });
}

function useSorting(): Sorting {
  const [sort, onSort] = useState<Sort>({ key: '', order: 'given' });
  return { sort, onSort };
}

export function DataTable<T>({ caption, columns, rows, rowKey, sorting, selection, onOpen, canOpen, foot, children }: DataTableProps<T>) {
  const own = useSorting();
  const { sort, onSort } = sorting ?? own;
  const shown = sorting ? rows : sortRows(rows, columns, sort);
  const canSelect = selection?.canSelect ?? (() => true);
  const keys = shown.map(rowKey).filter(canSelect);
  const picked = selection ? keys.filter((key) => selection.keys.has(key)).length : 0;
  /** People chosen on other pages stay chosen. */
  const pick = (some: string[], on: boolean) => {
    const next = new Set(selection!.keys);
    for (const key of some) { if (on) next.add(key); else next.delete(key); }
    selection!.onChange(next);
  };

  /* Below this the table scrolls inside its card instead of squeezing the columns. */
  const narrowest = columns.reduce((sum, column) => sum + (column.width ? column.width + 16 : 190), selection ? 48 : 0);

  return (
    <div className="overflow-hidden rounded-hr-card border border-hr-line bg-hr-surface">
      <div className="overflow-x-auto">
        <table data-mobile="scroll" style={{ minWidth: narrowest }} className="w-full table-fixed border-collapse text-left">
          <caption className="sr-only">{caption}</caption>
          <colgroup>
            {selection && <col style={{ width: 16 + 24 }} />}
            {columns.map((column, index) => {
              const edges = (index === 0 && !selection ? 8 : 0) + (index === columns.length - 1 ? 8 : 0);
              return <col key={column.key} style={column.width ? { width: column.width + 16 + edges } : undefined} />;
            })}
          </colgroup>
          <thead>
            <tr className="bg-hr-subtle">
              {selection && (
                <th scope="col" className={CELL}>
                  {keys.length > 0 && (
                    <Checkbox
                      label={selection.allLabel ?? 'Select everyone on this page'}
                      checked={picked === 0 ? false : picked === keys.length ? true : 'some'}
                      onChange={(on) => pick(keys, on)}
                    />
                  )}
                </th>
              )}
              {columns.map((column) => {
                const sorted = column.key === sort.key && sort.order !== 'given';
                return (
                  <th
                    key={column.key}
                    scope="col"
                    aria-sort={sorted ? (sort.order === 'up' ? 'ascending' : 'descending') : undefined}
                    className={cn(CELL, 'h-9 text-[11px] font-semibold uppercase tracking-[0.035em] text-hr-muted', column.right && 'text-right')}
                  >
                    {column.sortBy ? (
                      <button
                        type="button"
                        onClick={() => onSort({ key: column.key, order: sorted && sort.order === 'up' ? 'down' : 'up' })}
                        className="inline-flex items-center gap-1 rounded uppercase text-hr-ink"
                      >
                        {column.header}
                        <HrIcon name="chevron-down" size={12} strokeWidth={2.4} className={sorted && sort.order === 'up' ? 'rotate-180' : undefined} />
                      </button>
                    ) : column.header}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => {
              const key = rowKey(row);
              return (
                <tr
                  key={key}
                  className="border-t border-hr-line transition-colors hover:bg-hr-subtle/60"
                  {...rowOpenProps(onOpen && (canOpen?.(row) ?? true) && (() => onOpen(row)))}
                >
                  {selection && (
                    <td className={CELL}>
                      {canSelect(key) && <Checkbox label={`Select ${selection.labelOf(key)}`} checked={selection.keys.has(key)} onChange={(on) => pick([key], on)} />}
                    </td>
                  )}
                  {columns.map((column) => (
                    <td key={column.key} className={cn(CELL, 'text-xs leading-[1.6] break-words', column.right && 'text-right tabular-nums')}>{column.cell(row)}</td>
                  ))}
                </tr>
              );
            })}
          </tbody>
          {foot}
        </table>
      </div>
      {children && <div className="border-t border-hr-pressed px-4 py-2.5">{children}</div>}
    </div>
  );
}

export function PersonCell({ name, sub, onOpen, to }: { name: string; sub?: string; onOpen?: () => void; to?: string }) {
  return (
    <span className="flex items-center gap-2.5">
      <Avatar name={name} />
      <span className="min-w-0">
        {to ? <Link to={to} className="hr-sub-strong block rounded hover:underline">{name}</Link> : onOpen
          ? <button type="button" onClick={onOpen} className="hr-sub-strong block rounded text-left hover:underline">{name}</button>
          : <span className="hr-sub-strong block">{name}</span>}
        {sub && <span className="hr-foot block text-hr-muted">{sub}</span>}
      </span>
    </span>
  );
}

/** Sorts all rows and cuts them into pages. `list` says which list it is: another one starts on its first page. */
export function usePages<T>(rows: T[], columns: Column<T>[], list = '', initialSize = 8) {
  const sorting = useSorting();
  const [size, setSize] = useState(initialSize);
  const [wanted, setWanted] = useState({ page: 1, of: '' });
  const of = [list, sorting.sort.key, sorting.sort.order].join(' ');
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const page = wanted.of === of ? Math.min(wanted.page, pages) : 1;
  const setPage = (next: number) => setWanted({ page: next, of });
  const start = (page - 1) * size;
  return { rows: sortRows(rows, columns, sorting.sort).slice(start, start + size), sorting, page, pages, size, total: rows.length, start, setPage, setSize: (next: number) => { setSize(next); setPage(1); } };
}

const PAGE_SIZES = [8, 25, 50];

export function Pagination({ pager }: { pager: Omit<ReturnType<typeof usePages>, 'rows' | 'sorting'> }) {
  const { page, pages, size, total, start, setPage, setSize } = pager;
  const numbers = Array.from({ length: pages }, (_, index) => index + 1).filter((n) => n === 1 || n === pages || Math.abs(n - page) <= 1);
  const step = (name: 'chevron-left' | 'chevron', label: string, to: number, off: boolean) => (
    <button
      type="button"
      aria-label={label}
      disabled={off}
      onClick={() => setPage(to)}
      className={cn('inline-flex size-8 items-center justify-center rounded-md border border-hr-line-strong', off ? 'text-hr-off' : 'hover:bg-hr-subtle')}
    >
      <HrIcon name={name} size={20} />
    </button>
  );
  return (
    <nav aria-label="Pages" className="flex flex-wrap items-center gap-2">
      <span className="hr-foot mr-2 text-hr-muted">{total === 0 ? '0' : `${start + 1} to ${Math.min(start + size, total)}`} of {total}</span>
      {step('chevron-left', 'Previous page', page - 1, page === 1)}
      {numbers.map((n, index) => (
        <span key={n} className="inline-flex items-center gap-2">
          {index > 0 && n - numbers[index - 1] > 1 && <span aria-hidden="true">…</span>}
          <button
            type="button"
            aria-current={n === page ? 'page' : undefined}
            onClick={() => setPage(n)}
            className={cn('hr-sub inline-flex size-8 items-center justify-center rounded-md', n === page ? 'bg-hr-accent font-semibold text-primary-foreground' : 'hover:bg-hr-subtle')}
          >
            {n}
          </button>
        </span>
      ))}
      {step('chevron', 'Next page', page + 1, page === pages)}
      <label className="hr-foot ml-2 inline-flex items-center gap-2 text-hr-muted">
        Rows
        <span className="relative inline-flex items-center">
          <select
            value={size}
            onChange={(event) => setSize(Number(event.target.value))}
            className="hr-sub h-8 cursor-pointer appearance-none rounded-md border border-hr-line-strong bg-transparent py-0 pl-3 pr-8 text-hr-ink"
          >
            {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
          <HrIcon name="chevron-down" size={14} className="pointer-events-none absolute right-3 text-hr-ink" />
        </span>
      </label>
    </nav>
  );
}
