import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { type LedgerHealthRun, useAccountingStatus, useRunLedgerHealth } from '@/hooks/accounting/use-accounting-status';
import { formatAmount } from '@/hooks/accounting/use-journal-entries';
import { DOCUMENT_LABEL, downloadHealthCsv, issuesOf, useLedgerHealthHistory, useMissingVouchers } from '@/hooks/accounting/use-ledger-health';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { day } from './banking-format';

const section = 'space-y-3 rounded-xl border border-border bg-card p-4';
const th = 'py-2 pr-3 font-medium';
const td = 'py-1.5 pr-3';
const HISTORY = 30;
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/**
 * The ledger health monitor (accounting roadmap 8.2a): every run of the nightly check (the ledger balances; stock,
 * debtors and creditors agree with the documents; every posted document has its voucher), each with the differences
 * it found, and the documents missing a voucher now.
 */
export function LedgerHealthPage() {
  const user = useAuthStore((s) => s.user);
  const canRun = hasPermission(user, 'accounting:close');
  const canReport = hasPermission(user, 'accounting:report');
  const { data: status } = useAccountingStatus();
  const { data: runs = [], isLoading, isError } = useLedgerHealthHistory(HISTORY);
  const runNow = useRunLedgerHealth();
  const [selected, setSelected] = useState<string | null>(null);
  const run = runs.find((r) => r.id === selected) ?? runs[0] ?? null;

  const onRun = () =>
    runNow.mutate(undefined, {
      onSuccess: (made) => {
        setSelected(made.id);
        if (made.status === 'OK') toast.success('The books agree with stock, invoices and bills');
        else toast.warning('The health check found differences');
      },
      onError: (e) => toast.error(getApiErrorMessage(e, 'Could not run the health check')),
    });

  if (status && status.books !== 'ACTIVE') {
    return (
      <div className="space-y-6">
        <PageHeader title="Ledger health" description="Whether the books agree with stock, invoices and bills" />
        <p className="text-sm text-muted-foreground">The health check runs once the books are active.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Ledger health" description="Whether the books agree with stock, invoices and bills, checked every night">
        {canRun ? (
          <Button onClick={onRun} disabled={runNow.isPending}>
            {runNow.isPending ? 'Checking…' : 'Run now'}
          </Button>
        ) : null}
      </PageHeader>

      <div className="grid gap-6 lg:grid-cols-[18rem_1fr]">
        <section className={section} aria-labelledby="runs-heading">
          <h2 id="runs-heading" className="font-semibold">
            Runs
          </h2>
          {isError ? (
            <p role="alert" className="text-sm text-destructive">
              Could not load the runs.
            </p>
          ) : isLoading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : runs.length ? (
            <ul className="space-y-1" data-testid="health-runs">
              {runs.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    aria-current={run?.id === r.id}
                    onClick={() => setSelected(r.id)}
                    className={cn('w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent', run?.id === r.id && 'bg-accent')}
                  >
                    <span className={cn('mr-2 font-medium', r.status === 'OK' ? 'text-emerald-700 dark:text-emerald-300' : 'text-destructive')}>{r.status === 'OK' ? 'All passed' : `${issuesOf(r)} with differences`}</span>
                    <span className="block text-xs text-muted-foreground">
                      {when(r.ranAt)} · {r.trigger === 'SCHEDULED' ? 'nightly' : 'by hand'}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Not checked yet. It runs every night; run it now to see where the books stand.</p>
          )}
        </section>

        <div className="space-y-6">
          {run ? <RunDetail run={run} canReport={canReport} /> : null}
          <MissingVouchers />
        </div>
      </div>
    </div>
  );
}

function RunDetail({ run, canReport }: { run: LedgerHealthRun; canReport: boolean }) {
  const [busy, setBusy] = useState(false);
  const onCsv = async () => {
    setBusy(true);
    try {
      await downloadHealthCsv(run.id, `ledger-health-${run.ranAt.slice(0, 10)}.csv`);
    } catch (e) {
      toast.error(getApiErrorMessage(e, 'Could not download the run'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className={section} aria-labelledby="run-heading" data-testid="health-run">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="run-heading" className="font-semibold">
            {run.status === 'OK' ? 'All checks passed' : 'Differences found'}
          </h2>
          <p className="text-xs text-muted-foreground">
            {run.trigger === 'SCHEDULED' ? 'Nightly check' : 'Run by hand'}, {when(run.ranAt)}
          </p>
        </div>
        {canReport ? (
          <Button size="sm" variant="outline" onClick={onCsv} disabled={busy}>
            {busy ? 'Downloading…' : 'Download CSV'}
          </Button>
        ) : null}
      </div>
      <ul className="space-y-4">
        {run.checks.map((check) => (
          <li key={check.key} data-testid={`check-${check.key}`}>
            <p className="text-sm">
              <span className={cn('mr-2 font-semibold', check.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-destructive')}>{check.ok ? 'Passed' : 'Differences'}</span>
              <span className="font-medium">{check.title}</span>
            </p>
            <p className="text-xs text-muted-foreground">{check.detail}</p>
            {check.differences.length ? (
              <div className="mt-1 overflow-x-auto">
                <table className="w-full min-w-[32rem] text-xs">
                  <thead className="text-left text-muted-foreground">
                    <tr>
                      <th className={th}>Where</th>
                      <th className={cn(th, 'text-right')}>Ledger</th>
                      <th className={cn(th, 'text-right')}>Documents</th>
                      <th className={cn(th, 'text-right')}>Difference</th>
                    </tr>
                  </thead>
                  <tbody>
                    {check.differences.map((d, i) => (
                      <tr key={`${d.label}-${i}`} className="border-t border-border/60">
                        <td className={td}>{d.label}</td>
                        <td className={cn(td, 'text-right tabular-nums')}>{formatAmount(d.ledger)}</td>
                        <td className={cn(td, 'text-right tabular-nums')}>{formatAmount(d.documents)}</td>
                        <td className={cn(td, 'text-right tabular-nums text-destructive')}>{formatAmount(d.difference)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {check.differences.length >= 20 ? <p className="mt-1 text-xs text-muted-foreground">The 20 largest are shown; the CSV has the same.</p> : null}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The documents missing a voucher now (not as of a run). */
function MissingVouchers() {
  const { data = [], isLoading, isError } = useMissingVouchers();
  return (
    <section className={section} aria-labelledby="missing-heading">
      <div>
        <h2 id="missing-heading" className="font-semibold">
          Documents without a voucher
        </h2>
        <p className="text-xs text-muted-foreground">
          Posted documents dated in the books that changed nothing in the ledger, as of now. Documents from before the books were activated, worth nothing, or settled through a payment entry are not expected to have one.
        </p>
      </div>
      {isError ? (
        <p role="alert" className="text-sm text-destructive">
          Could not load them.
        </p>
      ) : isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : data.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[32rem] text-sm" data-testid="missing-vouchers">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className={th}>Document</th>
                <th className={th}>Number</th>
                <th className={th}>Date</th>
                <th className={cn(th, 'text-right')}>Amount</th>
              </tr>
            </thead>
            <tbody>
              {data.map((m) => (
                <tr key={`${m.documentType}:${m.documentId}`} className="border-b border-border/60 last:border-0">
                  <td className={td}>{DOCUMENT_LABEL[m.documentType] ?? m.documentType}</td>
                  <td className={td}>{m.number}</td>
                  <td className={td}>{day(m.date)}</td>
                  <td className={cn(td, 'text-right tabular-nums')}>{formatAmount(m.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-emerald-700 dark:text-emerald-300">None: every posted document dated in the books has its voucher.</p>
      )}
    </section>
  );
}

export default LedgerHealthPage;
