import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/empty-state';
import { Button } from '@/components/ui/button';
import { Wallet } from '@/components/ui/icons';
import { useAccountingStatus, useSetUpBooks } from '@/hooks/accounting/use-accounting-status';
import { getApiErrorMessage } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { BooksReadiness } from './BooksReadiness';
import { ApprovalLimitsCard } from './ApprovalLimitsCard';
import { LedgerHealthCard } from './LedgerHealthCard';

import { formatDate } from './format-date';

export { formatDate };

const BOOKS_LABEL = { NOT_SET_UP: 'Not set up', SETTING_UP: 'Being set up', ACTIVE: 'Active' } as const;

/**
 * Books setup (apps plan S6, was the Accounting home): where the books stand, the
 * way to set them up, readiness, ledger health and approval limits, and the set-up
 * pages. Everything else is in the Accounting sidebar; the workspace is /accounting.
 */
export function AccountingSetupPage() {
  const { data: status, isLoading, isError } = useAccountingStatus();
  const user = useAuthStore((s) => s.user);
  const canAdminister = hasPermission(user, 'accounting:close');
  const setUp = useSetUpBooks();

  const runSetUp = () =>
    setUp.mutate(undefined, {
      onSuccess: (result) => toast.success(`Books set up: ${result.accounts} accounts, fiscal year ${result.fiscalYear}`),
      onError: (error) => toast.error(getApiErrorMessage(error, 'Could not set up the books')),
    });

  return (
    <div>
      <PageHeader title="Books setup" description="Where the books stand: set-up, readiness, ledger health and approval limits" />

      {isError ? (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          Could not load the accounting status. Refresh to try again.
        </p>
      ) : isLoading || !status ? (
        <div className="h-32 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label="Loading accounting status" />
      ) : (
        <div className="space-y-5">
          <dl className="m-kpi-grid grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-border bg-card p-4">
              <dt className="text-xs font-medium text-muted-foreground">Base currency</dt>
              <dd className="mt-1 text-lg font-semibold" data-testid="accounting-base-currency">{status.baseCurrency}</dd>
            </div>
            <div className="rounded-xl border border-border bg-card p-4">
              <dt className="text-xs font-medium text-muted-foreground">Current fiscal year</dt>
              <dd className="mt-1 text-lg font-semibold" data-testid="accounting-fiscal-year">{status.currentFiscalYear.label}</dd>
              <dd className="text-xs text-muted-foreground">
                {formatDate(status.currentFiscalYear.start)} – {formatDate(status.currentFiscalYear.end)}
              </dd>
            </div>
            <div className="rounded-xl border border-border bg-card p-4">
              <dt className="text-xs font-medium text-muted-foreground">Books</dt>
              <dd className="mt-1 text-lg font-semibold" data-testid="accounting-books-status">{BOOKS_LABEL[status.books]}</dd>
              {status.books === 'ACTIVE' && status.booksStartDate ? (
                <dd className="text-xs text-muted-foreground">Since {formatDate(status.booksStartDate)}</dd>
              ) : null}
            </div>
          </dl>

          {status.books === 'SETTING_UP' ? <BooksReadiness canAdminister={canAdminister} /> : null}
          {status.books === 'ACTIVE' ? <LedgerHealthCard canRun={canAdminister} /> : null}
          {status.books === 'ACTIVE' ? <ApprovalLimitsCard status={status} canEdit={canAdminister} /> : null}

          {status.books === 'NOT_SET_UP' ? (
            <EmptyState
              icon={Wallet}
              title="Your books are not set up yet"
              description="Setting up creates a standard Indian chart of accounts (GST, TDS and stock accounts), the current fiscal year with monthly periods, and a cost center for each shop. Nothing is posted from your invoices, bills, payments or stock until the books are activated."
              action={
                canAdminister ? (
                  <Button onClick={runSetUp} disabled={setUp.isPending}>
                    {setUp.isPending ? 'Setting up…' : 'Set up books'}
                  </Button>
                ) : (
                  <p className="text-sm text-muted-foreground">Ask an owner, admin or accountant to set up the books.</p>
                )
              }
            />
          ) : (
            <div className="m-kpi-grid grid gap-3 sm:grid-cols-2">
              <Link to="/accounting/chart" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">Chart of accounts</p>
                <p className="text-sm text-muted-foreground">{status.counts.accounts} accounts</p>
              </Link>
              <Link to="/accounting/fiscal-years" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">Fiscal years and periods</p>
                <p className="text-sm text-muted-foreground">
                  {status.counts.fiscalYears} fiscal {status.counts.fiscalYears === 1 ? 'year' : 'years'}
                </p>
              </Link>
              {status.books === 'SETTING_UP' ? (
                <Link to="/accounting/opening-balances" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                  <p className="font-semibold">Opening balances</p>
                  <p className="text-sm text-muted-foreground">Stock, customers and suppliers, proposed from your documents</p>
                </Link>
              ) : null}
              {status.books === 'ACTIVE' ? (
                <Link to="/accounting/opening-invoices" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                  <p className="font-semibold">Opening invoices and bills</p>
                  <p className="text-sm text-muted-foreground">What was owed when the books started, from the previous system</p>
                </Link>
              ) : null}
              <Link to="/compliance/gst" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">GST setup</p>
                <p className="text-sm text-muted-foreground">GSTINs, rates and HSN codes, tax rules</p>
              </Link>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default AccountingSetupPage;
