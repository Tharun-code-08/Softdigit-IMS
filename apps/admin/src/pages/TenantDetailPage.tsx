import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import clsx from 'clsx';
import { InlineError } from '@/components/ui/InlineError';
import { Skeleton } from '@/components/ui/Skeleton';
import { StatusBadge, type StatusTone } from '@/components/ui/StatusBadge';
import { BusinessTemplatePanel } from '@/components/BusinessTemplatePanel';
import { WhatsAppSenderPanel } from '@/components/WhatsAppSenderPanel';
import { planLabel } from '@/lib/enterprise-api';
import { ago, inr, overviewApi, usd, type ShopHealthPanel, type Signal, type TenantOverview } from '@/lib/overview-api';
import { platformApi } from '@/lib/platform-api';

const SIGNAL_TONE: Record<Signal['tone'], StatusTone> = { danger: 'danger', warning: 'warning', info: 'info' };
const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString() : '–');
const actionLabel = (a: string) => a.replace(/^platform_/, '').replace(/_/g, ' ');

/**
 * Tenant 360: one company at a glance. TenantLayout renders the header. Health signals are listed one by one, each
 * with its reason; there is deliberately no combined score. Opening this page is recorded on the platform audit trail.
 */
export function TenantDetailPage() {
  const { companyId = '' } = useParams();
  const tenant = useQuery({ queryKey: ['tenant', companyId], queryFn: () => platformApi.getTenant(companyId) });
  const overview = useQuery({ queryKey: ['tenant', companyId, 'overview'], queryFn: () => overviewApi.tenant(companyId) });
  const health = useQuery({ queryKey: ['tenant', companyId, 'health'], queryFn: () => overviewApi.shopPanel(companyId) });

  return (
    <div className="space-y-6">
      {overview.isPending ? (
        <div className="grid gap-4 sm:grid-cols-4" aria-label="Loading tenant overview">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
      ) : overview.isError ? (
        <InlineError error={overview.error} onRetry={() => void overview.refetch()} />
      ) : (
        <Overview data={overview.data} companyId={companyId} />
      )}

      {health.isError ? (
        <InlineError error={health.error} onRetry={() => void health.refetch()} />
      ) : health.data ? (
        <HealthPanel data={health.data} />
      ) : null}

      <BusinessTemplatePanel companyId={companyId} />

      <WhatsAppSenderPanel companyId={companyId} />

      {tenant.data && (
        <Panel title={`Plants (${tenant.data.shops.length})`}>
          <ul className="divide-y divide-slate-100 text-sm">
            {tenant.data.shops.length === 0 && <li className="py-2 text-slate-500">No plants.</li>}
            {tenant.data.shops.map((shop) => (
              <li key={shop.id} className="flex items-center justify-between py-2">
                <span>
                  {shop.shopName} <span className="text-slate-500">· {shop.shopNumber}</span>
                </span>
                {!shop.isActive && <span className="text-xs text-slate-500">inactive</span>}
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}

function Overview({ data, companyId }: { data: TenantOverview; companyId: string }) {
  const { company } = data;
  const enabledFlags = data.flags.filter((f) => f.enabled);
  return (
    <>
      <section aria-labelledby="signals-heading">
        <h2 id="signals-heading" className="sr-only">
          Signals
        </h2>
        {data.signals.length === 0 ? (
          <p className="text-sm text-slate-500">No warning signals.</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {data.signals.map((s) => (
              <li key={s.key}>
                <StatusBadge status={s.key} tone={SIGNAL_TONE[s.tone]} label={s.label} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Plan">
          {planLabel(company.subscriptionPlan)}
          {company.billingCycle && <span className="text-sm font-normal text-slate-500"> · {company.billingCycle.toLowerCase()}</span>}
        </Stat>
        <Stat label="Subscription">
          <StatusBadge status={company.subscriptionStatus} />
        </Stat>
        <Stat label="MRR" hint="Money actually paid, before GST, spread over the paid period, minus refunds">
          {company.mrrNotCounted ? 'Not counted' : inr(company.mrrInr)}
          {company.listPriceMrrInr !== undefined && <span className="block text-xs font-normal text-slate-500">List price {inr(company.listPriceMrrInr)}</span>}
          {company.mrrNotCounted && <span className="block text-xs font-normal text-amber-800">Paid before paid periods were recorded</span>}
        </Stat>
        <Stat label="Published config">{data.config ? `v${data.config.version} · ${date(data.config.publishedAt)}` : 'Registry defaults'}</Stat>
      </dl>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Lifecycle">
          <Rows
            rows={[
              ['Created', date(company.createdAt)],
              ['Trial', company.trialStartsAt || company.trialEndsAt ? `${date(company.trialStartsAt)} to ${date(company.trialEndsAt)}` : '–'],
              ['First paid plan', date(company.paidActivatedAt)],
              ['Subscription ends', date(company.subscriptionEndsAt)],
              ['Company code', company.companyCode ?? '–'],
            ]}
          />
        </Panel>

        <Panel title="People">
          <Rows
            rows={[
              ['Active members', data.users.active],
              ['Signed in (30 days)', data.users.signedIn30d],
              ['Last sign-in', ago(data.users.lastSignInAt)],
              ['Plants', `${data.shops.active} active of ${data.shops.total}`],
            ]}
          />
          {data.recentSignIns.length > 0 && (
            <>
              <h3 className="mt-3 text-xs font-medium uppercase tracking-wide text-slate-500">Recent sign-ins</h3>
              <ul className="mt-1 text-sm">
                {data.recentSignIns.map((s, i) => (
                  <li key={`${s.at}-${i}`} className="flex justify-between py-0.5">
                    <span>{s.name ?? 'Unknown user'}</span>
                    <span className="text-slate-500" title={new Date(s.at).toLocaleString()}>
                      {ago(s.at)}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Panel>

        <Panel title="AI this month" action={<Link to="ai-allowance">AI allowance</Link>}>
          <Rows
            rows={[
              ['Assistant', usd(data.ai.assistantMicros)],
              ['Support bot', usd(data.ai.supportMicros)],
              ['Since', `${date(data.ai.monthStart)} (UTC)`],
            ]}
          />
          <p className="mt-2 text-xs text-slate-500">Support bot cost is the platform&rsquo;s, not counted against the tenant&rsquo;s allowance.</p>
        </Panel>

        <Panel title="Configuration" action={<Link to="features">Feature flags</Link>}>
          <p className="text-sm">
            {enabledFlags.length === 0 ? 'No feature flags on.' : `On: ${enabledFlags.map((f) => f.feature).join(', ')}`}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {data.flags.length} flags known. <Link className="underline" to="modules">Modules</Link> · <Link className="underline" to="usage">Usage against quota</Link>
          </p>
        </Panel>

        <Panel title="Support" action={<Link to={`/support?q=${encodeURIComponent(company.companyCode ?? company.companyName)}`}>Inbox</Link>}>
          <Rows
            rows={[
              ['Open', data.support.open],
              ['Overdue', data.support.overdue],
              ['All time', data.support.total],
            ]}
          />
          {data.support.recent.length > 0 && (
            <ul className="mt-2 divide-y divide-slate-100 text-sm">
              {data.support.recent.map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-2 py-1">
                  <Link to={`/support/${c.id}`} className="truncate underline-offset-2 hover:underline">
                    {c.subject || '(no subject)'}
                  </Link>
                  <StatusBadge status={c.status} />
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Payments">
          <Rows rows={[['Failed (30 days)', data.payments.failed30d]]} />
          {data.payments.recent.length === 0 ? (
            <p className="mt-2 text-sm text-slate-500">No payments recorded.</p>
          ) : (
            <ul className="mt-2 divide-y divide-slate-100 text-sm">
              {data.payments.recent.slice(0, 5).map((p) => (
                <li key={p.id} className="flex justify-between py-1">
                  <span>
                    {planLabel(p.plan)} · INR {(p.amountPaise / 100).toLocaleString('en-IN')}
                  </span>
                  <span className={clsx(p.status === 'failed' ? 'text-red-700' : 'text-slate-500')}>
                    {p.status} · {date(p.createdAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Recent admin actions" action={<Link to={`/audit?companyId=${companyId}`}>Audit trail</Link>}>
          {data.platformActions.length === 0 ? (
            <p className="text-sm text-slate-500">No admin actions recorded.</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-sm">
              {data.platformActions.map((a) => (
                <li key={a.id} className="py-1">
                  <div className="flex justify-between gap-2">
                    <span className="capitalize">{actionLabel(a.platformAction)}</span>
                    <span className="text-slate-500">{ago(a.createdAt)}</span>
                  </div>
                  {(a.reason || a.outcome !== 'success') && (
                    <p className="text-xs text-slate-500">
                      {a.outcome !== 'success' && <span className="font-medium text-red-700">{a.outcome}. </span>}
                      {a.reason}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Timeline">
          <ol className="space-y-1.5 text-sm">
            {data.timeline.map((t, i) => (
              <li key={`${t.at}-${i}`} className="flex gap-3">
                <time className="w-24 shrink-0 text-xs text-slate-500" dateTime={t.at} title={new Date(t.at).toLocaleString()}>
                  {date(t.at)}
                </time>
                <span>{t.link ? <Link className="underline-offset-2 hover:underline" to={t.link}>{t.text}</Link> : t.text}</span>
              </li>
            ))}
          </ol>
        </Panel>
      </div>
      <p className="text-xs text-slate-500">Read {new Date(data.generatedAt).toLocaleTimeString()}.</p>
    </>
  );
}

const STEP_LABEL: Record<string, string> = {
  login: 'Signed in',
  product_created: 'Added a product',
  gr_posted: 'Received stock',
  gi_posted: 'Issued stock',
  report_viewed: 'Opened a report',
  user_invited: 'Invited a colleague',
  dashboard_viewed: 'Opened the dashboard',
};

/** Stage and reason, setup checklist, failed jobs in 7 days, usage against limits, next renewal and coupon. */
function HealthPanel({ data }: { data: ShopHealthPanel }) {
  return (
    <Panel title="Health" action={<Link to="/health">All shops</Link>}>
      <p className="text-sm">
        <span className="font-medium">{data.stage ? data.stage.replace(/_/g, ' ').toLowerCase() : 'Not checked yet'}</span>
        <span className="text-slate-500"> · {data.stageReason}</span>
        {data.snapshotDate && <span className="text-xs text-slate-500"> (check of {data.snapshotDate})</span>}
      </p>
      <div className="mt-3 grid gap-4 md:grid-cols-3">
        <div>
          <h3 className="mb-1 text-xs uppercase tracking-wide text-slate-500">Setup</h3>
          <ul className="space-y-0.5 text-sm">
            {data.checklist.map((c) => (
              <li key={c.key} className={c.done ? 'text-slate-900' : 'text-slate-400'}>
                <span aria-hidden="true">{c.done ? '✓' : '○'}</span> {STEP_LABEL[c.key] ?? c.key}
                <span className="sr-only">{c.done ? ' done' : ' not yet'}</span>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h3 className="mb-1 text-xs uppercase tracking-wide text-slate-500">Usage against limits</h3>
          <Rows rows={data.usage.map((u) => [u.label, <span key={u.key} className={u.limit !== null && u.used >= u.limit ? 'font-medium text-amber-800' : undefined}>{u.used.toLocaleString()} / {u.limit === null ? 'no limit' : u.limit.toLocaleString()}</span>])} />
        </div>
        <div>
          <h3 className="mb-1 text-xs uppercase tracking-wide text-slate-500">Billing and jobs</h3>
          <Rows
            rows={[
              data.trialEndsAt ? ['Trial ends', date(data.trialEndsAt)] : ['Next renewal', date(data.nextRenewal)],
              ['Coupon', data.coupon ? data.coupon.code : '–'],
              ['Failed jobs, 7 days', <span key="jobs" className={data.failedJobs7d.total ? 'font-medium text-red-700' : undefined}>{data.failedJobs7d.total}</span>],
            ]}
          />
          {data.failedJobs7d.byQueue.length > 0 && <p className="mt-1 text-xs text-slate-500">{data.failedJobs7d.byQueue.map((q) => `${q.queue}: ${q.count}`).join(', ')}</p>}
        </div>
      </div>
    </Panel>
  );
}

function Panel({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4" aria-label={title}>
      <header className="mb-2 flex items-center justify-between">
        <h2 className="font-medium text-slate-900">{title}</h2>
        {action && <span className="text-xs font-medium text-slate-700 underline-offset-2 [&_a:hover]:underline">{action}</span>}
      </header>
      {children}
    </section>
  );
}

function Rows({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-slate-500">{k}</dt>
          <dd className="text-right tabular-nums">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Stat({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3" title={hint}>
      <dt className="text-xs uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-1 font-medium">{children}</dd>
    </div>
  );
}
