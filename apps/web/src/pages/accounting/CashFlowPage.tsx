import { useState } from 'react';
import { PageHeader } from '@/components/shared/page-header';
import { useCashFlow } from '@/hooks/accounting/use-financial-statements';
import { Amount } from '@/components/shared/amount';
import { StatementFilterBar, StatementState } from './StatementTable';

const cell = 'px-3 py-1.5 text-right tabular-nums';

/** Cash flow (indirect method): how profit, working capital, investing and financing moved cash and bank balances. */
export function CashFlowPage() {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const { data: cf, isLoading, isError, error, refetch } = useCashFlow(from, to);

  return (
    <div>
      <PageHeader title="Cash flow" description="Where cash and bank balances came from and went" />
      <StatementFilterBar from={from} to={to} onFrom={setFrom} onTo={setTo} range={cf} />

      {isError || isLoading || !cf ? (
        <StatementState isError={isError} error={error} onRetry={() => void refetch()} isLoading={isLoading || !cf} what="cash flow" />
      ) : (
        <div className="space-y-4">
          {!cf.reconciles ? (
            <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
              The activities do not add up to the change in cash. The ledger needs checking.
            </p>
          ) : null}
          <div className="overflow-x-auto rounded-xl border border-border bg-card" data-testid="cash-flow">
            <table className="w-full min-w-[20rem] text-sm">
              {cf.sections.map((section) => (
                <tbody key={section.key} className="border-b border-border">
                  <tr>
                    <th scope="rowgroup" colSpan={2} className="px-3 pt-3 pb-1 text-left text-xs font-medium text-muted-foreground">
                      {section.title}
                    </th>
                  </tr>
                  {section.lines.length === 0 ? (
                    <tr>
                      <td colSpan={2} className="px-6 py-1.5 text-muted-foreground">
                        None
                      </td>
                    </tr>
                  ) : (
                    section.lines.map((line) => (
                      <tr key={line.label}>
                        <td className="px-6 py-1.5">{line.label}</td>
                        <td className={cell}><Amount value={line.amount} signed currency={false} /></td>
                      </tr>
                    ))
                  )}
                  <tr className="font-medium" data-testid={`cash-flow-${section.key}`}>
                    <td className="px-3 py-2">Net cash from {section.title.toLowerCase()}</td>
                    <td className={cell}><Amount value={section.total} signed currency={false} /></td>
                  </tr>
                </tbody>
              ))}
              <tfoot className="bg-muted/30">
                <tr className="font-semibold" data-testid="cash-flow-net">
                  <td className="px-3 py-2">Net change in cash</td>
                  <td className={cell}><Amount value={cf.netChange} signed currency={false} /></td>
                </tr>
                <tr>
                  <td className="px-3 py-1.5">Cash and bank at the start</td>
                  <td className={cell}><Amount value={cf.openingCash} signed currency={false} /></td>
                </tr>
                <tr className="font-semibold">
                  <td className="px-3 py-2">Cash and bank at the end</td>
                  <td className={cell}><Amount value={cf.closingCash} signed currency={false} /></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

export default CashFlowPage;
