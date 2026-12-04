import { type ReactNode, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { PageHeader } from '@/components/shared/page-header';
import {
  type GroupBalanceSheet,
  type GroupColumn,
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
 * Group reports (accounting roadmap 2, slice 10.2a): the profit and loss and balance sheet of every company in the
 * group side by side with the group total, and one trial balance over all of them.
 */
export function GroupReportsPage() {
  const [params, setParams] = useSearchParams();
  const view = VIEWS.find((v) => v.key === params.get('view'))?.key ?? 'profit-and-loss';
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const range = { from, to };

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
      {view === 'profit-and-loss' ? <GroupPnl range={range} onFrom={setFrom} onTo={setTo} /> : null}
      {view === 'balance-sheet' ? <GroupBalance range={range} onFrom={setFrom} onTo={setTo} /> : null}
      {view === 'trial-balance' ? <GroupTrial range={range} onFrom={setFrom} onTo={setTo} /> : null}
    </div>
  );
}

type ViewProps = { range: { from: string; to: string }; onFrom: (v: string) => void; onTo: (v: string) => void };

/** Group columns as the statement table reads them, each over the report's dates. */
const tableColumns = (columns: GroupColumn[], from: string, to: string): ReportColumn[] => columns.map((c) => ({ label: c.label, from, to }));

function GroupPnl({ range, onFrom, onTo }: ViewProps) {
  const { data, isLoading, error } = useGroupReport<GroupProfitAndLoss>('profit-and-loss', range);
  return (
    <>
      <StatementFilterBar from={range.from} to={range.to} onFrom={onFrom} onTo={onTo} range={data} />
      <ReportBody what="group profit and loss" isLoading={isLoading} error={error} data={data}>
        {(pnl) => {
          const columns = tableColumns(pnl.columns, pnl.from, pnl.to);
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
                footer={<AmountRow label="Net profit" amounts={pnl.netProfit} strong testId="group-pnl-net" />}
              />
            </>
          );
        }}
      </ReportBody>
    </>
  );
}

function GroupBalance({ range, onFrom, onTo }: ViewProps) {
  const { data, isLoading, error } = useGroupReport<GroupBalanceSheet>('balance-sheet', range);
  return (
    <>
      <StatementFilterBar from={range.from} to={range.to} onFrom={onFrom} onTo={onTo} range={data} />
      <ReportBody what="group balance sheet" isLoading={isLoading} error={error} data={data}>
        {(bs) => {
          const columns = tableColumns(bs.columns, bs.from, bs.to);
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
                    <AmountRow label="Total liabilities and equity" amounts={bs.totalLiabilitiesAndEquity} strong />
                  </>
                }
              />
            </>
          );
        }}
      </ReportBody>
    </>
  );
}

function GroupTrial({ range, onFrom, onTo }: ViewProps) {
  const { data, isLoading, error } = useGroupReport<GroupTrialBalance>('trial-balance', range);
  return (
    <>
      <StatementFilterBar from={range.from} to={range.to} onFrom={onFrom} onTo={onTo} range={data} />
      <ReportBody what="group trial balance" isLoading={isLoading} error={error} data={data}>
        {(tb) =>
          tb.rows.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">Nothing has been posted in this range.</p>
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
                      <tr key={r.accountId} className="border-b border-border/60 last:border-0">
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
            </>
          )
        }
      </ReportBody>
    </>
  );
}

type Header = { group: { name: string }; companies: { companyId: string }[]; unmatched: UnmatchedAccount[] };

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
          <span className="font-medium">{data.group.name}</span>, {data.companies.length} {data.companies.length === 1 ? 'company' : 'companies'}. Amounts between
          companies of the group, such as sales from one to another, are still included.
        </p>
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

export default GroupReportsPage;
