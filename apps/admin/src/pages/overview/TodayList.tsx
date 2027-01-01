import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { TodayList as Today } from '@/lib/overview-api';
import { formatDateTime, formatDay, formatRupees } from '@/lib/format';

const date = (iso: string) => formatDay(iso);
const money = (paise: number) => formatRupees(paise / 100, 0);

/**
 * What needs attention today, as short groups, the most urgent first. A group with nothing in it is left out; an empty day says so.
 * Each row links to the place where it is handled.
 */
export function TodayList({ data }: { data: Today }) {
  if (data.total === 0) return <p className="text-sm text-slate-600">Nothing needs attention today.</p>;
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      <Group title="Support chats overdue" rows={data.overdueSupport} link="/support">
        {(r) => <Row to={`/support/${r.id}`} label={r.subject ?? 'No subject'} meta={r.dueAt ? `due ${formatDateTime(r.dueAt)}` : 'overdue'} tone="danger" />}
      </Group>
      <Group title="Failed payments" rows={data.failedPayments} link="/revenue">
        {(r) => <Row to={r.companyId ? `/tenants/${r.companyId}/billing` : '/revenue'} label={`${r.companyName} · ${money(r.amountPaise)}`} meta={r.reason} tone="danger" />}
      </Group>
      <Group title="Became at risk" rows={data.newlyAtRisk} link="/health">
        {(r) => <Row to={`/tenants/${r.companyId}`} label={r.companyName} meta={r.reason} tone="warning" />}
      </Group>
      <Group title="Renewals due" rows={data.renewals} link="/revenue">
        {(r) => <Row to={`/tenants/${r.companyId}/billing`} label={r.companyName} meta={`${date(r.renewsAt)} · within ${r.withinDays ?? 30} days`} tone={r.withinDays === 7 ? 'warning' : undefined} />}
      </Group>
      <Group title="Trials ending in 7 days" rows={data.trialsEnding} link="/tenants?plan=TRIAL&sort=trial_end">
        {(r) => (
          <Row to={`/tenants/${r.companyId}`} label={r.companyName} meta={`ends ${date(r.trialEndsAt)}`} />
        )}
      </Group>
      <Group title="Lead follow-ups overdue" rows={data.leadFollowUps} link="/leads">
        {(r) => <Row to="/leads" label={r.businessName} meta={`${r.name} · due ${date(r.followUpOn)}`} />}
      </Group>
      <Group title="Number requests waiting" rows={data.numberRequests} link="/number-requests">
        {(r) => <Row to="/number-requests" label={r.phone} meta={`asked ${date(r.at)}`} />}
      </Group>
      {/* `?? []`: an API from before this group does not send it. */}
      <Group title="Account deletions waiting" rows={data.accountDeletions ?? []} link="/account-deletions">
        {(r) => <Row to="/account-deletions" label={r.scope === 'WORKSPACE' ? 'A workspace owner' : 'A person'} meta={`asked ${date(r.at)} · due ${date(r.dueAt)}`} tone={new Date(r.dueAt).getTime() < Date.now() ? 'danger' : undefined} />}
      </Group>
    </div>
  );
}

function Group<T>({ title, rows, link, children }: { title: string; rows: T[]; link: string; children: (row: T) => ReactNode }) {
  if (rows.length === 0) return null;
  const shown = rows.slice(0, 5);
  return (
    <section aria-label={title} className="rounded-lg border border-slate-200 p-3">
      <h3 className="mb-2 flex items-center justify-between text-sm font-medium text-slate-900">
        <span>{title}</span>
        <span className="rounded-full bg-slate-100 px-2 text-xs tabular-nums text-slate-700">{rows.length}</span>
      </h3>
      <ul className="space-y-1.5">
        {shown.map((r, i) => (
          <li key={i}>{children(r)}</li>
        ))}
      </ul>
      {rows.length > shown.length && (
        <Link to={link} className="mt-2 inline-block text-xs font-medium text-slate-700 underline-offset-2 hover:underline">
          {rows.length - shown.length} more
        </Link>
      )}
    </section>
  );
}

function Row({ to, label, meta, tone }: { to: string; label: string; meta: string; tone?: 'danger' | 'warning' }) {
  return (
    <Link to={to} className="block rounded px-1 py-0.5 hover:bg-slate-50">
      <span className="block truncate text-sm text-slate-900">{label}</span>
      <span className={`block truncate text-xs ${tone === 'danger' ? 'text-red-700' : tone === 'warning' ? 'text-amber-800' : 'text-slate-500'}`}>{meta}</span>
    </Link>
  );
}
