import { EmptyState } from '@/components/shared/empty-state';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PageHeader } from '@/components/shared/page-header';
import { Input } from '@/components/ui/input';
import { NO_DIMENSION_FILTER } from '@/hooks/accounting/use-dimensions';
import { formatAmount, useTrialBalance } from '@/hooks/accounting/use-journal-entries';
import { rowOpenProps } from '@/lib/row-open';
import { DimensionFilterFields, DimensionFilterNote } from './DimensionFilterFields';
import { formatDate } from './format-date';
import { StatementState } from './StatementTable';

const cell = 'px-3 py-1.5 text-right tabular-nums';

/** Trial balance: every account with a balance or movement; debits and credits must agree in each column. */
export function TrialBalancePage() {
  const navigate = useNavigate();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [dimension, setDimension] = useState(NO_DIMENSION_FILTER);
  const { data: tb, isLoading, isError, error, refetch } = useTrialBalance(from, to, dimension);

  return (
    <div>
      <PageHeader title="Trial balance" description="Opening balance, movement in the period, and closing balance of every account" />

      <div className="m-filters mb-4 flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span className="text-xs font-medium text-muted-foreground">From</span>
          <Input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-xs font-medium text-muted-foreground">To</span>
          <Input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
        </label>
        <DimensionFilterFields value={dimension} onChange={setDimension} />
        {tb ? (
          <p className="m-wide pb-2 text-sm text-muted-foreground max-md:pb-0">
            {formatDate(tb.from)} – {formatDate(tb.to)}
            {!from && !to ? ' (fiscal year to date)' : ''}
          </p>
        ) : null}
      </div>

      {isError || isLoading || !tb ? (
        <StatementState isError={isError} error={error} onRetry={() => void refetch()} isLoading={isLoading || !tb} what="trial balance" />
      ) : tb.rows.length === 0 ? (
        <EmptyState compact className="rounded-xl border border-dashed border-border" title="Nothing has been posted in this range." />
      ) : (
        <>
          <DimensionFilterNote applied={tb.dimension} unbalancedNote />
          {!tb.balanced && !tb.dimension ? (
            <p role="alert" className="mb-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
              Debits and credits do not agree. The ledger needs checking.
            </p>
          ) : null}
          <div className="max-h-[75vh] overflow-auto rounded-xl border border-border bg-card">
            <table className="w-full min-w-[48rem] text-sm">
              <thead className="sticky top-0 z-10 border-b border-border bg-card text-xs text-muted-foreground">
                <tr>
                  <th rowSpan={2} className="px-3 py-2 text-left font-medium">
                    Account
                  </th>
                  <th colSpan={2} className="px-3 pt-2 text-center font-medium">
                    Opening
                  </th>
                  <th colSpan={2} className="px-3 pt-2 text-center font-medium">
                    In the period
                  </th>
                  <th colSpan={2} className="px-3 pt-2 text-center font-medium">
                    Closing
                  </th>
                </tr>
                <tr>
                  {['Debit', 'Credit', 'Debit', 'Credit', 'Debit', 'Credit'].map((label, i) => (
                    <th key={i} className="px-3 pb-2 text-right font-medium">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {tb.rows.map((row) => (
                  <tr key={row.accountId} className="border-b border-border/60 last:border-0" {...rowOpenProps(() => navigate(`/accounting/reports/general-ledger?accountId=${row.accountId}&from=${tb.from}&to=${tb.to}`))}>
                    <td className="px-3 py-1.5">
                      <Link to={`/accounting/reports/general-ledger?accountId=${row.accountId}&from=${tb.from}&to=${tb.to}`} className="hover:underline">
                        <span className="mr-2 font-mono text-xs text-muted-foreground">{row.code}</span>
                        {row.name}
                      </Link>
                    </td>
                    <td className={cell}>{formatAmount(row.opening.debit, true)}</td>
                    <td className={cell}>{formatAmount(row.opening.credit, true)}</td>
                    <td className={cell}>{formatAmount(row.period.debit, true)}</td>
                    <td className={cell}>{formatAmount(row.period.credit, true)}</td>
                    <td className={cell}>{formatAmount(row.closing.debit, true)}</td>
                    <td className={cell}>{formatAmount(row.closing.credit, true)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t border-border bg-muted/30 font-semibold" data-testid="trial-balance-totals">
                <tr>
                  <td className="px-3 py-2">Total</td>
                  <td className={cell}>{formatAmount(tb.totals.opening.debit)}</td>
                  <td className={cell}>{formatAmount(tb.totals.opening.credit)}</td>
                  <td className={cell}>{formatAmount(tb.totals.period.debit)}</td>
                  <td className={cell}>{formatAmount(tb.totals.period.credit)}</td>
                  <td className={cell}>{formatAmount(tb.totals.closing.debit)}</td>
                  <td className={cell}>{formatAmount(tb.totals.closing.credit)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

export default TrialBalancePage;
