import { EmptyState } from '@/components/shared/empty-state';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { useState } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { LoadingSkeleton } from '@/components/shared/loading-skeleton';
import { PageHeader } from '@/components/shared/page-header';
import { QueryErrorLine, QueryState } from '@/components/shared/query-state';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { type BankMatchMethod, type ClearanceStatus, downloadBankClearanceCsv, type ReconPosting, useBankAccounts, useBankClearance } from '@/hooks/accounting/use-banking';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { labelFor } from '@/lib/labels';
import { rowOpenProps } from '@/lib/row-open';
import { day, masked, money } from './banking-format';

const caption = 'block text-xs font-medium text-muted-foreground';
const section = 'space-y-3 rounded-xl border border-border bg-card p-4';
const th = 'py-2 pr-3 font-medium';
const td = 'py-1.5 pr-3';
const STATUSES: { value: ClearanceStatus; label: string }[] = [
  { value: 'ALL', label: 'All postings' },
  { value: 'CLEARED', label: 'Cleared' },
  { value: 'UNCLEARED', label: 'Not cleared' },
];
const METHOD: Record<BankMatchMethod, string> = { AUTO: 'Matched automatically', MANUAL: 'Matched by hand', RULE: 'Matched by a rule', CLEARED: 'Cleared by hand' };
const SOURCE: Record<string, string> = { PAYMENT_RECEIPT: 'Customer receipt', CUSTOMER_REFUND: 'Money back to customer', SUPPLIER_PAYMENT: 'Supplier payment', JOURNAL_ENTRY: 'Journal', PAYMENT_ENTRY: 'Payment entry', PAYROLL_PAYMENT: 'Salary', PAYROLL_ADVANCE: 'Advance to staff', PAYROLL_DUES: 'PF, ESI or tax' };
const sourceLabel = (type: string) => labelFor(SOURCE, type);
const documentLink = (p: ReconPosting) =>
  p.sourceType === 'JOURNAL_ENTRY' ? `/accounting/journals/${p.sourceId}` : p.sourceType === 'PAYMENT_ENTRY' ? `/accounting/payment-entries/${p.sourceId}` : null;

/**
 * Bank clearance summary (accounting roadmap 5.2b, ERPNext's Bank Clearance Summary): a bank account's postings in a
 * period with the document each came from, what it was against, and when and how the bank cleared it.
 */
export function BankClearancePage() {
  const navigate = useNavigate();
  const accountsQuery = useBankAccounts();
  const accounts = accountsQuery.data ?? [];
  const [params, setParams] = useSearchParams();
  const account = accounts.find((a) => a.id === params.get('account')) ?? accounts.find((a) => a.isDefault) ?? accounts[0] ?? null;
  const [filters, setFilters] = useState<{ from: string; to: string; status: ClearanceStatus }>({ from: '', to: '', status: 'ALL' });
  const clearanceQuery = useBankClearance(account?.id ?? null, filters);
  const { data } = clearanceQuery;
  const [downloading, setDownloading] = useState(false);
  const onDownload = async () => {
    if (!account || !data) return;
    setDownloading(true);
    try {
      await downloadBankClearanceCsv(account.id, filters, data.period);
    } catch (e) {
      toast.error(getApiErrorMessage(e, 'Could not download the summary'));
    } finally {
      setDownloading(false);
    }
  };
  return (
    <div className="space-y-6">
      <PageHeader title="Bank clearance summary" description="Postings on a bank account and when the bank cleared them">
        <Button asChild variant="outline">
          <Link to={account ? `/accounting/banking/reconcile?account=${account.id}` : '/accounting/banking/reconcile'}>Bank reconciliation</Link>
        </Button>
      </PageHeader>
      <QueryState query={accountsQuery} what="bank accounts" isEmpty={() => false}>
        {() => !account ? (
        <section className={section}>
          <p className="text-sm text-muted-foreground">
            No bank accounts yet.{' '}
            <Link className="underline underline-offset-2" to="/accounting/banking">
              Add one
            </Link>
            .
          </p>
        </section>
      ) : (
        <>
          <div className="m-filters flex flex-wrap items-end gap-3">
            <label className="m-wide w-full space-y-1 text-sm sm:w-auto">
              <span className={caption}>Bank account</span>
              <ChoiceSelect
                aria-label="Bank account"
                className="w-full sm:w-96"
                search="bank accounts"
                value={account.id}
                onValueChange={(next) => setParams({ account: next }, { replace: true })}
                options={accounts.map((a) => ({ value: a.id, label: `${a.bankName} ${masked(a.accountNumber)} · ${a.glAccount.code} ${a.glAccount.name}` }))}
              />
            </label>
            <label className="space-y-1 text-sm">
              <span className={caption}>From</span>
              <Input aria-label="From" type="date" className="w-44" value={filters.from} onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value }))} />
            </label>
            <label className="space-y-1 text-sm">
              <span className={caption}>To</span>
              <Input aria-label="To" type="date" className="w-44" value={filters.to} onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value }))} />
            </label>
            <label className="space-y-1 text-sm">
              <span className={caption}>Show</span>
              <ChoiceSelect
                aria-label="Show"
                className="w-44"
                value={filters.status}
                onValueChange={(next) => setFilters((f) => ({ ...f, status: next as ClearanceStatus }))}
                options={STATUSES}
              />
            </label>
            <Button variant="outline" onClick={onDownload} disabled={!data || downloading}>
              Download CSV
            </Button>
          </div>
          {clearanceQuery.isError ? (
            <QueryErrorLine error={clearanceQuery.error} what="clearance summary" onRetry={() => void clearanceQuery.refetch()} />
          ) : !data ? (
            <LoadingSkeleton rows={4} cols={5} />
          ) : (
            <section className={section} aria-labelledby="clearance-heading">
              <h2 id="clearance-heading" className="font-semibold">
                {day(data.period.from)} – {day(data.period.to)}
              </h2>
              <div className="m-kpi-grid grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="clearance-totals">
                {[
                  { label: 'Money in, cleared', t: data.totals.clearedIn },
                  { label: 'Money out, cleared', t: data.totals.clearedOut },
                  { label: 'Money in, not cleared', t: data.totals.unclearedIn },
                  { label: 'Money out, not cleared', t: data.totals.unclearedOut },
                ].map(({ label, t }) => (
                  <div key={label} className="rounded-lg border border-border p-3">
                    <p className="text-xs text-muted-foreground">{label}</p>
                    <p className="text-lg font-semibold tabular-nums">{money(t.amount)}</p>
                    <p className="text-xs text-muted-foreground">
                      {t.count} posting{t.count === 1 ? '' : 's'}
                    </p>
                  </div>
                ))}
              </div>
              {data.rows.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[60rem] text-sm" data-testid="clearance-rows">
                    <thead className="border-b border-border text-left text-xs text-muted-foreground">
                      <tr>
                        <th data-mobile-cell="value" className={th}>Date</th>
                        <th data-mobile-cell="title" className={th}>Document</th>
                        <th className={th}>Cheque / UTR</th>
                        <th className={th}>Against</th>
                        <th data-mobile-cell="amount" className={cn(th, 'text-right')}>Money in</th>
                        <th data-mobile-cell="amount" className={cn(th, 'text-right')}>Money out</th>
                        <th className={th}>Cleared on</th>
                        <th className={th}>How</th>
                        <th className={cn(th, 'text-right')}>Days</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.rows.map((r) => {
                        const link = documentLink(r);
                        return (
                          <tr key={r.id} className="border-b border-border/60 last:border-0" {...rowOpenProps(Boolean(r.reference && link) && (() => navigate(link!)))}>
                            <td className={cn(td, 'whitespace-nowrap')}>{day(r.postingDate)}</td>
                            <td className={td}>
                              <span className="font-medium">{sourceLabel(r.sourceType)}</span>{' '}
                              {r.reference ? (
                                link ? (
                                  <Link className="underline-offset-2 hover:underline" to={link}>
                                    {r.reference}
                                  </Link>
                                ) : (
                                  r.reference
                                )
                              ) : null}
                            </td>
                            <td className={cn(td, 'font-mono text-xs')}>{r.outsideReference ?? ''}</td>
                            <td className={cn(td, 'max-w-[16rem] truncate')} title={r.against ?? undefined}>
                              {r.against ?? ''}
                            </td>
                            <td className={cn(td, 'text-right tabular-nums')}>{r.side === 'IN' ? money(r.amount) : ''}</td>
                            <td className={cn(td, 'text-right tabular-nums')}>{r.side === 'OUT' ? money(r.amount) : ''}</td>
                            <td className={cn(td, 'whitespace-nowrap')}>{r.clearedOn ? day(r.clearedOn) : ''}</td>
                            <td className={cn(td, 'text-xs', !r.method && 'text-amber-700 dark:text-amber-300')}>{r.method ? METHOD[r.method] : 'Not cleared'}</td>
                            <td className={cn(td, 'text-right tabular-nums')}>{r.daysToClear ?? ''}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <EmptyState compact title="No postings in this period." />
              )}
              {data.truncated ? <p className="text-xs text-muted-foreground">The first {data.rows.length} postings are shown; narrow the period to see the rest.</p> : null}
            </section>
          )}
        </>
        )}
      </QueryState>
    </div>
  );
}

export default BankClearancePage;
