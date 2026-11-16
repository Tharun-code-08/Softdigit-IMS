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

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function formatDate(isoDate: string): string {
  const [y, m, d] = isoDate.slice(0, 10).split('-').map(Number);
  return `${d} ${MONTHS[m - 1]?.slice(0, 3)} ${y}`;
}

const BOOKS_LABEL = { NOT_SET_UP: 'Not set up', SETTING_UP: 'Being set up', ACTIVE: 'Active' } as const;

/**
 * Accounting home: where the books stand, the way to set them up, and links to
 * the chart of accounts and fiscal years once they exist.
 */
export function AccountingHomePage() {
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
            <div className="grid gap-3 sm:grid-cols-2">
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
              <Link to="/accounting/journals" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">Journal entries</p>
                <p className="text-sm text-muted-foreground">Manual postings, with approval above a threshold</p>
              </Link>
              <Link to="/accounting/recurring-journals" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">Recurring journals</p>
                <p className="text-sm text-muted-foreground">Rent, provisions and other journals made again on a schedule</p>
              </Link>
              {status.books === 'ACTIVE' ? (
                <Link to="/accounting/opening-invoices" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                  <p className="font-semibold">Opening invoices and bills</p>
                  <p className="text-sm text-muted-foreground">What was owed when the books started, from the previous system</p>
                </Link>
              ) : null}
              {status.books === 'ACTIVE' ? (
                <Link to="/accounting/payment-entries" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                  <p className="font-semibold">Payment entries</p>
                  <p className="text-sm text-muted-foreground">Money received and paid, advances and allocations</p>
                </Link>
              ) : null}
              <Link to="/accounting/payment-terms" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">Payment terms</p>
                <p className="text-sm text-muted-foreground">When invoices and bills fall due</p>
              </Link>
              <Link to="/accounting/modes-of-payment" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">Modes of payment</p>
                <p className="text-sm text-muted-foreground">The account each payment method uses</p>
              </Link>
              <Link to="/accounting/reports/trial-balance" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">Trial balance</p>
                <p className="text-sm text-muted-foreground">Every account's balance; debits equal credits</p>
              </Link>
              <Link to="/accounting/reports/general-ledger" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">General ledger</p>
                <p className="text-sm text-muted-foreground">One account's postings with a running balance</p>
              </Link>
              <Link to="/accounting/reports/custom-statements" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">Custom statements</p>
                <p className="text-sm text-muted-foreground">Statements you lay out yourself: account sums and formulas</p>
              </Link>
              <Link to="/accounting/reports/analysis" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">Financial analysis</p>
                <p className="text-sm text-muted-foreground">Ratios, profitability by shop or cost center, and statements by shop</p>
              </Link>
              <Link to="/accounting/reports/profit-and-loss" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">Profit and loss</p>
                <p className="text-sm text-muted-foreground">Income less expenses, by period and shop</p>
              </Link>
              <Link to="/accounting/reports/balance-sheet" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">Balance sheet</p>
                <p className="text-sm text-muted-foreground">What the company owns and owes</p>
              </Link>
              <Link to="/accounting/reports/cash-flow" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">Cash flow</p>
                <p className="text-sm text-muted-foreground">Where cash and bank balances came from and went</p>
              </Link>
              <Link to="/accounting/collections" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">Statements and payment requests</p>
                <p className="text-sm text-muted-foreground">Email statements; ask customers to pay; charge late fees</p>
              </Link>
              <Link to="/accounting/payment-orders" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">Payment orders</p>
                <p className="text-sm text-muted-foreground">Pay several supplier bills in one go; bank file</p>
              </Link>
              <Link to="/accounting/banking" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">Bank accounts</p>
                <p className="text-sm text-muted-foreground">Bank details per ledger; import statements</p>
              </Link>
              <Link to="/accounting/banking/reconcile" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">Bank reconciliation</p>
                <p className="text-sm text-muted-foreground">Match statements to the books; reconciliation statement</p>
              </Link>
              <Link to="/accounting/banking/rules" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">Bank rules</p>
                <p className="text-sm text-muted-foreground">Record charges and interest as journals, or set lines aside, by their words</p>
              </Link>
              <Link to="/accounting/reports/bank-clearance" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">Bank clearance summary</p>
                <p className="text-sm text-muted-foreground">Postings on a bank account and when the bank cleared them</p>
              </Link>
              <Link to="/accounting/banking/cheques" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">Cheque printing</p>
                <p className="text-sm text-muted-foreground">Lay out each bank's cheque once; print cheques for payments</p>
              </Link>
              <Link to="/accounting/banking/guarantees" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">Bank guarantees</p>
                <p className="text-sm text-muted-foreground">Guarantees given and received; what expires soon</p>
              </Link>
              <Link to="/accounting/exchange-rates" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">Exchange rates</p>
                <p className="text-sm text-muted-foreground">Foreign currency rates by date; stale-rate guard</p>
              </Link>
              <Link to="/accounting/deferred" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">Deferred revenue and expense</p>
                <p className="text-sm text-muted-foreground">Services billed or bought ahead of their period, recognized month by month</p>
              </Link>
              <Link to="/accounting/subscriptions" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">Customer subscriptions</p>
                <p className="text-sm text-muted-foreground">Plans customers pay for every period, invoiced as each period comes</p>
              </Link>
              <Link to="/accounting/invoice-discounting" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">Invoice discounting</p>
                <p className="text-sm text-muted-foreground">Invoices pledged to a bank for an advance, and its repayment</p>
              </Link>
              <Link to="/accounting/shares" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">Share register</p>
                <p className="text-sm text-muted-foreground">Shareholders, what they hold, and every issue, transfer and buy-back</p>
              </Link>
              <Link to="/accounting/assets" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">Fixed assets</p>
                <p className="text-sm text-muted-foreground">The asset register; depreciation posted month by month; sale and scrap</p>
              </Link>
              <Link to="/accounting/reports/income-tax-depreciation" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">Income Tax depreciation</p>
                <p className="text-sm text-muted-foreground">Blocks of assets at their Income Tax rates; a report only</p>
              </Link>
              <Link to="/accounting/budgets" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">Budgets</p>
                <p className="text-sm text-muted-foreground">Expense budgets per cost center and year; stop or warn when journals and bills go over</p>
              </Link>
              <Link to="/accounting/reports/budget-variance" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">Budget variance</p>
                <p className="text-sm text-muted-foreground">Budget against actual, to date and month by month</p>
              </Link>
              <Link to="/accounting/gst" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">GST setup</p>
                <p className="text-sm text-muted-foreground">GSTINs, rates and HSN codes, tax rules</p>
              </Link>
              <Link to="/accounting/tds" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">TDS</p>
                <p className="text-sm text-muted-foreground">Sections, rates and thresholds; lower deduction certificates</p>
              </Link>
              <Link to="/accounting/gst/registers" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">GST registers</p>
                <p className="text-sm text-muted-foreground">Sales and purchase registers with GST; HSN summary</p>
              </Link>
              <Link to="/accounting/tds/report" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">TDS computation</p>
                <p className="text-sm text-muted-foreground">TDS deducted per section and supplier; what is left to pay over</p>
              </Link>
              <Link to="/accounting/reports/aging" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">Aging</p>
                <p className="text-sm text-muted-foreground">Who owes what, and how overdue</p>
              </Link>
              <Link to="/accounting/reports/party-balances" className="rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent">
                <p className="font-semibold">Customer and supplier balances</p>
                <p className="text-sm text-muted-foreground">Opening, charged, settled and closing per party</p>
              </Link>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default AccountingHomePage;
