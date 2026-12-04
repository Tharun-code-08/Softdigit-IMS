import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Input } from '@/components/ui/input';
import { formatAmount } from '@/hooks/accounting/use-journal-entries';
import { PERIODICITY_LABELS, type Periodicity, type ReportColumn, type StatementSection } from '@/hooks/accounting/use-financial-statements';
import { cn } from '@/lib/cn';
import { formatDate } from './format-date';

export const selectClass =
  'h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring/40';
const cell = 'px-3 py-1.5 text-right tabular-nums';

/** The date range (and, where the report has columns, the period) a statement covers. */
export function StatementFilterBar({
  from,
  to,
  onFrom,
  onTo,
  periodicity,
  onPeriodicity,
  range,
  children,
}: {
  from: string;
  to: string;
  onFrom: (v: string) => void;
  onTo: (v: string) => void;
  periodicity?: Periodicity;
  onPeriodicity?: (v: Periodicity) => void;
  range?: { from: string; to: string };
  children?: ReactNode;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-end gap-3">
      <label className="space-y-1 text-sm">
        <span className="text-xs font-medium text-muted-foreground">From</span>
        <Input type="date" value={from} onChange={(e) => onFrom(e.target.value)} />
      </label>
      <label className="space-y-1 text-sm">
        <span className="text-xs font-medium text-muted-foreground">To</span>
        <Input type="date" value={to} onChange={(e) => onTo(e.target.value)} />
      </label>
      {periodicity && onPeriodicity ? (
        <label className="space-y-1 text-sm">
          <span className="text-xs font-medium text-muted-foreground">Columns</span>
          <select aria-label="Columns" className={selectClass} value={periodicity} onChange={(e) => onPeriodicity(e.target.value as Periodicity)}>
            {(Object.keys(PERIODICITY_LABELS) as Periodicity[]).map((p) => (
              <option key={p} value={p}>
                {PERIODICITY_LABELS[p]}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {children}
      {range ? (
        <p className="pb-2 text-sm text-muted-foreground">
          {formatDate(range.from)} – {formatDate(range.to)}
          {!from && !to ? ' (fiscal year to date)' : ''}
        </p>
      ) : null}
    </div>
  );
}

/**
 * One statement section as a table: account groups in bold with their totals,
 * accounts indented under them and linked to their general ledger for the
 * column's dates, then the section total.
 */
export function StatementTable({
  title,
  section,
  columns,
  totalLabel,
  testId,
  footer,
  linkAccounts = true,
}: {
  title: string;
  section: StatementSection;
  columns: ReportColumn[];
  totalLabel: string;
  testId: string;
  footer?: ReactNode;
  /** Link each account to its general ledger; off where rows are not this company's accounts (group reports). */
  linkAccounts?: boolean;
}) {
  const last = columns[columns.length - 1];
  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-card" data-testid={testId}>
      {/* Fixed layout so the sections of one statement line up column for column; a single amount column needs no minimum width, so it stays in view on a phone. */}
      <table className={cn('w-full table-fixed text-sm', columns.length > 3 ? 'min-w-[48rem]' : columns.length > 1 ? 'min-w-[28rem]' : '')}>
        <thead className="border-b border-border text-xs text-muted-foreground">
          <tr>
            <th className={cn('px-3 py-2 text-left font-medium', columns.length > 3 ? 'w-64' : columns.length > 1 ? 'w-[40%]' : 'w-[60%] sm:w-[40%]')}>{title}</th>
            {columns.map((c, i) => (
              <th key={`${c.from}-${i}`} className="px-3 py-2 text-right font-medium">
                {columns.length === 1 ? 'Amount' : c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {section.rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length + 1} className="px-3 py-3 text-muted-foreground">
                Nothing posted.
              </td>
            </tr>
          ) : (
            section.rows.map((row) => (
              <tr key={row.accountId} className={cn('border-b border-border/60 last:border-0', row.isGroup && 'font-medium')}>
                <td className="py-1.5 pr-3" style={{ paddingLeft: `${0.75 + row.depth * 1.25}rem` }}>
                  {row.isGroup || !linkAccounts ? (
                    row.name
                  ) : (
                    <Link to={`/accounting/reports/general-ledger?accountId=${row.accountId}&from=${columns[0].from}&to=${last.to}`} className="hover:underline">
                      {row.name}
                    </Link>
                  )}
                </td>
                {row.amounts.map((a, i) => (
                  <td key={i} className={cell}>
                    {formatAmount(a)}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
        <tfoot className="border-t border-border bg-muted/30 font-semibold">
          <tr>
            <td className="px-3 py-2">{totalLabel}</td>
            {section.total.map((t, i) => (
              <td key={i} className={cell}>
                {formatAmount(t)}
              </td>
            ))}
          </tr>
          {footer}
        </tfoot>
      </table>
    </div>
  );
}

/** A labelled row of per-column amounts for a statement footer (e.g. Net profit). */
export function AmountRow({ label, amounts, strong = false, testId }: { label: string; amounts: string[]; strong?: boolean; testId?: string }) {
  return (
    <tr className={cn('border-t border-border', strong ? 'font-semibold' : 'font-normal')} data-testid={testId}>
      <td className="px-3 py-2">{label}</td>
      {amounts.map((a, i) => (
        <td key={i} className={cell}>
          {formatAmount(a)}
        </td>
      ))}
    </tr>
  );
}

export function StatementState({ isError, isLoading, what }: { isError: boolean; isLoading: boolean; what: string }) {
  if (isError)
    return (
      <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
        Could not load the {what}. Check the dates; very long ranges need fewer columns.
      </p>
    );
  if (isLoading) return <div className="h-64 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label={`Loading ${what}`} />;
  return null;
}

/** A report answers 409 until the books are set up: an expected state, not a failure. */
export const booksNotSetUp = (error: unknown) => (error as { response?: { status?: number } } | null)?.response?.status === 409;

/** What a report shows before the books are set up: why it is empty and where to go next. */
export function BooksNotSetUp() {
  return (
    <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground" data-testid="books-not-set-up">
      The books are not set up yet, so there is nothing to report.{' '}
      <Link to="/accounting/setup" className="font-medium text-primary underline-offset-4 hover:underline">
        Set up the books
      </Link>{' '}
      to start.
    </p>
  );
}
