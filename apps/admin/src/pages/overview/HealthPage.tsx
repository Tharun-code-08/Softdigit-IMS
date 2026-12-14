import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import clsx from 'clsx';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { InlineError } from '@/components/ui/InlineError';
import { PageHeader } from '@/components/ui/PageHeader';
import { Skeleton } from '@/components/ui/Skeleton';
import { ago, overviewApi, type HealthFilter, type SignupFunnel } from '@/lib/overview-api';

const TABS: { key: HealthFilter; label: string }[] = [
  { key: 'at_risk', label: 'At risk' },
  { key: 'engaged', label: 'Engaged' },
  { key: 'trial', label: 'On trial' },
];

/**
 * Shop health from the daily health check (one snapshot per shop per day): which shops are at risk, engaged or on
 * trial, each with its reason, and where new sign-ups stop. Read-only.
 */
export function HealthPage() {
  const [filter, setFilter] = useState<HealthFilter>('at_risk');
  const list = useQuery({ queryKey: ['health', filter], queryFn: () => overviewApi.shopHealth(filter) });
  const funnel = useQuery({ queryKey: ['health', 'funnel'], queryFn: () => overviewApi.funnel(8) });
  const d = list.data;

  return (
    <section className="space-y-5">
      <PageHeader
        title="Shop health"
        description="From the daily health check. At risk: no sign-in for 14 days or more. Engaged: 4 or more sign-ins in 30 days, or 3 or more features used. Each shop says why."
      />
      <div role="tablist" aria-label="Health" className="inline-flex rounded-md border border-slate-300 p-0.5 text-sm">
        {TABS.map((t) => (
          <button
            key={t.key}
            role="tab"
            type="button"
            aria-selected={filter === t.key}
            onClick={() => setFilter(t.key)}
            className={clsx('rounded px-3 py-1', filter === t.key ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100')}
          >
            {t.label}
            {d && <span className="ml-1 tabular-nums opacity-80">({d.counts[t.key]})</span>}
          </button>
        ))}
      </div>
      {list.isError ? (
        <InlineError error={list.error} onRetry={() => void list.refetch()} />
      ) : !d ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <>
          {!d.lastSnapshotAt ? (
            <p role="note" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              The daily health check has not run in the last 3 days, so this list is empty or out of date.
            </p>
          ) : (
            <p className="text-xs text-slate-500">Health check of {d.lastSnapshotAt}.</p>
          )}
          {d.rows.length === 0 ? (
            <p className="text-sm text-slate-600">No shops here.</p>
          ) : (
            <div className="overflow-x-auto rounded-md border border-slate-200 bg-white">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">Shops {TABS.find((t) => t.key === filter)?.label.toLowerCase()}</caption>
                <thead className="bg-slate-50 text-xs text-slate-500">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">Shop</th>
                    <th scope="col" className="px-3 py-2 font-medium">Reason</th>
                    <th scope="col" className="px-3 py-2 font-medium">Last sign-in</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">{filter === 'trial' ? 'Set up' : 'Features used'}</th>
                  </tr>
                </thead>
                <tbody>
                  {d.rows.map((r) => (
                    <tr key={r.companyId} className="border-t border-slate-100">
                      <th scope="row" className="px-3 py-1.5 font-normal">
                        <Link className="font-medium text-slate-900 underline-offset-2 hover:underline" to={`/tenants/${r.companyId}`}>
                          {r.companyName}
                        </Link>
                      </th>
                      <td className="px-3 py-1.5 text-slate-700">{r.reason}</td>
                      <td className="px-3 py-1.5 text-slate-700">{ago(r.lastSignInAt)}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{filter === 'trial' ? `${r.trialProgressPct}%` : r.featuresUsed.length}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      <Funnel query={funnel} />
    </section>
  );
}

function Funnel({ query }: { query: UseQueryResult<SignupFunnel> }) {
  return (
    <section aria-labelledby="funnel-h" className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <div>
        <h2 id="funnel-h" className="font-medium text-slate-900">
          Sign-up funnel
        </h2>
        <p className="text-xs text-slate-500">Shops by week they signed up (UTC, weeks start Monday) and how far they got. Source and business size are totals from the optional sign-up survey.</p>
      </div>
      {query.isError ? (
        <InlineError error={query.error} onRetry={() => void query.refetch()} />
      ) : !query.data ? (
        <Skeleton className="h-32 w-full" />
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Sign-up funnel by week</caption>
              <thead className="text-xs text-slate-500">
                <tr>
                  <th scope="col" className="py-1 font-medium">Week of</th>
                  {['Signed up', 'Finished onboarding', 'Added a product', 'Moved stock', 'Paid'].map((h) => (
                    <th key={h} scope="col" className="py-1 text-right font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {[...query.data.weeks].reverse().map((w) => (
                  <tr key={w.week} className="border-t border-slate-100">
                    <th scope="row" className="py-1 font-normal text-slate-700">
                      {w.week}
                    </th>
                    <td className="py-1 text-right font-medium">{w.signedUp}</td>
                    <Step n={w.onboarded} of={w.signedUp} />
                    <Step n={w.addedProduct} of={w.signedUp} />
                    <Step n={w.movedStock} of={w.signedUp} />
                    <Step n={w.paid} of={w.signedUp} />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Totals title="Where they heard of us" rows={query.data.sources} />
            <Totals title="Business size" rows={query.data.businessSizes} />
          </div>
        </>
      )}
    </section>
  );
}

function Step({ n, of }: { n: number; of: number }) {
  return (
    <td className="py-1 text-right">
      {n}
      {of > 0 && <span className="ml-1 text-xs text-slate-500">({Math.round((100 * n) / of)}%)</span>}
    </td>
  );
}

function Totals({ title, rows }: { title: string; rows: { value: string; count: number }[] }) {
  return (
    <div>
      <h3 className="mb-1 text-sm font-medium text-slate-800">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-xs text-slate-500">No answers yet.</p>
      ) : (
        <ul className="space-y-0.5 text-sm">
          {rows.map((r) => (
            <li key={r.value} className="flex justify-between">
              <span className="text-slate-700">{r.value}</span>
              <span className="tabular-nums">{r.count}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
