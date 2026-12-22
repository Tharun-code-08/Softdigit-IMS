import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { buttonClass } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/Skeleton';
import { StatusBadge, type StatusTone } from '@/components/ui/StatusBadge';
import { planLabel } from '@/lib/enterprise-api';
import { formatDate, formatRupees } from '@/lib/format';
import type { Signal, TenantOverview } from '@/lib/overview-api';
import { useTenantOverview } from '@/lib/use-tenant-overview';

const SIGNAL_TONE: Record<Signal['tone'], StatusTone> = { danger: 'danger', warning: 'warning', info: 'info' };
/** Shown in their own column, so Health does not repeat them. */
const ELSEWHERE = ['failed_payment', 'support_overdue', 'support_open'];

/** Plan, payments, health and support, above every tab of a workspace. Each stands on its own: there is no score. */
export function TenantSummary({ companyId }: { companyId: string }) {
  const overview = useTenantOverview(companyId);
  if (overview.isPending) return <Skeleton className="h-24 w-full" />;
  if (overview.isError) {
    return (
      <p className="card flex flex-wrap items-center gap-3 px-4 py-3 text-sm text-slate-600">
        The summary could not be loaded.
        <button type="button" className={buttonClass('secondary', 'sm')} onClick={() => void overview.refetch()}>
          Reload summary
        </button>
      </p>
    );
  }
  return <Summary data={overview.data} base={`/tenants/${companyId}`} />;
}

function Summary({ data, base }: { data: TenantOverview; base: string }) {
  const { company, payments, support } = data;
  const trial = company.subscriptionPlan === 'TRIAL';
  const until = trial ? company.trialEndsAt : company.subscriptionEndsAt;
  const last = payments.recent[0];
  const health = data.signals.filter((s) => !ELSEWHERE.includes(s.key));
  return (
    <dl className="card grid gap-4 p-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Summary">
      <Item label="Plan" to={`${base}/billing`} link="Billing">
        <span className="font-medium text-slate-900">{planLabel(company.subscriptionPlan)}</span>
        {!trial && company.billingCycle && ` · ${company.billingCycle.toLowerCase()}`}
        <span className="block text-slate-500">{until ? `${trial ? 'Trial ends' : 'Paid until'} ${formatDate(until)}` : 'No end date'}</span>
      </Item>
      <Item label="Payments">
        {last ? (
          <span className="block">
            {formatRupees(last.amountPaise / 100)} {last.status}, {formatDate(last.createdAt)}
          </span>
        ) : (
          <span className="block text-slate-500">No payments yet</span>
        )}
        {payments.failed30d > 0 && (
          <span className="block font-medium text-red-700">
            {payments.failed30d} failed payment{payments.failed30d === 1 ? '' : 's'} in 30 days
          </span>
        )}
      </Item>
      <Item label="Health">
        {health.length === 0 ? (
          <span className="text-slate-500">No warning signals</span>
        ) : (
          <span className="flex flex-wrap gap-1">
            {health.map((s) => (
              <StatusBadge key={s.key} status={s.key} tone={SIGNAL_TONE[s.tone]} label={s.label} />
            ))}
          </span>
        )}
      </Item>
      <Item label="Support" to="/support" link="Inbox">
        <span className="block">{support.open === 0 ? 'No open chats' : `${support.open} open chat${support.open === 1 ? '' : 's'}`}</span>
        {support.overdue > 0 && (
          <span className="block font-medium text-red-700">
            {support.overdue} support chat{support.overdue === 1 ? '' : 's'} overdue
          </span>
        )}
      </Item>
    </dl>
  );
}

function Item({ label, to, link, children }: { label: string; to?: string; link?: string; children: ReactNode }) {
  return (
    <div className="min-w-0 text-sm text-slate-700">
      <dt className="flex items-center justify-between gap-2 text-xs font-medium uppercase tracking-wide text-slate-500">
        {label}
        {to && (
          <Link to={to} className="normal-case tracking-normal text-slate-700 underline-offset-2 hover:underline">
            {link}
          </Link>
        )}
      </dt>
      <dd className="mt-1">{children}</dd>
    </div>
  );
}
