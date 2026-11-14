import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { useCreateFiscalYear, useFiscalYears, useSetPeriodStatus } from '@/hooks/accounting/use-accounting-status';
import { getApiErrorMessage } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { formatDate } from './AccountingHomePage';

const STATUS_LABEL = { OPEN: 'Open', LOCKED: 'Locked', CLOSED: 'Closed' } as const;
const STATUS_CLASS = {
  OPEN: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300',
  LOCKED: 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300',
  CLOSED: 'bg-slate-100 text-slate-600 dark:bg-muted dark:text-slate-400',
} as const;

/** Fiscal years with their monthly periods. Locking a period stops postings dated in it. */
export function FiscalYearsPage() {
  const { data: years, isLoading, isError } = useFiscalYears();
  const user = useAuthStore((s) => s.user);
  const canAdminister = hasPermission(user, 'accounting:close');
  const addYear = useCreateFiscalYear();
  const setStatus = useSetPeriodStatus();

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
          {[...years].reverse().map((year) => (
            <section key={year.id} className="rounded-xl border border-border bg-card">
              <header className="flex items-baseline justify-between border-b border-border px-4 py-3">
                <h2 className="font-semibold">Fiscal year {year.label}</h2>
                <p className="text-xs text-muted-foreground">
                  {formatDate(year.startDate)} – {formatDate(year.endDate)}
                </p>
              </header>
              <ul className="grid gap-2 p-4 sm:grid-cols-3 lg:grid-cols-4">
                {year.periods.map((period) => (
                  <li key={period.id} className="flex items-center justify-between rounded-lg border border-border/70 px-3 py-2">
                    <div>
                      <p className="text-sm font-medium">{period.name}</p>
                      <span className={`rounded px-1.5 text-xs ${STATUS_CLASS[period.status]}`}>{STATUS_LABEL[period.status]}</span>
                    </div>
                    {canAdminister && period.status !== 'CLOSED' ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={setStatus.isPending}
                        onClick={() => toggle(period.id, period.name, period.status === 'OPEN' ? 'LOCKED' : 'OPEN')}
                      >
                        {period.status === 'OPEN' ? 'Lock' : 'Reopen'}
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

export default FiscalYearsPage;
