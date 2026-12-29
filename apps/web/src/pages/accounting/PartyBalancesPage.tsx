import { EmptyState } from '@/components/shared/empty-state';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { formatAmount } from '@/hooks/accounting/use-journal-entries';
import { type AgingSide, usePartySummary } from '@/hooks/accounting/use-party-reports';
import { rowOpenProps } from '@/lib/row-open';
import { StatementFilterBar, StatementState } from './StatementTable';

const cell = 'px-3 py-1.5 text-right tabular-nums';

/** Customer or supplier balances from the ledger: opening, charged, settled and closing, per party. */
export function PartyBalancesPage() {
  const navigate = useNavigate();
  const [side, setSide] = useState<AgingSide>('RECEIVABLE');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const { data, isLoading, isError, error, refetch } = usePartySummary({ side, from, to });
  const receivable = side === 'RECEIVABLE';

  return (
    <div>
      <PageHeader title={receivable ? 'Customer balances' : 'Supplier balances'} description="From the ledger: opening balance, what was charged and settled in the period, and what is left" />
      <div className="mb-3 flex gap-2 max-md:[&>button]:flex-1" role="group" aria-label="Side">
        {(['RECEIVABLE', 'PAYABLE'] as const).map((s) => (
          <Button key={s} size="sm" variant={side === s ? 'default' : 'outline'} aria-pressed={side === s} onClick={() => setSide(s)}>
            {s === 'RECEIVABLE' ? 'Customers' : 'Suppliers'}
          </Button>
        ))}
      </div>
      <StatementFilterBar from={from} to={to} onFrom={setFrom} onTo={setTo} range={data} />

      {isError || isLoading || !data ? (
        <StatementState isError={isError} error={error} onRetry={() => void refetch()} isLoading={isLoading || !data} what="balances" />
      ) : data.rows.length === 0 ? (
        <EmptyState compact className="rounded-xl border border-dashed border-border" title="No balances in this range." />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full min-w-[40rem] text-sm" data-testid="party-balances">
            <thead className="border-b border-border text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-left font-medium">{receivable ? 'Customer' : 'Supplier'}</th>
                <th className="px-3 py-2 text-right font-medium">Opening</th>
                <th className="px-3 py-2 text-right font-medium">{receivable ? 'Invoiced' : 'Billed'}</th>
                <th className="px-3 py-2 text-right font-medium">{receivable ? 'Received and credited' : 'Paid and debited'}</th>
                <th data-mobile-cell="amount" className="px-3 py-2 text-right font-medium">Closing</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row) => (
                <tr key={row.partyId} className="border-b border-border/60 last:border-0" {...rowOpenProps(() => navigate(`/accounting/reports/party-ledger?partyType=${receivable ? 'CUSTOMER' : 'SUPPLIER'}&partyId=${row.partyId}&from=${data.from}&to=${data.to}`))}>
                  <td className="px-3 py-1.5">
                    <Link to={`/accounting/reports/party-ledger?partyType=${receivable ? 'CUSTOMER' : 'SUPPLIER'}&partyId=${row.partyId}&from=${data.from}&to=${data.to}`} className="hover:underline">
                      {row.partyName}
                    </Link>
                  </td>
                  <td className={cell}>{formatAmount(row.opening)}</td>
                  <td className={cell}>{formatAmount(row.charged, true)}</td>
                  <td className={cell}>{formatAmount(row.settled, true)}</td>
                  <td className={`${cell} font-medium`}>{formatAmount(row.closing)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-border bg-muted/30 font-semibold">
              <tr>
                <td className="px-3 py-2">Total</td>
                <td className={cell}>{formatAmount(data.totals.opening)}</td>
                <td className={cell}>{formatAmount(data.totals.charged)}</td>
                <td className={cell}>{formatAmount(data.totals.settled)}</td>
                <td className={cell}>{formatAmount(data.totals.closing)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}

export default PartyBalancesPage;
