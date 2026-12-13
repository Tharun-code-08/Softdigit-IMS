import { EmptyState } from '@/components/shared/empty-state';
import { type ReactNode, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { PageHeader } from '@/components/shared/page-header';
import {
  type GroupBalanceSheet,
  type GroupColumn,
  type GroupConversion,
  type GroupMatch,
  type GroupProfitAndLoss,
  type GroupReportKind,
  type GroupTrialBalance,
  type UnmatchedAccount,
  useGroupReport,
} from '@/hooks/accounting/use-company-group';
import type { ReportColumn } from '@/hooks/accounting/use-financial-statements';
import { formatAmount } from '@/hooks/accounting/use-journal-entries';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { formatDate } from './format-date';
import { AmountRow, StatementFilterBar, StatementTable } from './StatementTable';

const VIEWS: { key: GroupReportKind; label: string }[] = [
  { key: 'profit-and-loss', label: 'Profit and loss' },
  { key: 'balance-sheet', label: 'Balance sheet' },
  { key: 'trial-balance', label: 'Trial balance' },
];
const cell = 'px-3 py-1.5 text-right tabular-nums';

/**
 * Group reports (accounting roadmap 2, slices 10.2a to 10.2c): the profit and loss and balance sheet of every company
 * in the group side by side with the group total, and one trial balance over all of them. Amounts between the
 * companies come out through customers and suppliers linked to group companies, unless asked to leave them in. A
 * company with books in another currency is converted with the parent's exchange rates.
 */
export function GroupReportsPage() {
  const [params, setParams] = useSearchParams();
  const view = VIEWS.find((v) => v.key === params.get('view'))?.key ?? 'profit-and-loss';
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [eliminate, setEliminate] = useState(true);
  const range = { from, to };
  const props = { range, onFrom: setFrom, onTo: setTo, eliminate };

  return (
    <div>
      <PageHeader title="Group reports" description="The companies of your group, reported together" />
      <div role="tablist" aria-label="Group report" className="mb-4 flex max-w-full gap-1 overflow-x-auto rounded-lg border border-border bg-muted/40 p-1 sm:inline-flex">
        {VIEWS.map((v) => (
          <button
            key={v.key}
            role="tab"
            type="button"
            aria-selected={view === v.key}
            className={cn('shrink-0 whitespace-nowrap rounded-md px-3 py-1.5 text-sm', view === v.key ? 'bg-background font-medium shadow-sm' : 'text-muted-foreground hover:text-foreground')}
            onClick={() => setParams({ view: v.key }, { replace: true })}
          >
            {v.label}
          </button>
        ))}
      </div>
      <label className="mb-3 flex items-center gap-2 text-sm">
        <input type="checkbox" className="h-4 w-4" checked={eliminate} onChange={(e) => setEliminate(e.target.checked)} />
        Take out amounts between group companies
      </label>
      {view === 'profit-and-loss' ? <GroupPnl {...props} /> : null}
      {view === 'balance-sheet' ? <GroupBalance {...props} /> : null}
      {view === 'trial-balance' ? <GroupTrial {...props} /> : null}
    </div>
  );
}

type ViewProps = { range: { from: string; to: string }; onFrom: (v: string) => void; onTo: (v: string) => void; eliminate: boolean };
const BETWEEN = 'Difference between group companies';
const EXCHANGE = 'Exchange difference on converting';
const CONVERTED_NOTE = ' Amounts in another currency are converted, so a difference can also come from the rates used.';

/** Group columns as the statement table reads them, each over the report's dates; a converted company says so. */
const tableColumns = (report: { columns: GroupColumn[]; from: string; to: string; conversions: GroupConversion[] }): ReportColumn[] =>
  report.columns.map((c) => {
    const converted = report.conversions.find((x) => x.companyId === c.companyId);
    return { label: converted ? `${c.label} (${converted.currency}, converted)` : c.label, from: report.from, to: report.to };
  });

function GroupPnl({ range, onFrom, onTo, eliminate }: ViewProps) {
  const { data, isLoading, error } = useGroupReport<GroupProfitAndLoss>('profit-and-loss', range, eliminate);
  return (
    <>
      <StatementFilterBar from={range.from} to={range.to} onFrom={onFrom} onTo={onTo} range={data} />
      <ReportBody what="group profit and loss" isLoading={isLoading} error={error} data={data}>
        {(pnl) => {
          const columns = tableColumns(pnl);
          return (
            <>
              <StatementTable title="Income" section={pnl.income} columns={columns} totalLabel="Total income" testId="group-pnl-income" linkAccounts={false} />
              <StatementTable
                title="Expenses"
                section={pnl.expense}
                columns={columns}
                totalLabel="Total expenses"
                testId="group-pnl-expense"
                linkAccounts={false}
                footer={
                  <>
                    {pnl.differenceBetweenCompanies ? <AmountRow label={BETWEEN} amounts={pnl.differenceBetweenCompanies} testId="group-pnl-between" /> : null}
                    <AmountRow label="Net profit" amounts={pnl.netProfit} strong testId="group-pnl-net" />
                  </>
                }
              />
              <Matching
                rows={pnl.matching}
                what="Income each company took out from the other, less expense: what the first earned from the second, as each records it."
                converted={pnl.conversions.length > 0}
              />
            </>
          );
        }}
      </ReportBody>
    </>
  );
}

function GroupBalance({ range, onFrom, onTo, eliminate }: ViewProps) {
  const { data, isLoading, error } = useGroupReport<GroupBalanceSheet>('balance-sheet', range, eliminate);
  return (
    <>
      <StatementFilterBar from={range.from} to={range.to} onFrom={onFrom} onTo={onTo} range={data} />
      <ReportBody what="group balance sheet" isLoading={isLoading} error={error} data={data}>
        {(bs) => {
          const columns = tableColumns(bs);
          const unbalanced = bs.difference.some((d) => Number(d) !== 0);
          return (
            <>
              <p className="text-sm text-muted-foreground">Position at the end of {formatDate(bs.to)}.</p>
              {unbalanced ? (
                <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
                  Assets do not equal liabilities and equity in at least one company. Its ledger needs checking.
                </p>
              ) : null}
              <StatementTable title="Assets" section={bs.asset} columns={columns} totalLabel="Total assets" testId="group-bs-asset" linkAccounts={false} />
              <StatementTable title="Liabilities" section={bs.liability} columns={columns} totalLabel="Total liabilities" testId="group-bs-liability" linkAccounts={false} />
              <StatementTable
                title="Equity"
                section={bs.equity}
                columns={columns}
                totalLabel="Total equity"
                testId="group-bs-equity"
                linkAccounts={false}
                footer={
                  <>
                    <AmountRow label="Profit not yet closed to equity" amounts={bs.provisionalProfit} />
                    {bs.exchangeDifference ? <AmountRow label={EXCHANGE} amounts={bs.exchangeDifference} testId="group-bs-exchange" /> : null}
                    {bs.differenceBetweenCompanies ? <AmountRow label={BETWEEN} amounts={bs.differenceBetweenCompanies} testId="group-bs-between" /> : null}
                    <AmountRow label="Total liabilities and equity" amounts={bs.totalLiabilitiesAndEquity} strong />
                  </>
                }
              />
              <Matching
                rows={bs.matching}
                what="What the first company is owed by the second, as each records it (the second's payable is shown as what the first is owed)."
                converted={bs.conversions.length > 0}
              />
            </>
          );
        }}
      </ReportBody>
    </>
  );
}

function GroupTrial({ range, onFrom, onTo, eliminate }: ViewProps) {
  const { data, isLoading, error } = useGroupReport<GroupTrialBalance>('trial-balance', range, eliminate);
  return (
    <>
      <StatementFilterBar from={range.from} to={range.to} onFrom={onFrom} onTo={onTo} range={data} />
      <ReportBody what="group trial balance" isLoading={isLoading} error={error} data={data}>
        {(tb) =>
          tb.rows.length === 0 ? (
            <EmptyState compact className="rounded-xl border border-dashed border-border" title="Nothing has been posted in this range." />
          ) : (
            <>
              {!tb.balanced ? (
                <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
                  Debits and credits do not agree. A company&apos;s ledger needs checking.
                </p>
              ) : null}
              <div className="overflow-x-auto rounded-xl border border-border bg-card" data-testid="group-tb">
                <table className="w-full min-w-[48rem] text-sm">
                  <thead className="border-b border-border text-xs text-muted-foreground">
                    <tr>
                      <th rowSpan={2} className="px-3 py-2 text-left font-medium">
                        Account
                      </th>
                      {['Opening', 'In the period', 'Closing'].map((h) => (
                        <th key={h} colSpan={2} className="px-3 pt-2 text-center font-medium">
                          {h}
                        </th>
                      ))}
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
                    {tb.rows.map((r) => (
                      <tr
                        key={r.accountId}
                        className={cn('border-b border-border/60 last:border-0', r.kind && 'italic text-muted-foreground')}
                        data-testid={r.kind === 'difference' ? 'group-tb-between' : r.kind === 'exchange' ? 'group-tb-exchange' : undefined}
                      >
                        <td className="px-3 py-1.5">
                          <span className="text-muted-foreground">{r.code}</span> {r.name}
                        </td>
                        {[r.opening, r.period, r.closing].flatMap((s, i) => [
                          <td key={`${i}d`} className={cell}>
                            {formatAmount(s.debit)}
                          </td>,
                          <td key={`${i}c`} className={cell}>
                            {formatAmount(s.credit)}
                          </td>,
                        ])}
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="border-t border-border bg-muted/30 font-semibold">
                    <tr>
                      <td className="px-3 py-2">Total</td>
                      {[tb.totals.opening, tb.totals.period, tb.totals.closing].flatMap((s, i) => [
                        <td key={`${i}d`} className={cell}>
                          {formatAmount(s.debit)}
                        </td>,
                        <td key={`${i}c`} className={cell}>
                          {formatAmount(s.credit)}
                        </td>,
                      ])}
                    </tr>
                  </tfoot>
                </table>
              </div>
              {tb.eliminations && tb.linkedParties > 0 ? (
                <p className="text-xs text-muted-foreground">
                  Balances between the companies are taken out here; their sales and purchases to each other are taken out in the profit and loss.
                </p>
              ) : null}
              <Matching rows={tb.matching} what="What the first company is owed by the second at the end date, as each records it." converted={tb.conversions.length > 0} />
            </>
          )
        }
      </ReportBody>
    </>
  );
}

type Header = {
  group: { name: string };
  companies: { companyId: string; name: string }[];
  unmatched: UnmatchedAccount[];
  eliminations: boolean;
  linkedParties: number;
  conversions: GroupConversion[];
};

const rateText = (r: { rateDate: string; rate: string }) => `${Number(r.rate).toLocaleString('en-IN', { maximumFractionDigits: 8 })} (the rate of ${formatDate(r.rateDate)})`;

/** How one company's figures were converted: which rates, for what. */
function conversionText(c: GroupConversion, parent: string): string {
  const parts: string[] = [];
  if (c.endRate) parts.push(`balances at ${rateText(c.endRate)}`);
  if (c.startRate) parts.push(`opening balances at ${rateText(c.startRate)}`);
  const d = c.dailyRates;
  if (d.count && d.first && d.last) {
    const spread = d.count === 1 ? `1 rate, ${rateText(d.first)}` : `${d.count} rates, from ${formatDate(d.first.rateDate)} to ${formatDate(d.last.rateDate)}`;
    parts.push(`income, expenses and equity at each day's rate (${spread})`);
  }
  return `${c.name} keeps its books in ${c.currency}, converted with ${parent}'s rates${parts.length ? `: ${parts.join('; ')}` : ''}.`;
}

/** Loading, the refusals a group report can give (no group, no rights in a company, ...), then the notes and the report. */
function ReportBody<T extends Header>({ what, isLoading, error, data, children }: { what: string; isLoading: boolean; error: unknown; data: T | undefined; children: (data: T) => ReactNode }) {
  if (error) {
    const status = (error as { response?: { status?: number } }).response?.status;
    if (status === 404) {
      return (
        <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground" data-testid="no-group">
          This company has no group yet.{' '}
          <Link to="/accounting/group" className="font-medium text-primary underline-offset-4 hover:underline">
            Make a company group
          </Link>{' '}
          to report your companies together.
        </p>
      );
    }
    return (
      <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
        {getApiErrorMessage(error, `Could not load the ${what}. Check the dates.`)}
      </p>
    );
  }
  if (isLoading || !data) return <div className="h-64 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label={`Loading ${what}`} />;
  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm" data-testid="group-note">
        <p>
          <span className="font-medium">{data.group.name}</span>, {data.companies.length} {data.companies.length === 1 ? 'company' : 'companies'}.{' '}
          {!data.eliminations ? (
            'Amounts between companies of the group, such as sales from one to another, are included, as asked.'
          ) : data.linkedParties > 0 ? (
            `Amounts between companies of the group are taken out, through ${data.linkedParties} linked ${data.linkedParties === 1 ? 'customer or supplier' : 'customers and suppliers'}. Nothing is posted; each company's books stay as they are.`
          ) : (
            <>
              Amounts between companies of the group are still included: no customer or supplier is linked to a group company yet.{' '}
              <Link to="/accounting/group" className="font-medium text-primary underline-offset-4 hover:underline">
                Link them on the company group page
              </Link>
              .
            </>
          )}
        </p>
        {data.conversions.map((c) => (
          <p key={c.companyId} className="mt-1 text-muted-foreground" data-testid="group-conversion">
            {conversionText(c, data.companies[0]?.name ?? 'the parent')}
          </p>
        ))}
        {data.unmatched.length ? (
          <p className="mt-1 text-muted-foreground">
            Accounts with no matching account in the parent company are shown on their own rows:{' '}
            {data.unmatched.map((u) => `${u.code} ${u.name} (${u.companyCode})`).join(', ')}.
          </p>
        ) : null}
      </div>
      {children(data)}
    </div>
  );
}

/** Per pair of companies: does what each records of the other agree? */
function Matching({ rows, what, converted }: { rows: GroupMatch[]; what: string; converted: boolean }) {
  if (!rows.length) return null;
  return (
    <section className="space-y-2" data-testid="group-matching">
      <h3 className="text-sm font-semibold">Do the companies agree?</h3>
      <p className="text-xs text-muted-foreground">
        {what} A difference is something one company has entered and the other has not yet, such as a payment on its way, or entered differently.
        {converted ? CONVERTED_NOTE : ''}
      </p>
      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full min-w-[36rem] text-sm">
          <thead className="border-b border-border text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-left font-medium">Companies</th>
              <th className="px-3 py-2 text-right font-medium">First shows</th>
              <th className="px-3 py-2 text-right font-medium">Second shows</th>
              <th className="px-3 py-2 text-right font-medium">Difference</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const off = Number(r.difference) !== 0;
              return (
                <tr key={`${r.a.companyId}-${r.b.companyId}`} className="border-b border-border/60 last:border-0">
                  <td className="px-3 py-1.5">
                    {r.a.name} <span className="text-muted-foreground">and</span> {r.b.name}
                  </td>
                  <td className={cell}>{formatAmount(r.aShows)}</td>
                  <td className={cell}>{formatAmount(r.bShows)}</td>
                  <td className={cn(cell, off ? 'font-medium text-destructive' : 'text-muted-foreground')}>{off ? formatAmount(r.difference) : 'Agree'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default GroupReportsPage;
