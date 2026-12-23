import { Link, useSearchParams } from 'react-router-dom';
import { UpgradeRequired, planAllows } from '@/components/FeatureGate';
import CustomerAgingReport from '@/components/reports/CustomerAgingReport';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { useAccountingStatus, type BooksStatus } from '@/hooks/accounting/use-accounting-status';
import { useModuleUsable } from '@/hooks/use-module-config';
import { useShops } from '@/hooks/use-shops';
import { hasPermission } from '@/lib/permissions';
import type { SubscriptionSnapshot } from '@/lib/plans';
import { useAuthStore } from '@/store/authStore';
import { AgingPage } from './accounting/AgingPage';

export type AgingSource = 'books' | 'documents' | 'none' | 'trial-ended' | 'loading' | 'error';

/**
 * Which aging to show (S16): the books' (customers and suppliers, from posted ledger entries) when Accounting is
 * usable, the person may run accounting reports and the books are active; otherwise the receivables aging worked out
 * from invoices and payments, for someone who may view reports. An ended trial refuses either source (as the old
 * pages did); a failed books status is an error, never a silent fallback.
 */
export function agingSource(input: {
  accountingUsable: boolean;
  canReadBooks: boolean;
  books: BooksStatus | undefined;
  booksLoading: boolean;
  booksError?: boolean;
  reportsUsable: boolean;
  canViewReports: boolean;
  accountingPlan?: boolean;
  reportsPlan?: boolean;
}): AgingSource {
  const accountingPlan = input.accountingPlan ?? true;
  const reportsPlan = input.reportsPlan ?? true;
  const booksPossible = input.accountingUsable && input.canReadBooks;
  const documentsPossible = input.reportsUsable && input.canViewReports;
  if (booksPossible && accountingPlan) {
    if (input.booksLoading) return 'loading';
    if (input.booksError) return 'error';
    if (input.books === 'ACTIVE') return 'books';
  }
  if (documentsPossible && reportsPlan) return 'documents';
  if ((booksPossible && !accountingPlan) || (documentsPossible && !reportsPlan)) return 'trial-ended';
  return 'none';
}

/** The documents-based receivables aging, with a shop filter kept in the URL (?shopId=). */
function DocumentsAging({ accountingUsable }: { accountingUsable: boolean }) {
  const [params, setParams] = useSearchParams();
  const { data: shops = [] } = useShops();
  const shopId = params.get('shopId') ?? '';
  return (
    <div className="space-y-4">
      <PageHeader title="Receivables aging" description="What customers owe on open invoices, by how overdue it is, worked out from invoices and payments." />
      <div className="flex flex-wrap items-end gap-3">
        {shops.length > 1 ? (
          <label className="space-y-1 text-sm max-md:w-full">
            <span className="block text-xs font-medium text-muted-foreground">Store</span>
            <select
              aria-label="Store"
              className="h-9 rounded-md border border-input bg-background px-3 text-sm max-md:w-full"
              value={shopId}
              onChange={(e) =>
                setParams(
                  (cur) => {
                    const out = new URLSearchParams(cur);
                    if (e.target.value) out.set('shopId', e.target.value);
                    else out.delete('shopId');
                    return out;
                  },
                  { replace: true },
                )
              }
            >
              <option value="">All stores</option>
              {shops.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.shopName}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <p className="pb-2 text-xs max-md:pb-0 text-muted-foreground" data-testid="aging-documents-note">
          {accountingUsable ? 'Once the books are active, this page shows the aging from the ledger, for customers and suppliers.' : 'With Accounting on, this page shows the aging from the books, for customers and suppliers.'}
        </p>
      </div>
      {/* Re-mounted per store: the report keeps its own filters from its first render. */}
      <CustomerAgingReport key={shopId || 'all'} shopId={shopId || undefined} />
    </div>
  );
}

/** One aging page (S16) at /aging, replacing the accounting aging page and the Reports "Customer aging" tab. */
export function AgingHubPage({ subscription }: { subscription?: SubscriptionSnapshot | null }) {
  const usable = useModuleUsable();
  const user = useAuthStore((s) => s.user);
  const accountingUsable = usable('accounting');
  // The books' aging endpoint needs accounting:report (GET /accounting/reports/aging).
  const canReadBooks = hasPermission(user, 'accounting:report');
  const accountingPlan = planAllows(subscription, 'accounting');
  const status = useAccountingStatus(accountingUsable && canReadBooks && accountingPlan);
  const source = agingSource({
    accountingUsable,
    canReadBooks,
    books: status.data?.books,
    booksLoading: status.isLoading,
    booksError: status.isError,
    reportsUsable: usable('reports'),
    canViewReports: hasPermission(user, 'report:view'),
    accountingPlan,
    reportsPlan: planAllows(subscription, 'reports'),
  });

  if (source === 'loading') return <div className="h-48 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label="Loading aging" />;
  if (source === 'books') return <AgingPage />;
  if (source === 'documents') return <DocumentsAging accountingUsable={accountingUsable} />;
  if (source === 'trial-ended') return <UpgradeRequired trialEnded={Boolean(subscription?.isTrialExpired)} />;
  if (source === 'error') {
    return (
      <div className="space-y-4">
        <PageHeader title="Aging" description="What customers and suppliers owe, by how overdue it is." />
        <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          Could not check the books.{' '}
          <Button size="sm" variant="outline" className="ml-2" onClick={() => void status.refetch()}>
            Try again
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <PageHeader title="Aging" description="What customers and suppliers owe, by how overdue it is." />
      <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
        You can&apos;t see the aging: it needs Accounting (with permission to run accounting reports) or Reports (with permission to view reports). <Link to="/dashboard" className="text-primary hover:underline">Back to your home page</Link>
      </p>
    </div>
  );
}

export default AgingHubPage;
