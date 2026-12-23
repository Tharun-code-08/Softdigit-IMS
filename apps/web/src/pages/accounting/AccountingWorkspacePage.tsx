import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import type { ReactNode } from 'react';
import { api } from '@/api/client';
import { DocumentLink } from '@/components/documents/DocumentLink';
import { Amount } from '@/components/shared/amount';
import { FormErrorBanner } from '@/components/shared/form-error-banner';
import { PageHeader } from '@/components/shared/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useAccountingStatus } from '@/hooks/accounting/use-accounting-status';
import { useModuleUsable } from '@/hooks/use-module-config';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatMoney } from '@/lib/format-money';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { formatDate } from './format-date';
import { apiData } from '@/lib/api-data';

/**
 * Accounting workspace (apps plan S6) at /accounting: money owed to and by the
 * company, cash and profit when the books are active, quick actions and the most
 * overdue documents. Works with the accounting module off (billing figures only).
 */

export type OverdueItem = { id: string; number: string; partyName: string; dueDate: string; daysOverdue: number; open: string };
export type Side = { open: string; openCount: number; overdue: string; overdueCount: number; dueIn7Days: string; dueIn7DaysCount: number; settledThisMonth: string | null; mostOverdue: OverdueItem[] };
export type FinanceOverview = {
  asOf: string;
  receivables: Side | null;
  payables: Side | null;
  books: { cashAndBank: string; incomeMonthToDate: string; expenseMonthToDate: string; profitMonthToDate: string } | null;
  /** What the stock on hand is worth at cost; null without report:view. Inventory pages show quantities only. */
  stockValue: string | null;
};

const body = <T,>(res: { data: unknown }) => apiData<T>(res);
export const money = (v: string) => formatMoney(Math.round(Number(v)));

/** The main areas of accounting, one click from the hub. GST and TDS are not among them: they open from the Compliance app. */
const SECTIONS: { label: string; hint: string; to: string }[] = [
  { label: 'Ledger', hint: 'Journals, chart of accounts, general ledger', to: '/accounting/reports/general-ledger' },
  { label: 'Receivables', hint: 'What customers owe, by how overdue', to: '/aging' },
  { label: 'Payables', hint: 'What you owe suppliers, by how overdue', to: '/aging?side=PAYABLE' },
  { label: 'Cash and bank', hint: 'Bank accounts, statements and reconciliation', to: '/accounting/banking' },
  { label: 'Reports', hint: 'Profit and loss, balance sheet, trial balance', to: '/accounting/reports/profit-and-loss' },
  { label: 'Setup', hint: 'Books setup, readiness and ledger health', to: '/accounting/setup' },
];

function Kpi({ label, value, detail, testId, tone }: { label: string; value: ReactNode; detail?: ReactNode; testId: string; tone?: 'warn' }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4" data-testid={testId}>
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className={`mt-1 text-xl font-semibold tabular-nums ${tone === 'warn' ? 'text-amber-700 dark:text-amber-300' : ''}`}>{value}</p>
      {detail ? <div className="text-xs text-muted-foreground">{detail}</div> : null}
    </div>
  );
}

function OverdueList({ title, items, empty, to, sourceType }: { title: string; items: OverdueItem[]; empty: string; to: string; sourceType: string }) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between pb-2">
        <CardTitle className="text-base">{title}</CardTitle>
        <Link to={to} className="inline-flex min-h-6 items-center text-sm text-primary underline-offset-4 hover:underline">View all</Link>
      </CardHeader>
      <CardContent className="p-0">
        {items.length === 0 ? (
          <p className="px-6 pb-4 text-sm text-muted-foreground">{empty}</p>
        ) : (
          <ul className="divide-y text-sm" aria-label={title}>
            {items.map((d) => (
              <li key={d.id} className="flex items-center gap-3 px-6 py-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{d.partyName}</div>
                  <div className="text-xs text-muted-foreground"><DocumentLink sourceType={sourceType} sourceId={d.id}>{d.number}</DocumentLink> · due {formatDate(d.dueDate)} · {d.daysOverdue} {d.daysOverdue === 1 ? 'day' : 'days'} late</div>
                </div>
                <div className="shrink-0 tabular-nums">{money(d.open)}</div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

export function AccountingWorkspacePage() {
  const usable = useModuleUsable();
  const user = useAuthStore((s) => s.user);
  const accountingOn = usable('accounting');
  const overview = useQuery({ queryKey: ['finance', 'overview'], queryFn: async () => body<FinanceOverview>(await api.get('/finance/overview')), retry: false });
  const { data: status } = useAccountingStatus(accountingOn);
  const data = overview.data;
  const r = data?.receivables;
  const p = data?.payables;
  const books = data?.books;
  const booksActive = status?.books === 'ACTIVE';

  const actions = [
    usable('invoices') ? { label: 'New invoice', to: '/invoices/new' } : null,
    usable('payments') ? { label: 'Record receipt', to: '/payments/new' } : null,
    usable('supplier-bills') ? { label: 'New bill', to: '/supplier-bills' } : null,
    usable('supplier-payments') ? { label: 'Pay supplier', to: '/supplier-payments' } : null,
    accountingOn && booksActive && hasPermission(user, 'accounting:post') ? { label: 'Journal entry', to: '/accounting/journals/new' } : null,
  ].filter((a): a is { label: string; to: string } => a !== null);

  return (
    <div>
      <PageHeader title="Accounting" description={data ? `Money owed to and by the company, as of ${formatDate(data.asOf)}` : 'Money owed to and by the company'} />
      {overview.isError ? <FormErrorBanner className="mb-4" message={getApiErrorMessage(overview.error, 'Could not load the figures.')} onRetry={() => void overview.refetch()} /> : null}
      {accountingOn && status && status.books !== 'ACTIVE' ? (
        <Card className="mb-4 border-sky-300 bg-sky-50 dark:border-sky-500/30 dark:bg-sky-950/30" data-testid="books-not-active">
          <CardContent className="flex flex-wrap items-center gap-2 py-3 text-sm">
            <span>{status.books === 'NOT_SET_UP' ? 'The books are not set up yet, so there are no ledger figures.' : 'The books are being set up; ledger figures appear once they are active.'}</span>
            <Link to="/accounting/setup" className="inline-flex min-h-6 items-center font-medium text-primary underline-offset-4 hover:underline">Go to books setup</Link>
          </CardContent>
        </Card>
      ) : null}
      {actions.length ? (
        <div className="m-chip-row mb-4 flex gap-2 max-md:mb-3! max-md:[&>a]:flex max-md:[&>a]:items-center md:flex-wrap" aria-label="Quick actions" role="group">
          {actions.map((a) => (
            <Link key={a.label} to={a.to} className="rounded-md border border-border bg-card px-3 py-2 text-sm font-medium hover:bg-accent">
              {a.label}
            </Link>
          ))}
        </div>
      ) : null}
      {overview.isLoading ? <div className="h-28 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label="Loading figures" /> : null}
      {data ? (
        <div className="space-y-4">
          <div className="m-kpi-grid grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {r ? <Kpi testId="kpi-receivable" label="Customers owe" value={money(r.open)} detail={`${r.openCount} open · ${money(r.dueIn7Days)} due in 7 days`} /> : null}
            {r ? <Kpi testId="kpi-receivable-overdue" label="Overdue from customers" value={money(r.overdue)} detail={`${r.overdueCount} ${r.overdueCount === 1 ? 'invoice' : 'invoices'}`} tone={Number(r.overdue) > 0 ? 'warn' : undefined} /> : null}
            {p ? <Kpi testId="kpi-payable" label="You owe suppliers" value={money(p.open)} detail={`${p.openCount} open · ${money(p.dueIn7Days)} due in 7 days`} /> : null}
            {p ? <Kpi testId="kpi-payable-overdue" label="Overdue to suppliers" value={money(p.overdue)} detail={`${p.overdueCount} ${p.overdueCount === 1 ? 'bill' : 'bills'}`} tone={Number(p.overdue) > 0 ? 'warn' : undefined} /> : null}
            {r?.settledThisMonth != null ? <Kpi testId="kpi-collected" label="Collected this month" value={money(r.settledThisMonth)} /> : null}
            {p?.settledThisMonth != null ? <Kpi testId="kpi-paid" label="Paid this month" value={money(p.settledThisMonth)} /> : null}
            {books ? <Kpi testId="kpi-cash" label="Cash and bank" value={money(books.cashAndBank)} /> : null}
            {books ? <Kpi testId="kpi-profit" label="Profit this month" value={<Amount value={Number(books.profitMonthToDate)} signed />} detail={`Income ${money(books.incomeMonthToDate)} · expenses ${money(books.expenseMonthToDate)}`} /> : null}
            {data.stockValue != null ? (
              <Kpi
                testId="kpi-stock-value"
                label="Stock value"
                value={money(data.stockValue)}
                detail={<>At cost, for the shops you can see · <Link to="/reports?tab=shop-summary" className="text-primary underline-offset-4 hover:underline">Open report</Link></>}
              />
            ) : null}
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            {r ? <OverdueList title="Most overdue from customers" items={r.mostOverdue} empty="No customer invoice is overdue." to={accountingOn ? '/aging' : '/invoices'} sourceType="INVOICE" /> : null}
            {p ? <OverdueList title="Most overdue to suppliers" items={p.mostOverdue} empty="No supplier bill is overdue." to={accountingOn ? '/aging?side=PAYABLE' : '/supplier-bills'} sourceType="SUPPLIER_BILL" /> : null}
          </div>
          {!r && !p && !books && data.stockValue == null ? <p className="text-sm text-muted-foreground">Billing and the books are switched off for your company.</p> : null}
        </div>
      ) : null}
      {accountingOn ? (
        <nav aria-label="Sections" className="mt-6">
          <h2 className="mb-2 text-sm font-semibold">Sections</h2>
          <ul className="m-kpi-grid grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {SECTIONS.map((section) => (
              <li key={section.label}>
                <Link to={section.to} className="block h-full rounded-xl border border-border bg-card p-4 hover:bg-accent">
                  <span className="block text-sm font-medium">{section.label}</span>
                  <span className="block text-xs text-muted-foreground">{section.hint}</span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
    </div>
  );
}

export default AccountingWorkspacePage;
