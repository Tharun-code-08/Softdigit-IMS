import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Field, field, ScopePicker, scopeBody, scopeValid, serviceNames, type ScopeDraft } from '@/components/IncidentBits';
import { EmptyRow, ReasonedAction, Table, td, th } from '@/components/OpsBits';
import { buttonClass } from '@/components/ui/button';
import { InlineError } from '@/components/ui/InlineError';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useToast } from '@/components/ui/Toast';
import { fmt, maintenanceApi, type MaintenanceWindow } from '@/lib/incidents-api';

const STATE_TONE = { scheduled: 'info', in_progress: 'warning', finished: 'neutral', cancelled: 'neutral' } as const;

/** A datetime-local value (local time, no zone) as an ISO instant. */
const toIso = (local: string) => (local ? new Date(local).toISOString() : '');

function ScheduleDialog({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [scope, setScope] = useState<ScopeDraft>({ services: [], scope: 'ALL', companies: [] });
  const range = startsAt && endsAt ? new Date(endsAt).getTime() - new Date(startsAt).getTime() : 0;
  const problem = !startsAt || !endsAt ? null : range <= 0 ? 'The window must end after it starts.' : range > 7 * 86_400_000 ? 'A window lasts at most 7 days.' : new Date(endsAt).getTime() <= Date.now() ? 'The window has already ended.' : null;
  const valid = title.trim().length >= 3 && message.trim().length >= 10 && !!startsAt && !!endsAt && !problem && scopeValid(scope);
  return (
    <ReasonedAction
      title="Schedule maintenance"
      confirmLabel="Schedule"
      disabled={!valid}
      run={(reason, requestId) => maintenanceApi.schedule({ requestId, reason, title: title.trim(), message: message.trim(), startsAt: toIso(startsAt), endsAt: toIso(endsAt), ...scopeBody(scope) })}
      onDone={onDone}
      onCancel={onCancel}
    >
      <div className="space-y-3">
        <Field label="Title (shown to customers)">
          <input className={field} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label="Message (shown to customers)" hint="What will be unavailable and for how long.">
          <textarea className={field} rows={3} maxLength={1000} value={message} onChange={(e) => setMessage(e.target.value)} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Starts (your time)">
            <input type="datetime-local" className={field} value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
          </Field>
          <Field label="Ends (your time)">
            <input type="datetime-local" className={field} value={endsAt} onChange={(e) => setEndsAt(e.target.value)} />
          </Field>
        </div>
        {problem && <p className="text-sm text-red-700">{problem}</p>}
        <ScopePicker value={scope} onChange={setScope} />
        <p className="text-xs text-slate-600">Affected workspaces see a banner from 7 days before it starts until it ends.</p>
      </div>
    </ReasonedAction>
  );
}

/** Maintenance windows and the banner affected workspaces see (Control Center release 8). */
export function MaintenancePage() {
  const client = useQueryClient();
  const toast = useToast();
  const [when, setWhen] = useState<'upcoming' | 'past'>('upcoming');
  const [scheduling, setScheduling] = useState(false);
  const [cancelling, setCancelling] = useState<MaintenanceWindow | null>(null);
  const list = useQuery({ queryKey: ['maintenance', when], queryFn: () => maintenanceApi.list(when) });
  const refresh = () => void client.invalidateQueries({ queryKey: ['maintenance'] });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Maintenance"
        description="Planned work, announced in the app to the workspaces it affects."
        actions={
          <button type="button" className={buttonClass('primary')} onClick={() => setScheduling(true)}>
            Schedule maintenance
          </button>
        }
      />
      <div role="tablist" aria-label="Maintenance" className="flex gap-1">
        {(['upcoming', 'past'] as const).map((w) => (
          <button key={w} role="tab" type="button" aria-selected={when === w} className={buttonClass(when === w ? 'primary' : 'ghost', 'sm')} onClick={() => setWhen(w)}>
            {w === 'upcoming' ? 'Upcoming and under way' : 'Finished and cancelled'}
          </button>
        ))}
      </div>
      {list.isError && <InlineError error={list.error} onRetry={() => void list.refetch()} />}
      <Table caption="Maintenance windows" head={<><th className={th}>Window</th><th className={th}>When</th><th className={th}>Affects</th><th className={th}>State</th><th className={th}><span className="sr-only">Actions</span></th></>}>
        {list.isPending && <EmptyRow cols={5}>Loading…</EmptyRow>}
        {list.data && list.data.length === 0 && <EmptyRow cols={5}>None.</EmptyRow>}
        {list.data?.map((m) => (
          <tr key={m.id}>
            <td className={td}>
              <span className="font-medium">{m.title}</span>
              <span className="block text-xs text-slate-600">{m.message}</span>
            </td>
            <td className={`${td} whitespace-nowrap`}>
              {fmt(m.startsAt)}
              <span className="block text-xs text-slate-500">to {fmt(m.endsAt)}</span>
            </td>
            <td className={td}>
              {serviceNames(m.services)}
              <span className="block text-xs text-slate-500">{m.scope === 'ALL' ? 'all workspaces' : m.companies.map((c) => c.name).join(', ')}</span>
            </td>
            <td className={td}>
              <StatusBadge status={m.state} tone={STATE_TONE[m.state]} />
              {m.cancelReason && <span className="block text-xs text-slate-500">{m.cancelReason}</span>}
            </td>
            <td className={td}>
              {(m.state === 'scheduled' || m.state === 'in_progress') && (
                <button type="button" className={buttonClass('ghost', 'sm')} onClick={() => setCancelling(m)}>
                  Cancel…
                </button>
              )}
            </td>
          </tr>
        ))}
      </Table>

      {scheduling && (
        <ScheduleDialog
          onCancel={() => setScheduling(false)}
          onDone={() => {
            setScheduling(false);
            toast.show('Maintenance scheduled.');
            refresh();
          }}
        />
      )}
      {cancelling && (
        <ReasonedAction
          title={`Cancel "${cancelling.title}"?`}
          confirmLabel="Cancel the window"
          tone="danger"
          run={(reason, requestId) => maintenanceApi.cancel(cancelling.id, { reason, requestId })}
          onCancel={() => setCancelling(null)}
          onDone={() => {
            setCancelling(null);
            toast.show('Maintenance cancelled. The banner is gone.');
            refresh();
          }}
        >
          <p>The banner disappears for every affected workspace at once.</p>
        </ReasonedAction>
      )}
    </div>
  );
}
