import { Fragment, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { useFiscalYears } from '@/hooks/accounting/use-accounting-status';
import { BUDGET_ACTION_LABEL, type BudgetVariance, dimensionValueLabel, downloadBudgetVarianceCsv, useBudgetVariance, useCostCenters } from '@/hooks/accounting/use-budgets';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { money } from './banking-format';
import { BudgetDimensionValueSelect } from './BudgetDimensionValueSelect';
import { BooksNotSetUp, booksNotSetUp, selectClass } from './StatementTable';

const section = 'space-y-3 rounded-xl border border-border bg-card p-4';
const caption = 'block text-xs font-medium text-muted-foreground';
const th = 'py-2 pr-3 font-medium';
const td = 'py-1.5 pr-3';
const over = (variance: string) => Number(variance) < 0;

/**
 * Budget variance (accounting roadmap 6.5): the active budgets of a fiscal year against what was spent, per cost
 * center (and dimension value, for a budget for one) and account: to the end of a month (variance and share used) and
 * month by month.
 */
export function BudgetVariancePage() {
  const { data: years = [] } = useFiscalYears();
  const { data: centers = [] } = useCostCenters();
  const [fiscalYearId, setFiscalYearId] = useState('');
  const [costCenterId, setCostCenterId] = useState('');
  const [dimensionValueId, setDimensionValueId] = useState('');
  const [through, setThrough] = useState('');
  const query = { fiscalYearId: fiscalYearId || undefined, costCenterId: costCenterId || undefined, dimensionValueId: dimensionValueId || undefined, through: through || undefined };
  const { data, isLoading, isError, error, isPlaceholderData } = useBudgetVariance(query);
  const [downloading, setDownloading] = useState(false);

  const onDownload = async () => {
    if (!data) return;
    setDownloading(true);
    try {
      await downloadBudgetVarianceCsv({ ...query, fiscalYearId: data.fiscalYear.id, through: data.through.month }, `budget-variance-${data.fiscalYear.label}-to-${data.through.month}.csv`);
    } catch (e) {
      toast.error(getApiErrorMessage(e, 'Could not download the report'));
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Budget variance" description="Budget against actual, per cost center and expense account">
        <Button variant="outline" asChild>
          <Link to="/accounting/budgets">Budgets</Link>
        </Button>
      </PageHeader>

      <section className={section} aria-label="Report filters">
        <div className="flex flex-wrap items-end gap-3">
          <label className="space-y-1 text-sm">
            <span className={caption}>Fiscal year</span>
            <select
              aria-label="Fiscal year"
              className={cn(selectClass, 'w-36')}
              disabled={!years.length}
              value={fiscalYearId || data?.fiscalYear.id || ''}
              onChange={(e) => {
                setFiscalYearId(e.target.value);
                setThrough('');
              }}
            >
              {years.map((y) => (
                <option key={y.id} value={y.id}>
                  {y.label}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span className={caption}>Cost center</span>
            <select aria-label="Cost center" className={cn(selectClass, 'w-64')} value={costCenterId} onChange={(e) => setCostCenterId(e.target.value)}>
              <option value="">All budgets</option>
              {centers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} {c.name}
                </option>
              ))}
            </select>
          </label>
          <BudgetDimensionValueSelect label="Dimension value" emptyLabel="All budgets" includeInactive value={dimensionValueId} onChange={setDimensionValueId} />
          <label className="space-y-1 text-sm">
            <span className={caption}>To the end of</span>
            <select aria-label="To the end of" className={cn(selectClass, 'w-36')} disabled={!data || isPlaceholderData} value={through || data?.through.month || ''} onChange={(e) => setThrough(e.target.value)}>
              {(data?.months ?? []).map((m) => (
                <option key={m.start} value={m.start.slice(0, 7)}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <Button variant="outline" onClick={onDownload} disabled={!data || isPlaceholderData || downloading}>
            {downloading ? 'Downloading…' : 'Download CSV'}
          </Button>
        </div>
      </section>

      {isError && booksNotSetUp(error) ? (
        <BooksNotSetUp />
      ) : isError ? (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          {getApiErrorMessage(error, 'Could not load the report. Set up the books first.')}
        </p>
      ) : isLoading || !data ? (
        <div className="h-40 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label="Loading the report" />
      ) : data.budgets.length ? (
        data.budgets.map((budget) => <BudgetVarianceTable key={budget.id} report={data} budget={budget} />)
      ) : (
        <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
          No active budget for {data.fiscalYear.label}
          {costCenterId ? ' on this cost center' : ''}
          {dimensionValueId ? ' for this dimension value' : ''}. Set one up on the <Link to="/accounting/budgets" className="underline">Budgets</Link> page.
        </p>
      )}
    </div>
  );
}

function BudgetVarianceTable({ report, budget }: { report: BudgetVariance; budget: BudgetVariance['budgets'][number] }) {
  const [open, setOpen] = useState<string | null>(null);
  const to = report.through.label;
  return (
    <section className={section} aria-label={`Budget of ${budget.costCenter.name}${budget.dimensionValue ? ` for ${dimensionValueLabel(budget.dimensionValue)}` : ''}`}>
      <div>
        <h2 className="font-semibold">
          {budget.costCenter.code} {budget.costCenter.name}
          {budget.dimensionValue ? <span className="font-normal text-muted-foreground">, only {dimensionValueLabel(budget.dimensionValue)}</span> : null}
        </h2>
        <p className="text-xs text-muted-foreground">
          {report.fiscalYear.label}, spread {budget.monthlyDistribution ? `by ${budget.monthlyDistribution.name}` : 'evenly'}. Over the year: {BUDGET_ACTION_LABEL[budget.annualAction].toLowerCase()}; over the month:{' '}
          {BUDGET_ACTION_LABEL[budget.monthlyAction].toLowerCase()}. Click an account for its months.
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[52rem] text-sm" data-testid={`variance-${budget.id}`}>
          <thead className="border-b border-border text-left text-xs text-muted-foreground">
            <tr>
              <th className={th}>Account</th>
              <th className={cn(th, 'text-right')}>For the year</th>
              <th className={cn(th, 'text-right')}>Budget to {to}</th>
              <th className={cn(th, 'text-right')}>Actual to {to}</th>
              <th className={cn(th, 'text-right')}>Variance</th>
              <th className={cn(th, 'text-right')}>Used</th>
              <th className={cn(th, 'text-right')}>Actual for the year</th>
            </tr>
          </thead>
          <tbody>
            {budget.lines.map((line) => {
              const key = line.account.id;
              return (
                <Fragment key={key}>
                  <tr
                    className={cn('cursor-pointer border-b border-border/60 hover:bg-accent/40', over(line.variance) && 'text-destructive')}
                    onClick={() => setOpen(open === key ? null : key)}
                    aria-expanded={open === key}
                    data-testid={`variance-line-${line.account.code}`}
                  >
                    <td className={cn(td, 'font-medium')}>
                      {line.account.code} {line.account.name}
                      {over(line.variance) ? <span className="ml-2 text-xs font-normal">(over budget)</span> : null}
                    </td>
                    <td className={cn(td, 'text-right tabular-nums')}>{money(line.annual)}</td>
                    <td className={cn(td, 'text-right tabular-nums')}>{money(line.budgetToDate)}</td>
                    <td className={cn(td, 'text-right tabular-nums')}>{money(line.actualToDate)}</td>
                    <td className={cn(td, 'text-right tabular-nums')}>{money(line.variance)}</td>
                    <td className={cn(td, 'text-right tabular-nums')}>{line.usedPercent === null ? '—' : `${line.usedPercent}%`}</td>
                    <td className={cn(td, 'text-right tabular-nums')}>{money(line.actualYear)}</td>
                  </tr>
                  {open === key ? (
                    <tr className="border-b border-border/60 bg-muted/30">
                      <td colSpan={7} className="p-2">
                        <table className="w-full text-xs" data-testid={`variance-months-${line.account.code}`}>
                          <thead className="text-left text-muted-foreground">
                            <tr>
                              <th className={th} />
                              {report.months.map((m) => (
                                <th key={m.start} className={cn(th, 'text-right')}>
                                  {m.label}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            <tr>
                              <td className={td}>Budget</td>
                              {line.monthly.map((m, i) => (
                                <td key={i} className={cn(td, 'text-right tabular-nums')}>
                                  {money(m.budget)}
                                </td>
                              ))}
                            </tr>
                            <tr>
                              <td className={td}>Actual</td>
                              {line.monthly.map((m, i) => (
                                <td key={i} className={cn(td, 'text-right tabular-nums', Number(m.actual) > Number(m.budget) && 'text-destructive')}>
                                  {money(m.actual)}
                                </td>
                              ))}
                            </tr>
                          </tbody>
                        </table>
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
          <tfoot className="border-t border-border text-sm font-medium">
            <tr className={cn(over(budget.totals.variance) && 'text-destructive')}>
              <td className={td}>Total</td>
              <td className={cn(td, 'text-right tabular-nums')}>{money(budget.totals.annual)}</td>
              <td className={cn(td, 'text-right tabular-nums')}>{money(budget.totals.budgetToDate)}</td>
              <td className={cn(td, 'text-right tabular-nums')}>{money(budget.totals.actualToDate)}</td>
              <td className={cn(td, 'text-right tabular-nums')}>{money(budget.totals.variance)}</td>
              <td className={td} />
              <td className={cn(td, 'text-right tabular-nums')}>{money(budget.totals.actualYear)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}

export default BudgetVariancePage;
