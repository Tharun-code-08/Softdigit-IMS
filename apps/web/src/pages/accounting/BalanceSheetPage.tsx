import { useState } from 'react';
import { PageHeader } from '@/components/shared/page-header';
import { type Periodicity, useBalanceSheet } from '@/hooks/accounting/use-financial-statements';
import { formatDate } from './format-date';
import { AmountRow, StatementFilterBar, StatementState, StatementTable } from './StatementTable';

/** Balance sheet: what the company owns and owes at the end of each period. */
export function BalanceSheetPage() {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [periodicity, setPeriodicity] = useState<Periodicity>('YEARLY');
  const { data: bs, isLoading, isError, error, refetch } = useBalanceSheet({ from, to, periodicity });
  const unbalanced = bs?.difference.some((d) => Number(d) !== 0);
  // A single column shows the position on the end date; periods show each period's end.
  const columns = bs ? (bs.columns.length === 1 ? [{ ...bs.columns[0], label: 'Amount' }] : bs.columns.map((c) => ({ ...c, label: `As at ${formatDate(c.to)}` }))) : [];

  return (
    <div>
      <PageHeader title="Balance sheet" description="Assets, liabilities and equity at the end of the period" />
      <StatementFilterBar from={from} to={to} onFrom={setFrom} onTo={setTo} periodicity={periodicity} onPeriodicity={setPeriodicity} range={bs} />

      {isError || isLoading || !bs ? (
        <StatementState isError={isError} error={error} onRetry={() => void refetch()} isLoading={isLoading || !bs} what="balance sheet" />
      ) : (
        <div className="space-y-4">
          {unbalanced ? (
            <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
              Assets do not equal liabilities and equity. The ledger needs checking.
            </p>
          ) : null}
          <StatementTable title="Assets" section={bs.asset} columns={columns} totalLabel="Total assets" testId="bs-asset" />
          <StatementTable title="Liabilities" section={bs.liability} columns={columns} totalLabel="Total liabilities" testId="bs-liability" />
          <StatementTable
            title="Equity"
            section={bs.equity}
            columns={columns}
            totalLabel="Total equity"
            testId="bs-equity"
            footer={
              <>
                <AmountRow label="Profit not yet closed to equity" amounts={bs.provisionalProfit} testId="bs-provisional-profit" />
                <AmountRow label="Total liabilities and equity" amounts={bs.totalLiabilitiesAndEquity} strong testId="bs-total-le" />
              </>
            }
          />
        </div>
      )}
    </div>
  );
}

export default BalanceSheetPage;
