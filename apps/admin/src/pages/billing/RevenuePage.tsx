import { useMutation, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { InlineError } from '@/components/ui/InlineError';
import { PageHeader } from '@/components/ui/PageHeader';
import { Skeleton } from '@/components/ui/Skeleton';
import { buttonClass } from '@/components/ui/button';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/api';
import { planLabel } from '@/lib/enterprise-api';
import { lifecycleApi, paise, type RevenueMonth } from '@/lib/lifecycle-api';
import { Link } from 'react-router-dom';
import { inr, overviewApi, type SubscriptionDashboard } from '@/lib/overview-api';

const RANGES = [6, 12, 24] as const;
const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' });

function Bars({ months }: { months: RevenueMonth[] }) {
  const max = Math.max(1, ...months.map((m) => m.collectedPaise));
  return (
    // Decorative: the table below carries the same figures for screen readers.
    <div aria-hidden="true" className="flex h-32 items-end gap-1 rounded-md border border-slate-200 bg-white p-3">
      {months.map((m) => (
        <div key={m.month} className="flex h-full min-w-0 flex-1 flex-col justify-end" title={`${monthLabel(m.month)}: ${paise(m.collectedPaise)}`}>
          <div className="flex flex-col justify-end overflow-hidden rounded-t" style={{ height: `${(m.collectedPaise / max) * 100}%` }}>
            <div className="bg-sky-600" style={{ flexGrow: m.byPlan.PLUS ?? 0, minHeight: m.byPlan.PLUS ? 1 : 0 }} />
            <div className="bg-sky-300" style={{ flexGrow: m.byPlan.PRO ?? 0, minHeight: m.byPlan.PRO ? 1 : 0 }} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Money collected per month, current MRR, and the platform invoice backfill. */
export function RevenuePage() {
  const [months, setMonths] = useState<(typeof RANGES)[number]>(12);
  const [confirming, setConfirming] = useState(false);
  const toast = useToast();
  const revenue = useQuery({ queryKey: ['revenue', months], queryFn: () => lifecycleApi.revenue(months) });
  const dashboard = useQuery({ queryKey: ['overview', 'subscriptions'], queryFn: overviewApi.subscriptions });
  const backfill = useMutation({
    mutationFn: (reason: string) => lifecycleApi.backfillInvoices(reason),
    onSuccess: (r) => {
      setConfirming(false);
      toast.show(`Backfill done: ${r.invoices} invoice${r.invoices === 1 ? '' : 's'} created across ${r.companies} paying compan${r.companies === 1 ? 'y' : 'ies'}.`, 'success');
    },
  });
  const d = revenue.data;
  const sum = (pick: (m: RevenueMonth) => number) => d?.months.reduce((s, m) => s + pick(m), 0) ?? 0;
  const total = sum((m) => m.collectedPaise);

  return (
    <section className="space-y-5">
      <PageHeader
        title="Revenue"
        description="Payments collected per calendar month (UTC), by plan. Cash collected includes GST, which is not revenue; subscription revenue is the price before GST less credit notes or refunds. MRR and ARR are the money actually paid, before GST, spread over the paid period, minus refunds; list price is shown beside them. Complimentary plans are not revenue."
        actions={
          <>
            <label className="text-sm">
              <span className="sr-only">Months</span>
              <select value={months} onChange={(e) => setMonths(Number(e.target.value) as (typeof RANGES)[number])} className="rounded-md border border-slate-300 bg-white px-2 py-1.5">
                {RANGES.map((r) => (
                  <option key={r} value={r}>
                    Last {r} months
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className={buttonClass('secondary', 'sm')} onClick={() => setConfirming(true)}>
              Backfill invoices…
            </button>
          </>
        }
      />
      {revenue.isError ? (
        <InlineError error={revenue.error} onRetry={() => revenue.refetch()} />
      ) : !d ? (
        <Skeleton className="h-48 w-full" />
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {(
              [
                ['MRR (paid)', inr(d.mrrInr)],
                ['ARR (paid)', inr(d.arrInr)],
                ['MRR at list price', d.listPriceMrrInr === undefined ? '–' : inr(d.listPriceMrrInr)],
                ['Paying tenants', d.paidSubscribers.toLocaleString()],
                ['Complimentary', d.complimentary.toLocaleString()],
                [`Collected, ${months} months`, paise(total)],
                [`GST collected, ${months} months`, paise(sum((m) => m.gstPaise))],
                [`Subscription revenue, ${months} months`, paise(sum((m) => m.subscriptionRevenuePaise))],
                [`Refunded, ${months} months`, paise(sum((m) => m.refundedPaise ?? 0))],
                ['Paid, not yet earned', paise(d.fromPayments.notYetEarnedPaise)],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="rounded-md border border-slate-200 bg-white p-3">
                <dt className="text-xs text-slate-500">{label}</dt>
                <dd className="mt-1 text-lg font-semibold tabular-nums text-slate-900">{value}</dd>
              </div>
            ))}
          </dl>
          {!!d.notCountedShops && (
            <p role="note" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              {d.notCountedShops} paid shop{d.notCountedShops === 1 ? '' : 's'} not counted in MRR: their payments were made before paid periods were recorded. Their list price is still in the list-price figure.
            </p>
          )}
          <Bars months={d.months} />
          <p className="text-xs text-slate-500">
            <span className="mr-1 inline-block h-2 w-2 rounded-sm bg-sky-600" aria-hidden="true" />
            {planLabel('PLUS')} <span className="ml-3 mr-1 inline-block h-2 w-2 rounded-sm bg-sky-300" aria-hidden="true" />
            {planLabel('PRO')}. Read {new Date(d.generatedAt).toLocaleString()}.
          </p>
          <div className="overflow-x-auto rounded-md border border-slate-200 bg-white">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Collected per month</caption>
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">Month</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Collected</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">GST</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Credit notes</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Revenue</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">{planLabel('PRO')}</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">{planLabel('PLUS')}</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Paid</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Failed</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Refunded</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {[...d.months].reverse().map((m) => (
                  <tr key={m.month} className="border-t border-slate-100">
                    <th scope="row" className="px-3 py-1.5 font-normal text-slate-700">{monthLabel(m.month)}</th>
                    <td className="px-3 py-1.5 text-right font-medium">{paise(m.collectedPaise)}</td>
                    <td className="px-3 py-1.5 text-right">{paise(m.gstPaise)}</td>
                    <td className="px-3 py-1.5 text-right">{paise(m.creditNotePaise)}</td>
                    <td className="px-3 py-1.5 text-right">{paise(m.subscriptionRevenuePaise)}</td>
                    <td className="px-3 py-1.5 text-right">{paise(m.byPlan.PRO ?? 0)}</td>
                    <td className="px-3 py-1.5 text-right">{paise(m.byPlan.PLUS ?? 0)}</td>
                    <td className="px-3 py-1.5 text-right">{m.paidCount}</td>
                    <td className={`px-3 py-1.5 text-right ${m.failedCount ? 'text-red-700' : ''}`}>{m.failedCount}</td>
                    <td className="px-3 py-1.5 text-right">{m.refundedCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <MovedPanels query={dashboard} />
      {confirming && (
        <ConfirmDialog
          title="Backfill invoices"
          confirmLabel="Run backfill"
          reason={{ required: true, label: 'Reason' }}
          busy={backfill.isPending}
          error={backfill.error ? errorMessage(backfill.error) : null}
          onConfirm={(reason) => backfill.mutate(reason)}
          onCancel={() => setConfirming(false)}
        >
          Creates the missing invoice for every applied payment, across all paying tenants. Existing invoices are not changed, so running it twice creates nothing new. Recorded on the audit trail.
        </ConfirmDialog>
      )}
    </section>
  );
}

/** Renewals, failed payments and lifecycle emails: moved here from the web app's old platform page. */
function MovedPanels({ query }: { query: UseQueryResult<SubscriptionDashboard> }) {
  if (query.isError) return <InlineError error={query.error} onRetry={() => void query.refetch()} />;
  const d = query.data;
  if (!d) return <Skeleton className="h-32 w-full" />;
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <section aria-labelledby="renewals-h" className="rounded-md border border-slate-200 bg-white p-3">
        <h2 id="renewals-h" className="mb-2 text-sm font-medium text-slate-900">Renewals in the next 30 days</h2>
        {!d.upcomingRenewals?.length ? (
          <p className="text-sm text-slate-500">None.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {d.upcomingRenewals.map((r) => (
              <li key={r.companyId} className="flex justify-between gap-2">
                <Link className="truncate underline-offset-2 hover:underline" to={`/tenants/${r.companyId}/billing`}>{r.companyName}</Link>
                <span className="shrink-0 text-slate-500">{planLabel(r.plan)} · {r.renewsAt ? new Date(r.renewsAt).toLocaleDateString() : '–'}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="failed-h" className="rounded-md border border-slate-200 bg-white p-3">
        <h2 id="failed-h" className="mb-2 text-sm font-medium text-slate-900">Failed payments</h2>
        {d.failedPayments.length === 0 ? (
          <p className="text-sm text-slate-500">None.</p>
        ) : (
          <ul className="space-y-1.5 text-sm">
            {d.failedPayments.map((p) => (
              <li key={p.id}>
                <span className="font-medium">{p.companyName}</span> · {paise(p.amountPaise)}
                <span className="block text-xs text-red-700">{p.failureReason ?? 'No reason given'}{p.renewalAttempt ? ` · renewal attempt ${p.renewalAttempt}` : ''} · {new Date(p.createdAt).toLocaleDateString()}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="mail-h" className="rounded-md border border-slate-200 bg-white p-3">
        <h2 id="mail-h" className="mb-2 text-sm font-medium text-slate-900">Lifecycle emails</h2>
        {!d.emailAnalytics?.length ? (
          <p className="text-sm text-slate-500">None sent yet.</p>
        ) : (
          <table className="w-full text-sm">
            <caption className="sr-only">Lifecycle emails sent, opened and clicked</caption>
            <thead className="text-xs text-slate-500">
              <tr>
                <th scope="col" className="text-left font-medium">Email</th>
                <th scope="col" className="text-right font-medium">Sent</th>
                <th scope="col" className="text-right font-medium">Opens</th>
                <th scope="col" className="text-right font-medium">Clicks</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {d.emailAnalytics.map((e) => (
                <tr key={e.templateId} className="border-t border-slate-100">
                  <th scope="row" className="truncate py-0.5 text-left font-normal">{e.templateId.replace(/^platform_/, '').replace(/_/g, ' ')}</th>
                  <td className="text-right">{e.sent}</td>
                  <td className="text-right">{e.opens}</td>
                  <td className="text-right">{e.clicks}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
