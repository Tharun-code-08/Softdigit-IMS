import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { EmptyRow, ReasonedAction, Table, td, tdNum, th, thNum } from '@/components/OpsBits';
import { buttonClass } from '@/components/ui/button';
import { Pager } from '@/components/ui/DataTable';
import { InlineError } from '@/components/ui/InlineError';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatTile } from '@/components/ui/StatTile';
import { StatusBadge, type StatusTone } from '@/components/ui/StatusBadge';
import { useToast } from '@/components/ui/Toast';
import { planLabel } from '@/lib/enterprise-api';
import { commsApi, when, type Deliveries, type Delivery, type Suppression, type SystemDeliveries, type SystemDelivery, type WorkspaceAddress } from '@/lib/ops-api';

const DELIVERY_TONE: Record<string, StatusTone> = { DELIVERED: 'success', SENT: 'info', PENDING_PDF: 'neutral', PENDING_SEND: 'neutral', QUEUED: 'neutral', FAILED: 'danger', BOUNCED: 'danger', COMPLAINED: 'danger', SUPPRESSED: 'warning' };
const STATUSES = ['PENDING_PDF', 'PENDING_SEND', 'SENT', 'DELIVERED', 'FAILED', 'BOUNCED', 'COMPLAINED'];
const SYSTEM_STATUSES = ['QUEUED', 'SENT', 'DELIVERED', 'FAILED', 'BOUNCED', 'COMPLAINED', 'SUPPRESSED'];
const SENT_VIA: Record<string, string> = { relay: 'via SoftdigitIMS', workspace: 'workspace address', own_smtp: 'own mail server', own_domain: 'own domain' };
const FAILURE: Record<string, string> = {
  NO_SENDER: 'no sender',
  PAUSED: 'paused',
  CAP_REACHED: 'daily limit',
  SUPPRESSED: 'blocked address',
  PDF_FAILED: 'no PDF',
  PROVIDER_REJECTED: 'rejected',
  TRANSIENT: 'mail server down',
  STUCK: 'stopped',
};

function SearchForm({ label, placeholder, initial, onSearch }: { label: string; placeholder: string; initial: string; onSearch: (q: string) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        onSearch(value.trim());
      }}
    >
      <label className="text-sm">
        <span className="block text-slate-700">{label}</span>
        <input type="search" value={value} onChange={(e) => setValue(e.target.value)} placeholder={placeholder} className="mt-1 w-72 max-w-full rounded-md border border-slate-300 bg-white px-3 py-1.5" />
      </label>
      <button type="submit" className={buttonClass('secondary')}>
        Search
      </button>
    </form>
  );
}

type DeliveryScope = 'business' | 'system';
const SCOPES: { id: DeliveryScope; label: string; description: string }[] = [
  { id: 'business', label: 'Workspace mail', description: 'What workspaces emailed their customers and suppliers, with what the provider reported and, when it failed, why.' },
  { id: 'system', label: 'System mail', description: 'Mail SoftDigit sent itself: sign-in codes, notices, receipts, alerts. Codes and links show no text and hide the digits of the subject.' },
];

/** The platform's mail logs. Recipients are masked unless you search for one exactly; message text is never shown. */
export function DeliveriesPage() {
  const [scope, setScope] = useState<DeliveryScope>('business');
  const [status, setStatus] = useState('');
  const [days, setDays] = useState(7);
  const [q, setQ] = useState('');
  const [cursors, setCursors] = useState<string[]>([]);
  const cursor = cursors[cursors.length - 1];
  const system = scope === 'system';
  const list = useQuery<Deliveries | SystemDeliveries>({
    queryKey: ['comms', 'deliveries', scope, status, days, q, cursor],
    queryFn: () => {
      const params = { status: status || undefined, days, q: q || undefined, cursor };
      return system ? commsApi.systemDeliveries(params) : commsApi.deliveries(params);
    },
  });
  const d = list.data;
  const reset = () => setCursors([]);
  const bad = d ? (d.byStatus.FAILED ?? 0) + (d.byStatus.BOUNCED ?? 0) + (d.byStatus.COMPLAINED ?? 0) : 0;
  const total = d ? Object.values(d.byStatus).reduce((a, b) => a + b, 0) : 0;
  const current = SCOPES.find((t) => t.id === scope)!;
  const noun = system ? 'System emails' : 'Workspace emails';

  return (
    <div className="space-y-6">
      <PageHeader title="Email deliveries" description={current.description} />
      <div role="tablist" aria-label="Which mail" className="flex gap-1">
        {SCOPES.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={scope === t.id}
            onClick={() => { setScope(t.id); setStatus(''); reset(); }}
            className={buttonClass(scope === t.id ? 'primary' : 'ghost', 'sm')}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <StatTile label={`${noun} (${days} days)`} loading={list.isPending} value={total} />
        <StatTile label="Delivered" loading={list.isPending} value={d?.byStatus.DELIVERED ?? 0} />
        <StatTile label="Failed, bounced or complained" loading={list.isPending} value={bad} hint={total ? `${Math.round((bad / total) * 100)}%` : undefined} />
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <SearchForm label="Recipient (exact address)" placeholder="name@example.com" initial={q} onSearch={(v) => { setQ(v); reset(); }} />
        <label className="text-sm">
          <span className="block text-slate-700">Status</span>
          <select value={status} onChange={(e) => { setStatus(e.target.value); reset(); }} className="mt-1 rounded-md border border-slate-300 bg-white px-2 py-1.5">
            <option value="">All</option>
            {(system ? SYSTEM_STATUSES : STATUSES).map((s) => (
              <option key={s} value={s}>
                {s.replace('_', ' ').toLowerCase()}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="block text-slate-700">Period</span>
          <select value={days} onChange={(e) => { setDays(Number(e.target.value)); reset(); }} className="mt-1 rounded-md border border-slate-300 bg-white px-2 py-1.5">
            {[1, 7, 30, 90].map((v) => (
              <option key={v} value={v}>
                Last {v} day{v === 1 ? '' : 's'}
              </option>
            ))}
          </select>
        </label>
      </div>
      {list.isError ? (
        <InlineError error={list.error} onRetry={() => void list.refetch()} />
      ) : system ? (
        <SystemRows loading={list.isPending} items={(d?.items ?? []) as SystemDelivery[]} />
      ) : (
        <BusinessRows loading={list.isPending} items={(d?.items ?? []) as Delivery[]} />
      )}
      <Pager hasPrevious={cursors.length > 0} hasNext={!!d?.nextCursor} busy={list.isFetching} onPrevious={() => setCursors((c) => c.slice(0, -1))} onNext={() => d?.nextCursor && setCursors((c) => [...c, d.nextCursor!])} />
    </div>
  );
}

function FailureNote({ code, error }: { code?: string | null; error: string | null }) {
  if (!code && !error) return <>–</>;
  return (
    <>
      {code && <span className="mr-1 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-700">{FAILURE[code] ?? code.toLowerCase()}</span>}
      {error}
    </>
  );
}

function BusinessRows({ items, loading }: { items: Delivery[]; loading: boolean }) {
  return (
    <Table
      caption="Workspace emails"
      head={
        <>
          <th className={th}>When</th>
          <th className={th}>Tenant</th>
          <th className={th}>Document</th>
          <th className={th}>Recipient</th>
          <th className={th}>Status</th>
          <th className={th}>Why it failed (provider text redacted)</th>
        </>
      }
    >
      {loading && <EmptyRow cols={6}>Loading…</EmptyRow>}
      {!loading && items.length === 0 && <EmptyRow cols={6}>No emails match.</EmptyRow>}
      {items.map((r) => (
        <tr key={r.id}>
          <td className={`${td} whitespace-nowrap`}>{when(r.createdAt)}</td>
          <td className={td}>
            <Link className="underline" to={`/tenants/${r.companyId}`}>
              {r.companyName ?? 'Tenant'}
            </Link>
          </td>
          <td className={td}>
            {r.entityType} {r.documentNumber}
            <span className="block text-xs text-slate-500">
              {r.trigger.toLowerCase()}
              {r.sentVia ? ` · ${SENT_VIA[r.sentVia] ?? r.sentVia}` : ''}
            </span>
          </td>
          <td className={`${td} font-mono text-xs`}>{r.recipient}</td>
          <td className={td}>
            <StatusBadge status={r.status} tone={DELIVERY_TONE[r.status] ?? 'neutral'} />
            {r.attempts > 1 && <span className="block text-xs text-slate-500">{r.attempts} attempts</span>}
          </td>
          <td className={`${td} max-w-sm text-xs text-slate-600`}>
            <FailureNote code={r.failureCode} error={r.lastError} />
          </td>
        </tr>
      ))}
    </Table>
  );
}

function SystemRows({ items, loading }: { items: SystemDelivery[]; loading: boolean }) {
  return (
    <Table
      caption="System emails"
      head={
        <>
          <th className={th}>When</th>
          <th className={th}>Kind</th>
          <th className={th}>Subject</th>
          <th className={th}>Recipient</th>
          <th className={th}>Status</th>
          <th className={th}>Why it failed (provider text redacted)</th>
        </>
      }
    >
      {loading && <EmptyRow cols={6}>Loading…</EmptyRow>}
      {!loading && items.length === 0 && <EmptyRow cols={6}>No emails match.</EmptyRow>}
      {items.map((r) => (
        <tr key={r.id}>
          <td className={`${td} whitespace-nowrap`}>{when(r.createdAt)}</td>
          <td className={td}>
            {r.kind}
            {r.companyId && (
              <Link className="block text-xs underline" to={`/tenants/${r.companyId}`}>
                {r.companyName ?? 'Tenant'}
              </Link>
            )}
          </td>
          <td className={td}>
            {r.subject}
            {r.sensitive && <span className="block text-xs text-slate-500">code or link: no text kept</span>}
          </td>
          <td className={`${td} font-mono text-xs`}>{r.recipient}</td>
          <td className={td}>
            <StatusBadge status={r.status} tone={DELIVERY_TONE[r.status] ?? 'neutral'} />
            {r.attempts > 1 && <span className="block text-xs text-slate-500">{r.attempts} attempts</span>}
          </td>
          <td className={`${td} max-w-sm text-xs text-slate-600`}>
            <FailureNote code={r.failureCode} error={r.lastError} />
          </td>
        </tr>
      ))}
    </Table>
  );
}

/** Addresses the provider told us not to mail again, with why and from where. Complaints never come off from here. */
export function SuppressionsPage() {
  const client = useQueryClient();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [target, setTarget] = useState<Suppression | null>(null);
  const list = useQuery({ queryKey: ['comms', 'suppressions', q], queryFn: () => commsApi.suppressions(q || undefined) });
  const d = list.data;

  return (
    <div className="space-y-6">
      <PageHeader title="Suppressed addresses" description="No product mail goes to these addresses. Bounces can be removed once the address works again; removal is audited." />
      <div className="grid gap-3 sm:grid-cols-2">
        <StatTile label="Bounced" loading={list.isPending} value={d?.counts.BOUNCE ?? 0} />
        <StatTile label="Complained" loading={list.isPending} value={d?.counts.COMPLAINT ?? 0} hint="Never removed from here" />
      </div>
      <SearchForm label="Address contains" placeholder="example.com" initial={q} onSearch={setQ} />
      {list.isError ? (
        <InlineError error={list.error} onRetry={() => void list.refetch()} />
      ) : (
        <Table
          caption="Suppressed addresses"
          head={
            <>
              <th className={th}>Address</th>
              <th className={th}>Reason</th>
              <th className={th}>Source</th>
              <th className={th}>Since</th>
              <th className={th}>
                <span className="sr-only">Actions</span>
              </th>
            </>
          }
        >
          {list.isPending && <EmptyRow cols={5}>Loading…</EmptyRow>}
          {d?.items.length === 0 && <EmptyRow cols={5}>No suppressed addresses{q ? ' match' : ''}.</EmptyRow>}
          {d?.items.map((s) => (
            <tr key={s.email}>
              <td className={`${td} font-mono text-xs`}>{s.email}</td>
              <td className={td}>
                <StatusBadge status={s.reason} tone={s.reason === 'COMPLAINT' ? 'danger' : 'warning'} />
                {s.detail && <span className="block text-xs text-slate-500">{s.detail}</span>}
              </td>
              <td className={td}>{s.source}</td>
              <td className={`${td} whitespace-nowrap`}>{when(s.createdAt)}</td>
              <td className={td}>
                {s.removable ? (
                  <button type="button" className={buttonClass('secondary', 'sm')} onClick={() => setTarget(s)}>
                    Remove…
                  </button>
                ) : (
                  <span className="text-xs text-slate-500" title={s.why}>
                    Cannot remove
                  </span>
                )}
              </td>
            </tr>
          ))}
        </Table>
      )}
      {target && (
        <ReasonedAction
          title={`Remove ${target.email} from the list?`}
          confirmLabel="Remove"
          run={(reason, requestId) => commsApi.removeSuppression(target.email, { reason, requestId })}
          onDone={() => {
            setTarget(null);
            toast.show('Address removed. Mail can go to it again.');
            void client.invalidateQueries({ queryKey: ['comms', 'suppressions'] });
          }}
          onCancel={() => setTarget(null)}
        >
          <p>{target.why} If it bounces again, the provider adds it back.</p>
        </ReasonedAction>
      )}
    </div>
  );
}

/** Each workspace's sending address. Pausing stops its mail; the owner sees the reason (never who paused it). */
export function WorkspaceMailPage() {
  const client = useQueryClient();
  const toast = useToast();
  const [target, setTarget] = useState<WorkspaceAddress | null>(null);
  const list = useQuery({ queryKey: ['comms', 'workspace-mail'], queryFn: commsApi.workspaceMail });

  return (
    <div className="space-y-6">
      <PageHeader title="Workspace mail" description="Addresses workspaces send from, and workspaces paused on the SoftdigitIMS address their documents use when they have none. Pause one that is sending spam or bouncing; resuming resets its counters and lifts both." />
      {list.isError ? (
        <InlineError error={list.error} onRetry={() => void list.refetch()} />
      ) : (
        <Table
          caption="Workspace addresses"
          head={
            <>
              <th className={th}>Workspace</th>
              <th className={th}>Address</th>
              <th className={th}>Status</th>
              <th className={thNum}>Sent (7 days)</th>
              <th className={thNum}>Bounced</th>
              <th className={thNum}>Complaints</th>
              <th className={th}>
                <span className="sr-only">Actions</span>
              </th>
            </>
          }
        >
          {list.isPending && <EmptyRow cols={7}>Loading…</EmptyRow>}
          {list.data?.length === 0 && <EmptyRow cols={7}>No workspace has an address, and none is paused.</EmptyRow>}
          {list.data?.map((w) => (
            <tr key={w.id}>
              <td className={td}>
                <Link className="underline" to={`/tenants/${w.companyId}`}>
                  {w.companyName ?? 'Tenant'}
                </Link>
                <span className="block text-xs text-slate-500">
                  {w.companyCode} · {planLabel(w.plan)}
                </span>
              </td>
              <td className={`${td} font-mono text-xs`}>{w.kind === 'relay' ? <span className="font-sans">SoftdigitIMS address (no address of its own)</span> : (w.email ?? w.name)}</td>
              <td className={td}>
                <StatusBadge status={w.status} />
                {w.suspendedReason && <span className="block text-xs text-slate-600">{w.suspendedReason}</span>}
                {w.kind !== 'relay' && w.relayPausedReason && <span className="block text-xs text-slate-600">Relay paused too: documents are not sent from the SoftdigitIMS address either</span>}
              </td>
              <td className={tdNum}>{w.last7Days.sent}</td>
              <td className={tdNum}>{w.last7Days.bounced}</td>
              <td className={tdNum}>{w.last7Days.complained}</td>
              <td className={td}>
                <button type="button" className={buttonClass(w.status === 'ACTIVE' ? 'danger' : 'secondary', 'sm')} onClick={() => setTarget(w)}>
                  {w.status === 'ACTIVE' ? 'Pause…' : 'Resume…'}
                </button>
              </td>
            </tr>
          ))}
        </Table>
      )}
      {target && (
        <ReasonedAction
          title={target.status === 'ACTIVE' ? `Pause mail from ${target.companyName ?? 'this workspace'}?` : `Resume mail from ${target.companyName ?? 'this workspace'}?`}
          confirmLabel={target.status === 'ACTIVE' ? 'Pause mail' : 'Resume mail'}
          tone={target.status === 'ACTIVE' ? 'danger' : 'default'}
          reasonLabel={target.status === 'ACTIVE' ? 'Reason (the workspace owner sees it)' : undefined}
          run={(reason, requestId) => (target.status === 'ACTIVE' ? commsApi.pauseMail(target.companyId, { reason, requestId }) : commsApi.resumeMail(target.companyId, { reason, requestId }))}
          onDone={() => {
            setTarget(null);
            toast.show('Done.');
            void client.invalidateQueries({ queryKey: ['comms', 'workspace-mail'] });
          }}
          onCancel={() => setTarget(null)}
        >
          {target.status === 'ACTIVE' ? (
            <p>Mail from {target.email ?? target.name} stops until resumed, and so do its documents from the SoftdigitIMS address. The owner sees &quot;Paused by SoftDigit:&quot; and your reason, not your name.</p>
          ) : (
            <p>Mail from {target.kind === 'relay' ? 'the SoftdigitIMS address' : (target.email ?? target.name)} can go out again, and its daily counters reset.</p>
          )}
        </ReasonedAction>
      )}
    </div>
  );
}
