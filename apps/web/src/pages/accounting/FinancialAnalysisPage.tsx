import { EmptyState } from '@/components/shared/empty-state';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Fragment, useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  type BranchStatementKind,
  type Dimension,
  downloadAnalysisCsv,
  type GrossProfitGroup,
  type Range,
  RATIO_GROUP_LABEL,
  type RatioGroup,
  ratioText,
  useBranchStatement,
  useFinancialRatios,
  useGrossProfit,
  useProfitability,
} from '@/hooks/accounting/use-financial-analysis';
import { formatAmount } from '@/hooks/accounting/use-journal-entries';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { localDateString } from '@/lib/local-date';
import { day } from './banking-format';
import { formatDate } from './format-date';

const section = 'space-y-3 rounded-xl border border-border bg-card p-4';
const caption = 'block text-xs font-medium text-muted-foreground';
const th = 'py-2 pr-3 font-medium';
const td = 'py-1.5 pr-3';
const signed = (value: string) => cn('text-right tabular-nums', Number(value) < 0 && 'text-destructive');

type Tab = 'ratios' | 'profitability' | 'gross' | 'branches';
const TABS: { key: Tab; label: string }[] = [
  { key: 'ratios', label: 'Financial ratios' },
  { key: 'profitability', label: 'Profitability' },
  { key: 'gross', label: 'Gross profit' },
  { key: 'branches', label: 'Statements by shop' },
];

/**
 * Financial analysis (accounting roadmap 8.1a): ratios per fiscal year, profitability by shop or cost center, and the
 * profit and loss or balance sheet with a column for each shop, all read from the ledger.
 */
export function FinancialAnalysisPage() {
  const [tab, setTab] = useState<Tab>('ratios');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const range: Range = { from: from || undefined, to: to || undefined };
  return (
    <div className="space-y-6">
      <PageHeader title="Financial analysis" description="Ratios, profitability by shop or cost center, gross profit on sales, and statements side by side by shop" />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Report">
          {TABS.map((t) => (
            <Button key={t.key} size="sm" role="tab" aria-selected={tab === t.key} variant={tab === t.key ? 'default' : 'outline'} onClick={() => setTab(t.key)}>
              {t.label}
            </Button>
          ))}
        </div>
        <div className="m-filters flex flex-wrap items-end gap-2">
          <label className="space-y-1 text-sm">
            <span className={caption}>From (blank: this fiscal year)</span>
            <Input aria-label="From" type="date" className="w-40" value={from} max={to || localDateString()} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="space-y-1 text-sm">
            <span className={caption}>To (blank: today)</span>
            <Input aria-label="To" type="date" className="w-40" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
          </label>
        </div>
      </div>
      {tab === 'ratios' ? <RatiosTab range={range} /> : tab === 'profitability' ? <ProfitabilityTab range={range} /> : tab === 'gross' ? <GrossProfitTab range={range} /> : <BranchesTab range={range} />}
    </div>
  );
}

function CsvButton({ run }: { run: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const onClick = async () => {
    setBusy(true);
    try {
      await run();
    } catch (e) {
      toast.error(getApiErrorMessage(e, 'Could not download the report'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button size="sm" variant="outline" onClick={onClick} disabled={busy}>
      {busy ? 'Downloading…' : 'Download CSV'}
    </Button>
  );
}

function Problem({ error }: { error: unknown }) {
  return (
    <p role="alert" className="text-sm text-destructive">
      {getApiErrorMessage(error, 'Could not load the report')}
    </p>
  );
}

function RatiosTab({ range }: { range: Range }) {
  const { data, isLoading, isError, error } = useFinancialRatios(range);
  if (isError) return <Problem error={error} />;
  if (isLoading || !data) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const groups = [...new Set(data.ratios.map((r) => r.group))] as RatioGroup[];
  return (
    <section className={section} aria-labelledby="ratios-heading">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="ratios-heading" className="font-semibold">
            Financial ratios
          </h2>
          <p className="text-xs text-muted-foreground">One column per fiscal year (at most five). Averages use the balances at the start and end of each year.</p>
        </div>
        <CsvButton run={() => downloadAnalysisCsv('financial-ratios', range, `financial-ratios-${data.from}-to-${data.to}.csv`)} />
      </div>
      {data.missing.length ? (
        <p className="text-sm text-amber-700 dark:text-amber-300" data-testid="ratios-missing">
          Some ratios cannot be worked out: the chart has no {data.missing.join(', ')}.
        </p>
      ) : null}
      <div className="overflow-x-auto">
        <table data-mobile="scroll" className="w-full min-w-[40rem] text-sm" data-testid="ratios-table">
          <thead className="border-b border-border text-left text-xs text-muted-foreground">
            <tr>
              <th className={th}>Ratio</th>
              {data.columns.map((c) => (
                <th key={c.from} className={cn(th, 'text-right')}>
                  {c.label.replace(/\((\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})\)/, (_, a: string, b: string) => `(${formatDate(a)} – ${formatDate(b)})`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groups.map((group) => (
              <Fragment key={group}>
                <tr>
                  <td className="pt-3 pb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground" colSpan={data.columns.length + 1}>
                    {RATIO_GROUP_LABEL[group]}
                  </td>
                </tr>
                {data.ratios
                  .filter((r) => r.group === group)
                  .map((r) => (
                    <tr key={r.key} className="border-b border-border/60 align-top last:border-0">
                      <td className={td}>
                        {r.label}
                        <p className="text-xs text-muted-foreground">{r.formula}</p>
                      </td>
                      {r.values.map((v, i) => (
                        <td key={i} className={cn(td, 'text-right tabular-nums')} title={v.reason}>
                          {ratioText(v, r.unit)}
                          {v.reason ? <p className="text-xs text-muted-foreground">{v.reason}</p> : null}
                        </td>
                      ))}
                    </tr>
                  ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function ProfitabilityTab({ range }: { range: Range }) {
  const [dimension, setDimension] = useState<Dimension>('SHOP');
  const { data, isLoading, isError, error } = useProfitability(range, dimension);
  return (
    <section className={section} aria-labelledby="profitability-heading">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="profitability-heading" className="font-semibold">
            Profitability
          </h2>
          <p className="text-xs text-muted-foreground">Gross profit is income less direct expenses (cost of goods sold and the like); net profit takes off indirect expenses as well.</p>
        </div>
        <div className="m-filters flex flex-wrap items-end gap-2">
          <label className="space-y-1 text-sm">
            <span className={caption}>By</span>
            <ChoiceSelect
              aria-label="Profitability by"
              className="w-40"
              value={dimension}
              onValueChange={(next) => setDimension(next as Dimension)}
              options={[{ value: 'SHOP', label: 'Shop' }, { value: 'COST_CENTER', label: 'Cost center' }]}
            />
          </label>
          {data ? <CsvButton run={() => downloadAnalysisCsv('profitability', { ...range, dimension }, `profitability-${data.from}-to-${data.to}.csv`)} /> : null}
        </div>
      </div>
      {isError ? (
        <Problem error={error} />
      ) : isLoading || !data ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <div className="overflow-x-auto">
          <table data-mobile="scroll" className="w-full min-w-[48rem] text-sm" data-testid="profitability-table">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className={th}>{dimension === 'SHOP' ? 'Shop' : 'Cost center'}</th>
                <th className={cn(th, 'text-right')}>Income</th>
                <th className={cn(th, 'text-right')}>Direct expenses</th>
                <th className={cn(th, 'text-right')}>Gross profit</th>
                <th className={cn(th, 'text-right')}>Indirect expenses</th>
                <th className={cn(th, 'text-right')}>Net profit</th>
                <th className={cn(th, 'text-right')}>Net margin</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.id ?? 'none'} className={cn('border-b border-border/60 last:border-0', r.isGroup && 'font-medium')}>
                  <td className={td} style={{ paddingLeft: `${r.depth * 1.25}rem` }}>
                    {r.code && dimension === 'COST_CENTER' ? <span className="text-muted-foreground">{r.code} </span> : null}
                    {r.name}
                  </td>
                  <td className={cn(td, 'text-right tabular-nums')}>{formatAmount(r.income)}</td>
                  <td className={cn(td, 'text-right tabular-nums')}>{formatAmount(r.directExpense)}</td>
                  <td className={cn(td, signed(r.grossProfit))}>{formatAmount(r.grossProfit)}</td>
                  <td className={cn(td, 'text-right tabular-nums')}>{formatAmount(r.indirectExpense)}</td>
                  <td className={cn(td, signed(r.netProfit))}>{formatAmount(r.netProfit)}</td>
                  <td className={cn(td, 'text-right tabular-nums')}>{r.netMargin === null ? '—' : `${r.netMargin}%`}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-border font-semibold">
              <tr>
                <td className={td}>Total</td>
                <td className={cn(td, 'text-right tabular-nums')}>{formatAmount(data.total.income)}</td>
                <td className={cn(td, 'text-right tabular-nums')}>{formatAmount(data.total.directExpense)}</td>
                <td className={cn(td, signed(data.total.grossProfit))}>{formatAmount(data.total.grossProfit)}</td>
                <td className={cn(td, 'text-right tabular-nums')}>{formatAmount(data.total.indirectExpense)}</td>
                <td className={cn(td, signed(data.total.netProfit))}>{formatAmount(data.total.netProfit)}</td>
                <td className={cn(td, 'text-right tabular-nums')}>{data.total.netMargin === null ? '—' : `${data.total.netMargin}%`}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  );
}

const GROUPS: { value: GrossProfitGroup; label: string }[] = [
  { value: 'INVOICE', label: 'Invoice' },
  { value: 'PRODUCT', label: 'Product' },
  { value: 'CUSTOMER', label: 'Customer' },
  { value: 'SHOP', label: 'Shop' },
];

function GrossProfitTab({ range }: { range: Range }) {
  const [groupBy, setGroupBy] = useState<GrossProfitGroup>('INVOICE');
  const { data, isLoading, isError, error } = useGrossProfit(range, groupBy);
  const group = GROUPS.find((g) => g.value === groupBy)!;
  const detail = groupBy === 'INVOICE' ? 'Date' : groupBy === 'PRODUCT' ? 'Quantity' : null;
  return (
    <section className={section} aria-labelledby="gross-heading">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="gross-heading" className="font-semibold">
            Gross profit
          </h2>
          <p className="text-xs text-muted-foreground">
            Revenue before GST against what the goods cost. A line shipped from a sales order, or sold at the POS, costs what left stock for it; a product line with nothing shipped is costed at its current average cost, an estimate; a line
            without a product costs nothing.
          </p>
        </div>
        <div className="m-filters flex flex-wrap items-end gap-2">
          <label className="space-y-1 text-sm">
            <span className={caption}>By</span>
            <ChoiceSelect
              aria-label="Gross profit by"
              className="w-36"
              value={groupBy}
              onValueChange={(next) => setGroupBy(next as GrossProfitGroup)}
              options={GROUPS.map((g) => ({ value: g.value, label: g.label }))}
            />
          </label>
          {data ? <CsvButton run={() => downloadAnalysisCsv('gross-profit', { ...range, groupBy }, `gross-profit-by-${groupBy.toLowerCase()}-${data.from}-to-${data.to}.csv`)} /> : null}
        </div>
      </div>
      {isError ? (
        <Problem error={error} />
      ) : isLoading || !data ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : !data.rows.length ? (
        <EmptyState compact title="No invoices in this range." />
      ) : (
        <>
          <p className="text-xs text-muted-foreground" data-testid="gross-basis">
            Revenue costed at what shipped {formatAmount(data.revenueByBasis.SHIPPED)} · at the average cost (an estimate) {formatAmount(data.revenueByBasis.AVERAGE)} · with no goods {formatAmount(data.revenueByBasis.NONE)}
            {data.creditNotes.count ? ` · ${data.creditNotes.count} credit ${data.creditNotes.count === 1 ? 'note' : 'notes'} for ${formatAmount(data.creditNotes.amount)} in the range, not taken off` : ''}.
          </p>
          <div className="overflow-x-auto">
            <table data-mobile="scroll" className="w-full min-w-[48rem] text-sm" data-testid="gross-table">
              <thead className="border-b border-border text-left text-xs text-muted-foreground">
                <tr>
                  <th className={th}>{group.label}</th>
                  {detail ? <th className={cn(th, groupBy === 'PRODUCT' && 'text-right')}>{detail}</th> : null}
                  <th className={cn(th, 'text-right')}>Revenue</th>
                  <th className={cn(th, 'text-right')}>Cost</th>
                  <th className={cn(th, 'text-right')}>Gross profit</th>
                  <th className={cn(th, 'text-right')}>Margin</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.key} className="border-b border-border/60 last:border-0">
                    <td className={td}>
                      {r.label}
                      {Number(r.estimatedRevenue) > 0 ? <span className="ml-1 text-xs text-amber-700 dark:text-amber-300">{Number(r.estimatedRevenue) === Number(r.revenue) ? 'estimated cost' : 'partly estimated'}</span> : null}
                    </td>
                    {detail ? <td className={cn(td, groupBy === 'PRODUCT' && 'text-right tabular-nums')}>{groupBy === 'INVOICE' && r.detail ? day(r.detail) : r.detail}</td> : null}
                    <td className={cn(td, 'text-right tabular-nums')}>{formatAmount(r.revenue)}</td>
                    <td className={cn(td, 'text-right tabular-nums')}>{formatAmount(r.cost)}</td>
                    <td className={cn(td, signed(r.grossProfit))}>{formatAmount(r.grossProfit)}</td>
                    <td className={cn(td, 'text-right tabular-nums')}>{r.margin === null ? '—' : `${r.margin}%`}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t border-border font-semibold">
                <tr>
                  <td className={td}>Total</td>
                  {detail ? <td className={td} /> : null}
                  <td className={cn(td, 'text-right tabular-nums')}>{formatAmount(data.total.revenue)}</td>
                  <td className={cn(td, 'text-right tabular-nums')}>{formatAmount(data.total.cost)}</td>
                  <td className={cn(td, signed(data.total.grossProfit))}>{formatAmount(data.total.grossProfit)}</td>
                  <td className={cn(td, 'text-right tabular-nums')}>{data.total.margin === null ? '—' : `${data.total.margin}%`}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

function BranchesTab({ range }: { range: Range }) {
  const [statement, setStatement] = useState<BranchStatementKind>('PROFIT_AND_LOSS');
  const { data, isLoading, isError, error } = useBranchStatement(range, statement);
  const pnl = statement === 'PROFIT_AND_LOSS';
  return (
    <section className={section} aria-labelledby="branches-heading">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="branches-heading" className="font-semibold">
            Statements by shop
          </h2>
          <p className="text-xs text-muted-foreground">
            {pnl
              ? 'Income and expenses over the range, a column for each shop.'
              : 'At the end of the range, a column for each shop. Bank accounts, loans and equity belong to the company, so they sit in "Not assigned to a shop" and a shop’s column does not balance on its own; the total does.'}
          </p>
        </div>
        <div className="m-filters flex flex-wrap items-end gap-2">
          <label className="space-y-1 text-sm">
            <span className={caption}>Statement</span>
            <ChoiceSelect
              aria-label="Statement"
              className="w-44"
              value={statement}
              onValueChange={(next) => setStatement(next as BranchStatementKind)}
              options={[{ value: 'PROFIT_AND_LOSS', label: 'Profit and loss' }, { value: 'BALANCE_SHEET', label: 'Balance sheet' }]}
            />
          </label>
          {data ? <CsvButton run={() => downloadAnalysisCsv('branch-statements', { ...range, statement }, `${pnl ? 'profit-and-loss' : 'balance-sheet'}-by-shop.csv`)} /> : null}
        </div>
      </div>
      {isError ? (
        <Problem error={error} />
      ) : isLoading || !data ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : !data.sections.some((s) => s.rows.length) ? (
        <EmptyState compact title="Nothing posted in this range." />
      ) : (
        <div className="overflow-x-auto">
          <table data-mobile="scroll" className="w-full min-w-[48rem] text-sm" data-testid="branch-table">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className={th}>Account</th>
                {data.columns.map((c, i) => (
                  <th key={i} className={cn(th, 'text-right', c.total && 'text-foreground')}>
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.sections.map((s) => (
                <Fragment key={s.key}>
                  <tr>
                    <td className="pt-3 pb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground" colSpan={data.columns.length + 1}>
                      {s.title}
                    </td>
                  </tr>
                  {s.rows.map((r) => (
                    <tr key={r.accountId} className={cn('border-b border-border/60', r.isGroup && 'font-medium')}>
                      <td className={td} style={{ paddingLeft: `${r.depth * 1.25}rem` }}>
                        <span className="text-muted-foreground">{r.code}</span> {r.name}
                      </td>
                      {r.amounts.map((a, i) => (
                        <td key={i} className={cn(td, 'text-right tabular-nums')}>
                          {formatAmount(a, true)}
                        </td>
                      ))}
                    </tr>
                  ))}
                  <tr className="border-b border-border font-semibold">
                    <td className={td}>Total {s.title.toLowerCase()}</td>
                    {s.total.map((t, i) => (
                      <td key={i} className={cn(td, 'text-right tabular-nums')}>
                        {formatAmount(t)}
                      </td>
                    ))}
                  </tr>
                </Fragment>
              ))}
              <tr className="font-semibold" data-testid="branch-result">
                <td className={td}>{pnl ? 'Net profit' : 'Profit not yet closed'}</td>
                {(pnl ? data.netProfit : data.provisionalProfit)?.map((v, i) => (
                  <td key={i} className={cn(td, signed(v))}>
                    {formatAmount(v)}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export default FinancialAnalysisPage;
