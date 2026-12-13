import { ChoiceSelect } from '@/components/shared/choice-select';
import { useState } from 'react';
import { PageHeader } from '@/components/shared/page-header';
import { NO_DIMENSION_FILTER, useDimensions, useProfitAndLossByDimension } from '@/hooks/accounting/use-dimensions';
import { PERIODICITY_LABELS, type Periodicity, type ReportColumn, useProfitAndLoss } from '@/hooks/accounting/use-financial-statements';
import { useShops } from '@/hooks/use-shops';
import { DimensionFilterFields, DimensionFilterNote } from './DimensionFilterFields';
import { AmountRow, StatementFilterBar, StatementState, StatementTable } from './StatementTable';

/** "dim:<id>" in the Columns menu: one column per value of that dimension. */
const DIM = 'dim:';

/**
 * Profit and loss: income and expenses by account group, optionally per period or per value of an accounting
 * dimension (slice 10.1a), for one shop, and for one dimension value.
 */
export function ProfitAndLossPage() {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [columnsBy, setColumnsBy] = useState<string>('YEARLY');
  const [shopId, setShopId] = useState('');
  const [dimension, setDimension] = useState(NO_DIMENSION_FILTER);
  const { data: shops } = useShops();
  const { data: dimensions } = useDimensions();
  const splitBy = columnsBy.startsWith(DIM) ? columnsBy.slice(DIM.length) : '';
  const periodicity = (splitBy ? 'YEARLY' : columnsBy) as Periodicity;
  const byPeriod = useProfitAndLoss({ from, to, periodicity, shopId, ...dimension }, !splitBy);
  const byDimension = useProfitAndLossByDimension({ from, to, dimensionId: splitBy, shopId });
  const active = splitBy ? byDimension : byPeriod;
  const pnl = active.data;
  // Every column of a split covers the whole range, so its accounts link to the ledger for those dates.
  const columns: ReportColumn[] | undefined = byDimension.data && splitBy ? byDimension.data.columns.map((c) => ({ label: c.label, from: byDimension.data.from, to: byDimension.data.to })) : byPeriod.data?.columns;

  return (
    <div>
      <PageHeader title="Profit and loss" description="Income less expenses for the period" />
      <StatementFilterBar from={from} to={to} onFrom={setFrom} onTo={setTo} range={pnl}>
        <label className="space-y-1 text-sm">
          <span className="text-xs font-medium text-muted-foreground">Columns</span>
          <ChoiceSelect
            aria-label="Columns"
            value={columnsBy}
            onValueChange={(next) => setColumnsBy(next)}
            options={[...(Object.keys(PERIODICITY_LABELS) as Periodicity[]).map((p) => ({ value: p, label: PERIODICITY_LABELS[p] })), ...(dimensions ?? []).map((d) => ({ value: `${DIM}${d.id}`, label: `One column per ${d.name}` }))]}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-xs font-medium text-muted-foreground">Shop</span>
          <ChoiceSelect
            aria-label="Shop"
            emptyLabel="All shops"
            value={shopId}
            onValueChange={(next) => setShopId(next)}
            options={(shops ?? []).map((shop) => ({ value: shop.id, label: shop.shopName }))}
          />
        </label>
        {splitBy ? null : <DimensionFilterFields value={dimension} onChange={setDimension} />}
      </StatementFilterBar>

      {active.isError || active.isLoading || !pnl || !columns ? (
        <StatementState isError={active.isError} error={active.error} onRetry={() => void active.refetch()} isLoading={active.isLoading || !pnl} what="profit and loss" />
      ) : (
        <div className="space-y-4">
          {splitBy ? (
            <p className="text-sm text-muted-foreground" data-testid="pnl-split-note">
              Each column holds the lines with that {byDimension.data?.dimension.name}: from journals, invoices, credit notes and bills. Lines
              without one, such as the cost of goods sold, are under &ldquo;No {byDimension.data?.dimension.name}&rdquo;.
            </p>
          ) : (
            <DimensionFilterNote applied={byPeriod.data?.dimension} />
          )}
          <StatementTable title="Income" section={pnl.income} columns={columns} totalLabel="Total income" testId="pnl-income" />
          <StatementTable
            title="Expenses"
            section={pnl.expense}
            columns={columns}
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
