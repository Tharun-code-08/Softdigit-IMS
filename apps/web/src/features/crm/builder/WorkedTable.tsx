import { Suspense, lazy } from 'react';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatRegionalDate } from '@/lib/format-money';
import type { Worked } from './types';

// The chart library is large; it comes only when a chart is asked for.
const WorkedChart = lazy(() => import('./WorkedChart'));

const text = (cell: string | number | null) => (cell === null ? '' : typeof cell === 'number' ? cell.toLocaleString('en-IN') : cell);

/** One report as it was worked out. `most` shortens it for a box on the dashboard. */
export function WorkedTable({ worked, most }: { worked: Worked; most?: number }) {
  const rows = most ? worked.rows.slice(0, most) : worked.rows;
  const right = (i: number) => (worked.columns[i]?.kind === 'number' ? 'text-right tabular-nums' : undefined);
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">{worked.days ? `Days: ${formatRegionalDate(worked.days.from)} to ${formatRegionalDate(worked.days.to)}` : `As on ${formatRegionalDate(worked.asOf)}`}</p>
      {worked.chart !== 'none' && worked.total && worked.rows.length > 0 ? <Suspense fallback={<div className="h-56" />}><WorkedChart worked={worked} /></Suspense> : null}
      {worked.rows.length === 0 ? <p className="text-sm text-muted-foreground">Nothing to show for these days.</p> : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader><TableRow>{worked.columns.map((column, i) => <TableHead key={column.key} className={right(i)}>{column.label}</TableHead>)}</TableRow></TableHeader>
            <TableBody>{rows.map((row, at) => <TableRow key={at}>{row.map((cell, i) => <TableCell key={worked.columns[i]!.key} className={right(i)}>{text(cell)}</TableCell>)}</TableRow>)}</TableBody>
            {worked.total ? <TableFooter><TableRow>{worked.total.map((cell, i) => <TableCell key={worked.columns[i]!.key} className={right(i)}>{text(cell)}</TableCell>)}</TableRow></TableFooter> : null}
          </Table>
        </div>
      )}
      {worked.lines > rows.length ? <p className="text-xs text-muted-foreground">Showing {rows.length} of {worked.lines} lines. Download the file for all of them.</p> : null}
    </div>
  );
}
