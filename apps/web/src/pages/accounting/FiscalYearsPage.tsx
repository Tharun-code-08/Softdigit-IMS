import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { type FiscalYear, useCreateFiscalYear, useFiscalYears, useGlAccounts, useSetPeriodStatus } from '@/hooks/accounting/use-accounting-status';
import { useCloseYear, useLockThrough, useReopenYear, useYearClosing } from '@/hooks/accounting/use-year-end';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { localDateString } from '@/lib/local-date';
import { hasPermission } from '@/lib/permissions';
import { useConfirm } from '@/hooks/use-confirm';
import { useAuthStore } from '@/store/authStore';
import { formatDate } from './format-date';
import { selectClass } from './StatementTable';

const STATUS_LABEL = { OPEN: 'Open', LOCKED: 'Locked', CLOSED: 'Closed' } as const;
const STATUS_CLASS = {
  OPEN: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300',
  LOCKED: 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300',
  CLOSED: 'bg-slate-100 text-slate-600 dark:bg-muted dark:text-slate-400',
} as const;
const money = (v: string | number) => Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const todayIso = () => localDateString();

/**
 * Fiscal years with their monthly periods. Locking a period stops postings dated in it; periods can be locked up to a
 * month in one go. An ended year is closed (6.3): its income and expense go to Retained Earnings on its last day and
 * its periods close for good, until it is reopened for a late adjustment and closed again.
 */
export function FiscalYearsPage() {
  const { data: years, isLoading, isError } = useFiscalYears();
  const user = useAuthStore((s) => s.user);
  const canAdminister = hasPermission(user, 'accounting:close');
  const addYear = useCreateFiscalYear();
  const setStatus = useSetPeriodStatus();
  const reopen = useReopenYear();
  const [closingId, setClosingId] = useState<string | null>(null);

  const add = () =>
    addYear.mutate(undefined, {
      onSuccess: (fy) => toast.success(`Fiscal year ${fy.label} added`),
      onError: (error) => toast.error(getApiErrorMessage(error, 'Could not add the fiscal year')),
    });
  const toggle = (periodId: string, name: string, status: 'OPEN' | 'LOCKED') =>
    setStatus.mutate(
      { periodId, status },
      {
        onSuccess: () => toast.success(`${name} ${status === 'LOCKED' ? 'locked' : 'reopened'}`),
        onError: (error) => toast.error(getApiErrorMessage(error, 'Could not change the period')),
      },
    );
  const onReopen = (year: FiscalYear) => {
    const reason = window.prompt(`Why reopen fiscal year ${year.label}? Its closing is reversed and its periods are left locked; open the ones you need.`);
    if (!reason?.trim()) return;
    reopen.mutate(
      { id: year.id, reason: reason.trim() },
      { onSuccess: () => toast.success(`Fiscal year ${year.label} reopened`), onError: (error) => toast.error(getApiErrorMessage(error, 'Could not reopen the year')) },
    );
  };

  return (
    <div>
      <PageHeader title="Fiscal years" description="Monthly periods; a locked period takes no postings dated in it">
        {canAdminister && years && years.length > 0 ? (
          <Button onClick={add} disabled={addYear.isPending}>
            {addYear.isPending ? 'Adding…' : 'Add next fiscal year'}
          </Button>
        ) : null}
      </PageHeader>
      {isError ? (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          Could not load the fiscal years.
        </p>
      ) : isLoading ? (
        <div className="h-64 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label="Loading fiscal years" />
      ) : !years || years.length === 0 ? (
        <p className="text-sm text-muted-foreground">The books are not set up yet, so there are no fiscal years.</p>
      ) : (
        <div className="space-y-5">
          {canAdminister ? <LockThrough years={years} /> : null}
          {[...years].reverse().map((year) => {
            const closing = year.closings?.[0];
            const ended = year.endDate.slice(0, 10) < todayIso();
            return (
              <section key={year.id} className="rounded-xl border border-border bg-card" data-testid={`year-${year.id}`}>
                <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border px-4 py-3">
                  <div>
                    <h2 className="font-semibold">
                      Fiscal year {year.label}
                      {year.isClosed ? <span className={`ml-2 rounded px-1.5 text-xs font-normal ${STATUS_CLASS.CLOSED}`}>Closed</span> : null}
                    </h2>
                    {year.isClosed && closing ? (
                      <p className="text-xs text-muted-foreground">
                        {Number(closing.netProfit) >= 0 ? 'Profit' : 'Loss'} of {money(Math.abs(Number(closing.netProfit)))} to {closing.closingAccount.code} {closing.closingAccount.name}, closed{' '}
                        {formatDate(closing.closedAt)}
                      </p>
                    ) : !year.isClosed && closing?.status === 'REVERSED' ? (
                      <p className="text-xs text-muted-foreground">Reopened {closing.reopenedAt ? formatDate(closing.reopenedAt) : ''}: {closing.reopenReason}</p>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-3">
                    <p className="text-xs text-muted-foreground">
                      {formatDate(year.startDate)} – {formatDate(year.endDate)}
                    </p>
                    {canAdminister && year.isClosed ? (
                      <Button size="sm" variant="outline" disabled={reopen.isPending} onClick={() => onReopen(year)}>
                        Reopen the year
                      </Button>
                    ) : null}
                    {canAdminister && !year.isClosed && ended ? (
                      <Button size="sm" variant={closingId === year.id ? 'ghost' : 'default'} onClick={() => setClosingId(closingId === year.id ? null : year.id)}>
                        {closingId === year.id ? 'Not now' : 'Close the year…'}
                      </Button>
                    ) : null}
                  </div>
                </header>
                {closingId === year.id ? <YearClosingPanel year={year} onDone={() => setClosingId(null)} /> : null}
                <ul className="grid gap-2 p-4 sm:grid-cols-3 lg:grid-cols-4">
                  {year.periods.map((period) => (
                    <li key={period.id} className="flex items-center justify-between rounded-lg border border-border/70 px-3 py-2">
                      <div>
                        <p className="text-sm font-medium">{period.name}</p>
                        <span className={`rounded px-1.5 text-xs ${STATUS_CLASS[period.status]}`}>{STATUS_LABEL[period.status]}</span>
                      </div>
                      {canAdminister && period.status !== 'CLOSED' ? (
                        <Button size="sm" variant="outline" disabled={setStatus.isPending} onClick={() => toggle(period.id, period.name, period.status === 'OPEN' ? 'LOCKED' : 'OPEN')}>
                          {period.status === 'OPEN' ? 'Lock' : 'Reopen'}
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Locks every open period up to a chosen month. */
function LockThrough({ years }: { years: FiscalYear[] }) {
  const lock = useLockThrough();
  const { confirm, confirmDialog } = useConfirm();
  const open = useMemo(() => years.flatMap((y) => y.periods.filter((p) => p.status === 'OPEN')), [years]);
  const [periodId, setPeriodId] = useState('');
  if (!open.length) return null;
  const onLock = async () => {
    const period = open.find((p) => p.id === periodId);
    if (!period) return;
    if (
      !(await confirm({
        title: `Lock every open period up to and including ${period.name}?`,
        description: 'Nothing more can be dated in them until one is reopened.',
        confirmLabel: 'Lock them',
      }))
    )
      return;
    lock.mutate(
      { periodId },
      {
        onSuccess: (r) => toast.success(`${r.locked} period${r.locked === 1 ? '' : 's'} locked through ${r.through}`),
        onError: (error) => toast.error(getApiErrorMessage(error, 'Could not lock the periods')),
      },
    );
  };
  return (
    <div className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-card p-4" data-testid="lock-through">
      <label className="space-y-1 text-sm">
        <span className="block text-xs font-medium text-muted-foreground">Lock every open period up to</span>
        <select aria-label="Lock through" className={cn(selectClass, 'w-48')} value={periodId} onChange={(e) => setPeriodId(e.target.value)}>
          <option value="">Choose a month…</option>
          {open.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      {confirmDialog}
      <Button variant="outline" onClick={() => void onLock()} disabled={!periodId || lock.isPending}>
        Lock periods
      </Button>
      <span className="text-xs text-muted-foreground">Month-end close: nothing more can be dated in them until one is reopened.</span>
    </div>
  );
}

/** What closing the year moves to equity, what stops it, and the closing itself. */
function YearClosingPanel({ year, onDone }: { year: FiscalYear; onDone: () => void }) {
  const { data, isLoading } = useYearClosing(year.id);
  const { data: accounts = [] } = useGlAccounts();
  const close = useCloseYear();
  const { confirm, confirmDialog } = useConfirm();
  const [accountId, setAccountId] = useState('');
  const [remarks, setRemarks] = useState('');
  const equity = accounts.filter((a) => a.rootType === 'EQUITY' && !a.isGroup && a.isActive && !a.isFrozen).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  if (isLoading || !data) return <p className="px-4 py-3 text-sm text-muted-foreground">Working out the year…</p>;
  const chosen = accountId || data.closingAccount?.id || '';
  const profit = Number(data.netProfit);
  const onClose = async () => {
    const account = equity.find((a) => a.id === chosen);
    if (
      !(await confirm({
        title: `Close fiscal year ${year.label}?`,
        description: `Its ${profit >= 0 ? 'profit' : 'loss'} of ${money(Math.abs(profit))} goes to ${account ? `${account.code} ${account.name}` : 'the closing account'} and nothing more can be posted in it. The closing cannot be undone; only reopening the year for an adjustment lets you post in it again.`,
        confirmLabel: 'Close year',
        variant: 'destructive',
      }))
    )
      return;
    close.mutate(
      { id: year.id, ...(chosen ? { closingAccountId: chosen } : {}), ...(remarks.trim() ? { remarks: remarks.trim() } : {}) },
      {
        onSuccess: () => {
          toast.success(`Fiscal year ${year.label} closed`);
          onDone();
        },
        onError: (error) => toast.error(getApiErrorMessage(error, 'Could not close the year')),
      },
    );
  };
  return (
    <div className="space-y-3 border-b border-border bg-muted/30 px-4 py-3" data-testid="year-closing">
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <p className="text-xs text-muted-foreground">Income</p>
          <p className="font-semibold tabular-nums">{money(data.income)}</p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">Expense</p>
          <p className="font-semibold tabular-nums">{money(data.expense)}</p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">{profit >= 0 ? 'Profit' : 'Loss'}</p>
          <p className="font-semibold tabular-nums">{money(Math.abs(profit))}</p>
        </div>
      </div>
      {data.accounts.length ? (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">The {data.accounts.length} accounts it closes</summary>
          <table className="mt-2 w-full max-w-xl text-sm">
            <tbody>
              {data.accounts.map((a) => (
                <tr key={a.accountId} className="border-b border-border/60 last:border-0">
                  <td className="py-1 pr-3">
                    {a.code} {a.name}
                  </td>
                  <td className="py-1 pr-3 text-xs text-muted-foreground">{a.rootType === 'INCOME' ? 'Income' : 'Expense'}</td>
                  <td className="py-1 text-right tabular-nums">{money(a.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      ) : (
        <p className="text-sm text-muted-foreground">No income or expense in the year: closing only closes its periods.</p>
      )}
      {data.blockers.length ? (
        <ul className="list-disc space-y-1 pl-5 text-sm text-red-700 dark:text-red-300" data-testid="closing-blockers">
          {data.blockers.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span className="block text-xs font-medium text-muted-foreground">{profit >= 0 ? 'Profit' : 'Loss'} goes to</span>
          <select aria-label="Closing account" className={cn(selectClass, 'w-64')} value={chosen} onChange={(e) => setAccountId(e.target.value)}>
            {!chosen ? <option value="">Choose an equity account…</option> : null}
            {equity.map((a) => (
              <option key={a.id} value={a.id}>
                {a.code} {a.name}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className="block text-xs font-medium text-muted-foreground">Remarks (optional)</span>
          <Input aria-label="Closing remarks" className="w-64" maxLength={500} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
        </label>
        {confirmDialog}
        <Button onClick={() => void onClose()} disabled={data.blockers.length > 0 || !chosen || close.isPending}>
          Close fiscal year {year.label}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        The closing is posted on {formatDate(data.fiscalYear.endDate)}. The profit and loss still shows the year; the balance sheet carries it in equity. A closed year can be reopened for a
        late adjustment and closed again.
      </p>
    </div>
  );
}

export default FiscalYearsPage;
