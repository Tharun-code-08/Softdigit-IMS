import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/empty-state';
import { Wallet } from '@/components/ui/icons';
import { useAccountingStatus } from '@/hooks/accounting/use-accounting-status';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function formatDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]?.slice(0, 3)} ${y}`;
}

/**
 * Accounting home. Until the books are set up and activated it says where
 * they stand: the company's base currency and current fiscal year.
 */
export function AccountingHomePage() {
  const { data: status, isLoading, isError } = useAccountingStatus();

  return (
    <div>
      <PageHeader title="Accounting" description="Chart of accounts, journals, ledgers and financial statements" />

      {isError ? (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          Could not load the accounting status. Refresh to try again.
        </p>
      ) : isLoading || !status ? (
        <div className="h-32 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label="Loading accounting status" />
      ) : (
        <div className="space-y-5">
          <dl className="grid gap-3 sm:grid-cols-3">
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
              <dd className="mt-1 text-lg font-semibold">Not set up</dd>
            </div>
          </dl>

          <EmptyState
            icon={Wallet}
            title="Your books are not set up yet"
            description="Setting up the books comes next: a chart of accounts, fiscal years and periods, then opening balances. Until the books are activated, nothing is posted from your invoices, bills, payments or stock."
          />
        </div>
      )}
    </div>
  );
}

export default AccountingHomePage;
