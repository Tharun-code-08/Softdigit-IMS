import { BarChart } from '@/components/ui/BarChart';
import { formatDay, formatRupees, formatTime } from '@/lib/format';
import { useState, type ReactNode } from 'react';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { InlineError } from '@/components/ui/InlineError';
import { PageHeader } from '@/components/ui/PageHeader';
import { Skeleton } from '@/components/ui/Skeleton';
import { buttonClass } from '@/components/ui/button';
import { OVERVIEW_RANGES, overviewApi, inr, usd, type OverviewRange } from '@/lib/overview-api';
import { supportApi } from '@/lib/support-api';
import { TodayList } from './TodayList';
import { Trend } from './Trend';

/** Counts refresh every minute while the tab is visible; health is read on demand because each view is audited. */
const REFRESH_MS = 60_000;
/** Matches the support inbox: three missed 5-minute sweeps. */
const SWEEP_STALE_MS = 15 * 60_000;

/**
 * The Control Center's landing page. Every card loads on its own and shows its own error, so one failing source never
 * blanks the page. Each card names its source, its time range, when it was read, and links to the full list.
 * Figures follow docs/platform-admin/metrics.md.
 */
export function OverviewPage() {
  const [days, setDays] = useState<OverviewRange>(30);
  const revenue = useQuery({ queryKey: ['overview', 'subscriptions'], queryFn: overviewApi.subscriptions, refetchInterval: REFRESH_MS });
  const tenants = useQuery({ queryKey: ['overview', 'tenants', days], queryFn: () => overviewApi.tenants(days), refetchInterval: REFRESH_MS });
  const ai = useQuery({ queryKey: ['overview', 'ai', days], queryFn: () => overviewApi.aiUsage(days), refetchInterval: REFRESH_MS });
  const support = useQuery({ queryKey: ['support', 'counts'], queryFn: supportApi.counts, refetchInterval: REFRESH_MS });
  const health = useQuery({ queryKey: ['overview', 'health'], queryFn: overviewApi.health, staleTime: 5 * 60_000 });
  const today = useQuery({ queryKey: ['overview', 'today'], queryFn: overviewApi.today, refetchInterval: REFRESH_MS });
  const trends = useQuery({ queryKey: ['overview', 'trends', days], queryFn: () => overviewApi.trends(days), staleTime: 5 * 60_000 });
  const sweepAt = support.data?.sweepLastRunAt ? new Date(support.data.sweepLastRunAt).getTime() : null;
  const sweepStale = support.isSuccess && (sweepAt === null || Date.now() - sweepAt > SWEEP_STALE_MS);

  return (
    <section className="space-y-5">
      <PageHeader
        title="Overview"
        description="The platform at a glance. Each card says where its figures come from and when they were read."
        actions={
          <div role="group" aria-label="Time range" className="inline-flex rounded-md border border-slate-300 p-0.5 text-sm">
            {OVERVIEW_RANGES.map((r) => (
              <button
                key={r}
                type="button"
                aria-pressed={days === r}
                onClick={() => setDays(r)}
                className={clsx('rounded px-3 py-1', days === r ? 'bg-primary text-primary-foreground' : 'text-slate-700 hover:bg-slate-100')}
              >
                {r} days
              </button>
            ))}
          </div>
        }
      />

      <Card title="Today" source="Trials, renewals, payments, leads, number requests, support and shop health" range="Needs attention now" query={today} link={{ to: '/health', label: 'Shop health' }}>
        {(d) => (
          <>
            {/* Without the sweep, overdue chats are not flagged, so an empty list would mislead. */}
            {sweepStale && <p className="mb-3 text-xs font-medium text-amber-800">The support sweep has not run in the last 15 minutes.</p>}
            <TodayList data={d} />
          </>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <Card title="Revenue" source="Payments received" range="Now (paid plans)" query={revenue} link={{ to: '/revenue', label: 'Revenue' }}>
          {(d) => (
            <>
              <Figures
                items={[
                  ['MRR', inr(d.kpis.mrrInr), 'Money actually paid, before GST, spread over the paid period, minus refunds'],
                  ['ARR', inr(d.kpis.arrInr)],
                  ...(d.kpis.listPriceMrrInr !== undefined ? [['MRR at list price', inr(d.kpis.listPriceMrrInr), "Each shop's own price list; agreed Enterprise price; complimentary at 0"] as [string, string, string]] : []),
                  ['Paid tenants', d.kpis.paidSubscribers, d.kpis.complimentary ? `Plus ${d.kpis.complimentary} complimentary, not counted` : undefined],
                  ['Expired (churn)', d.kpis.churnExpired],
                ]}
              />
              {!!d.kpis.notCountedShops && (
                <p className="mt-3 text-xs font-medium text-amber-800">
                  {d.kpis.notCountedShops} paid shop{d.kpis.notCountedShops === 1 ? '' : 's'} not counted: paid before paid periods were recorded.
                </p>
              )}
              <p className="mt-3 text-xs text-slate-500">
                {d.failedPayments.length === 0 ? 'No failed payments.' : `${d.failedPayments.length} recent failed payment${d.failedPayments.length === 1 ? '' : 's'}.`}
              </p>
              <Trend label="Payments received" query={trends} value={(x) => x.collectedPaise / 100} format={(n) => formatRupees(n, 0)} total empty="No payments received in this period." />
            </>
          )}
        </Card>

        <Card title="Tenants" source="Companies and sign-ins" range={`Last ${days} days`} query={tenants} link={{ to: '/tenants', label: 'All tenants' }}>
          {(d) => (
            <>
              <Figures
                items={[
                  ['Active', d.active, 'Signed in within 30 days, not suspended'],
                  ['Dormant', d.dormant, 'No sign-in for 30 days'],
                  ['Suspended', d.suspended, 'By SoftDigit, or deleted: no one can sign in'],
                  ...(d.billingSuspended !== undefined ? [['Billing stopped', d.billingSuspended, 'Read-only until paid'] as [string, number, string]] : []),
                  ['New', d.newInRange, `Created in the last ${d.rangeDays} days`],
                ]}
              />
              <p className="mt-3 text-xs text-slate-500">
                {d.trials.running} trial{d.trials.running === 1 ? '' : 's'} running, {d.trials.endingIn7Days} ending within 7 days. Trial conversion:{' '}
                {d.conversion.rate === null ? `not enough data (${d.conversion.ended} ended, 5 needed)` : `${d.conversion.rate}% (${d.conversion.converted} of ${d.conversion.ended})`}.
              </p>
              <Trend label="Shops that signed in" query={trends} value={(x) => x.signedInShops} format={(n) => n.toLocaleString('en-IN')} empty="No sign-ins in this period." />
              <Trend label="New shops" query={trends} value={(x) => x.newShops} format={(n) => n.toLocaleString('en-IN')} total empty="No new shops in this period." />
            </>
          )}
        </Card>

        <Card title="AI cost" source="AI usage log, estimated" range={`Last ${days} days (UTC days)`} query={ai} link={{ to: '/ai', label: 'AI Command Center' }}>
          {(d) => {
            const by = (p: 'ASSISTANT' | 'SUPPORT' | 'WHATSAPP') => d.byPurpose.find((x) => x.purpose === p)?.costMicros ?? 0;
            return (
              <>
                <Figures
                  items={[
                    ['Total', usd(d.totals.costMicros)],
                    ['Assistant', usd(by('ASSISTANT') + by('WHATSAPP'))],
                    ['Support bot', usd(by('SUPPORT'))],
                    ['Calls', d.totals.calls.toLocaleString()],
                  ]}
                />
                <DailyBars daily={d.daily} />
                {d.topCompanies[0] && (
                  <p className="mt-2 text-xs text-slate-500">
                    Highest:{' '}
                    <Link className="underline" to={`/tenants/${d.topCompanies[0].companyId}`}>
                      {d.topCompanies[0].companyName ?? 'Unknown company'}
                    </Link>{' '}
                    ({usd(d.topCompanies[0].costMicros)})
                  </p>
                )}
              </>
            );
          }}
        </Card>

        <Card title="Support" source="Support inbox" range="Now" query={support} link={{ to: '/support', label: 'Open the inbox' }}>
          {(d) => (
            <Figures
              items={[
                ['Needs attention', d.queues.attention],
                ['Overdue', d.overdue],
                ['Unassigned', d.queues.unassigned],
                ['Bot handling', d.queues.bot],
              ]}
            />
          )}
        </Card>

        <Card title="Health" source="Platform health snapshot" range="Now" query={health} manual link={{ to: '/operations', label: 'System health' }}>
          {(d) => {
            const disk = d.disk.filter((x) => x.freePct >= 0).sort((a, b) => a.freePct - b.freePct)[0];
            return (
              <Figures
                items={[
                  ['Database', `${d.database.usagePct}%`, 'Of the configured size limit'],
                  ['Lowest free disk', disk ? `${disk.freePct}%` : 'Unknown'],
                  ['CPU load', `${d.cpuLoadPct}%`],
                  ['HTTP 5xx (5 min)', d.httpErrorsDelta5m],
                ]}
              />
            );
          }}
        </Card>

        <Card title="Queues" source="Platform health snapshot (BullMQ)" range="Jobs held now" query={health} manual link={{ to: '/operations/queues', label: 'Queues and jobs' }}>
          {(d) => {
            const rows = Object.entries(d.queues).sort(([, a], [, b]) => b.failed + b.waiting - (a.failed + a.waiting));
            if (rows.length === 0) return <p className="text-sm text-slate-500">No queues reported.</p>;
            return (
              <table className="data-table data-table-compact">
                <caption className="sr-only">Queue job counts</caption>
                <thead>
                  <tr className="text-left text-xs text-slate-500">
                    <th className="py-1 font-medium">Queue</th>
                    <th className="py-1 text-right font-medium">Waiting</th>
                    <th className="py-1 text-right font-medium">Active</th>
                    <th className="py-1 text-right font-medium">Failed</th>
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {rows.slice(0, 6).map(([name, q]) => (
                    <tr key={name} className="border-t border-slate-100">
                      <td className="py-1">{name}</td>
                      <td className="py-1 text-right">{q.waiting}</td>
                      <td className="py-1 text-right">{q.active}</td>
                      <td className={clsx('py-1 text-right', q.failed > 0 && 'font-medium text-red-700')}>{q.failed}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            );
          }}
        </Card>
      </div>
      <p className="text-xs text-slate-500">
        Failed counts are the jobs BullMQ still holds, not a 24-hour rate. Health is read when the page opens or on refresh, and each read is recorded on the audit trail.
      </p>
    </section>
  );
}

function Card<T>({
  title,
  source,
  range,
  query,
  link,
  manual,
  children,
}: {
  title: string;
  source: string;
  range: string;
  query: UseQueryResult<T>;
  link?: { to: string; label: string };
  /** No automatic refresh: show a refresh button instead. */
  manual?: boolean;
  children: (data: T) => ReactNode;
}) {
  const headingId = `card-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  const updated = query.dataUpdatedAt ? formatTime(query.dataUpdatedAt) : null;
  return (
    <article aria-labelledby={headingId} className="flex flex-col card p-4">
      <header className="mb-3 flex items-start justify-between gap-2">
        <div>
          <h2 id={headingId} className="font-medium text-slate-900">
            {title}
          </h2>
          <p className="text-xs text-slate-500">
            {source} · {range}
          </p>
        </div>
        {manual && (
          <button type="button" className={buttonClass('ghost', 'sm')} onClick={() => void query.refetch()} disabled={query.isFetching} aria-label={`Refresh ${title.toLowerCase()}`}>
            {query.isFetching ? 'Refreshing…' : 'Refresh'}
          </button>
        )}
      </header>
      <div className="flex-1">
        {query.isPending ? (
          <div className="space-y-2" aria-label={`Loading ${title.toLowerCase()}`}>
            <Skeleton className="h-6 w-1/2" />
            <Skeleton className="h-6 w-2/3" />
          </div>
        ) : query.isError ? (
          <InlineError error={query.error} onRetry={() => void query.refetch()} />
        ) : (
          children(query.data as T)
        )}
      </div>
      <footer className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2 text-xs text-slate-500">
        <span>{updated ? `Updated ${updated}` : ' '}</span>
        {link && (
          <Link to={link.to} className="font-medium text-slate-700 underline-offset-2 hover:underline">
            {link.label}
          </Link>
        )}
      </footer>
    </article>
  );
}

function Figures({ items }: { items: [string, ReactNode, string?][] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
      {items.map(([label, value, hint]) => (
        <div key={label} title={hint}>
          <dt className="text-xs text-slate-500">{label}</dt>
          <dd className="text-lg font-semibold tabular-nums text-slate-900">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Daily cost as small bars (assistant and support stacked). A list for screen readers gives the same figures. */
function DailyBars({ daily }: { daily: { date: string; assistantMicros: number; supportMicros: number }[] }) {
  return (
    <div className="mt-3">
      <BarChart
        height="h-12"
        colours={['bg-chart-1', 'bg-chart-3']}
        bars={daily.map((d) => ({ key: d.date, title: `${formatDay(d.date)}: ${usd(d.assistantMicros + d.supportMicros)}`, values: [d.assistantMicros, d.supportMicros] }))}
      />
      <p className="mt-1 flex gap-3 text-[11px] text-slate-500">
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 bg-chart-1" /> Assistant
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 bg-chart-3" /> Support bot
        </span>
      </p>
      <ul className="sr-only">
        {daily.map((d) => (
          <li key={d.date}>
            {d.date}: assistant {usd(d.assistantMicros)}, support {usd(d.supportMicros)}
          </li>
        ))}
      </ul>
    </div>
  );
}
