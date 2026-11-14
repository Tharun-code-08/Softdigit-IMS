import { useState } from 'react';
import { PageHeader } from '@/components/shared/page-header';
import { type Periodicity, useProfitAndLoss } from '@/hooks/accounting/use-financial-statements';
import { useShops } from '@/hooks/use-shops';
import { AmountRow, selectClass, StatementFilterBar, StatementState, StatementTable } from './StatementTable';

/** Profit and loss: income and expenses by account group, optionally per period and for one shop. */
export function ProfitAndLossPage() {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [periodicity, setPeriodicity] = useState<Periodicity>('YEARLY');
  const [shopId, setShopId] = useState('');
  const { data: shops } = useShops();
  const { data: pnl, isLoading, isError } = useProfitAndLoss({ from, to, periodicity, shopId });

  return (
    <div>
      <PageHeader title="Profit and loss" description="Income less expenses for the period" />
      <StatementFilterBar from={from} to={to} onFrom={setFrom} onTo={setTo} periodicity={periodicity} onPeriodicity={setPeriodicity} range={pnl}>
        <label className="space-y-1 text-sm">
          <span className="text-xs font-medium text-muted-foreground">Shop</span>
          <select aria-label="Shop" className={selectClass} value={shopId} onChange={(e) => setShopId(e.target.value)}>
            <option value="">All shops</option>
            {(shops ?? []).map((shop) => (
              <option key={shop.id} value={shop.id}>
                {shop.shopName}
              </option>
            ))}
          </select>
        </label>
      </StatementFilterBar>

      {isError || isLoading || !pnl ? (
        <StatementState isError={isError} isLoading={isLoading || !pnl} what="profit and loss" />
      ) : (
        <div className="space-y-4">
          <StatementTable title="Income" section={pnl.income} columns={pnl.columns} totalLabel="Total income" testId="pnl-income" />
          <StatementTable
            title="Expenses"
            section={pnl.expense}
            columns={pnl.columns}
            totalLabel="Total expenses"
            testId="pnl-expense"
            footer={<AmountRow label={pnl.netProfit.every((p) => Number(p) >= 0) ? 'Net profit' : 'Net profit (loss)'} amounts={pnl.netProfit} strong testId="pnl-net-profit" />}
          />
        </div>
      )}
    </div>
  );
}

export default ProfitAndLossPage;
