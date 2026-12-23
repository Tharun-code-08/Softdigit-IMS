import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { useLedgerHealth, useRunLedgerHealth } from '@/hooks/accounting/use-accounting-status';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** The latest ledger health check: whether the books still agree with stock, invoices and bills, and where not. */
export function LedgerHealthCard({ canRun }: { canRun: boolean }) {
  const { data: runs, isLoading, isError } = useLedgerHealth();
  const runNow = useRunLedgerHealth();
  const latest = runs?.[0];

  const onRun = () =>
    runNow.mutate(undefined, {
      onSuccess: (run) => (run.status === 'OK' ? toast.success('The books agree with stock, invoices and bills') : toast.warning('The health check found differences')),
      onError: (error) => toast.error(getApiErrorMessage(error, 'Could not run the health check')),
    });

  return (
    <section className="rounded-xl border border-border bg-card p-4" aria-labelledby="ledger-health-heading" data-testid="ledger-health">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="ledger-health-heading" className="font-semibold">
            Ledger health
          </h2>
          <p className="text-sm text-muted-foreground">
            {isError
              ? 'Could not load the health check.'
              : isLoading
                ? 'Loading…'
                : latest
                  ? `${latest.status === 'OK' ? 'All checks passed' : 'Differences found'} · ${latest.trigger === 'SCHEDULED' ? 'nightly check' : 'run by hand'} ${when(latest.ranAt)}`
                  : 'Not checked yet. It runs every night.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" size="sm" asChild>
            <Link to="/accounting/health">All runs</Link>
          </Button>
          {canRun ? (
            <Button variant="outline" size="sm" onClick={onRun} disabled={runNow.isPending}>
              {runNow.isPending ? 'Checking…' : 'Run now'}
            </Button>
          ) : null}
        </div>
      </div>
      {latest ? (
        <ul className="mt-3 space-y-2">
          {latest.checks.map((check) => (
            <li key={check.key} className="text-sm" data-testid={`health-${check.key}`}>
              <span
                aria-hidden
                className={cn(
                  'mr-2 inline-flex h-4 w-4 items-center justify-center rounded-full text-[11px] font-bold',
                  check.ok ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' : 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300',
                )}
              >
                {check.ok ? '✓' : '!'}
              </span>
              <span className="font-medium">{check.title}</span>
              <span className="sr-only">{check.ok ? ' — passed' : ' — differences found'}</span>
              {!check.ok ? (
                <div className="ml-6 text-muted-foreground">
                  <p>{check.detail}</p>
                  {check.differences.length ? (
                    <div className="overflow-x-auto">
                      <table className="mt-1 text-xs">
                        <thead>
                          <tr className="text-left">
                            <th className="pr-4 font-medium">Where</th>
                            <th className="pr-4 text-right font-medium">Ledger</th>
                            <th className="pr-4 text-right font-medium">Documents</th>
                            <th data-mobile-cell="amount" className="text-right font-medium">Difference</th>
                          </tr>
                        </thead>
                        <tbody>
                          {check.differences.slice(0, 5).map((d) => (
                            <tr key={d.label}>
                              <td className="pr-4">{d.label}</td>
                              <td className="pr-4 text-right tabular-nums">{d.ledger}</td>
                              <td className="pr-4 text-right tabular-nums">{d.documents}</td>
                              <td className="text-right tabular-nums">{d.difference}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

export default LedgerHealthCard;
