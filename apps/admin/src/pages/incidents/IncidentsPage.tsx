import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Field, field, ScopePicker, scopeBody, scopeValid, serviceNames, type ScopeDraft } from '@/components/IncidentBits';
import { EmptyRow, Section, Table, td, th } from '@/components/OpsBits';
import { buttonClass } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { InlineError } from '@/components/ui/InlineError';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { errorMessage } from '@/lib/api';
import { fmt, incidentsApi, SEVERITIES, SEVERITY_HELP, SEVERITY_TONE, STATUS_TONE, type Severity } from '@/lib/incidents-api';
import { Select } from '@/components/ui/Select';
import { rowOpenProps } from '@/lib/row-open';

type Tab = 'active' | 'resolved' | 'all';

function CreateIncidentDialog({ alertId, initialTitle, onDone, onCancel }: { alertId?: string; initialTitle?: string; onDone: (id: string) => void; onCancel: () => void }) {
  const [requestId] = useState(() => crypto.randomUUID());
  const people = useQuery({ queryKey: ['incident-people'], queryFn: incidentsApi.people });
  const [title, setTitle] = useState(initialTitle ?? '');
  const [severity, setSeverity] = useState<Severity>('SEV2');
  const [impact, setImpact] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [scope, setScope] = useState<ScopeDraft>({ services: [], scope: 'ALL', companies: [] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valid = title.trim().length >= 3 && scopeValid(scope);
  return (
    <ConfirmDialog
      title={alertId ? 'Open an incident from this alert' : 'Open an incident'}
      confirmLabel="Open incident"
      busy={busy}
      disabled={!valid}
      error={error}
      onCancel={onCancel}
      onConfirm={async () => {
        setBusy(true);
        setError(null);
        try {
          const r = await incidentsApi.create({ requestId, title: title.trim(), severity, impactSummary: impact.trim() || undefined, ownerId: ownerId || undefined, alertId, ...scopeBody(scope) });
          onDone(r.id);
        } catch (e) {
          setError(errorMessage(e));
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="space-y-3">
        {alertId && <p className="text-xs text-slate-600">The alert is linked, and its start time becomes the incident's start and detection time.</p>}
        <Field label="Title (internal)">
          <input className={field} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label="Severity" hint={SEVERITY_HELP[severity]}>
          <Select className={field} value={severity} onChange={(e) => setSeverity(e.target.value as Severity)}>
            {SEVERITIES.map((s) => (
              <option key={s} value={s}>
                {s}: {SEVERITY_HELP[s]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Owner">
          <Select className={field} value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
            <option value="">Me</option>
            {people.data?.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </Field>
        <ScopePicker value={scope} onChange={setScope} />
        <Field label="Customer impact, in plain words (internal until you publish an update)">
          <textarea className={field} rows={2} maxLength={1000} value={impact} onChange={(e) => setImpact(e.target.value)} />
        </Field>
        {severity === 'SEV1' && <p className="text-xs text-amber-800">A SEV1 incident also emails the platform admins.</p>}
      </div>
    </ConfirmDialog>
  );
}

/** Incidents, open corrective actions, and the way in from an alert (Control Center release 8). */
export function IncidentsPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const client = useQueryClient();
  const tab = (params.get('status') as Tab) || 'active';
  const fromAlert = params.get('fromAlert') ?? undefined;
  const [creating, setCreating] = useState(!!fromAlert);
  const list = useQuery({ queryKey: ['incidents', tab], queryFn: () => incidentsApi.list(tab) });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Incidents"
        description="Coordinate a disruption: owner, timeline, customer updates, review and corrective actions."
        actions={
          <button type="button" className={buttonClass('primary')} onClick={() => setCreating(true)}>
            Open an incident
          </button>
        }
      />
      <div role="tablist" aria-label="Incidents" className="flex gap-1">
        {(['active', 'resolved', 'all'] as Tab[]).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} type="button" className={buttonClass(tab === t ? 'primary' : 'ghost', 'sm')} onClick={() => setParams({ status: t })}>
            {t === 'active' ? 'Active' : t === 'resolved' ? 'Resolved' : 'All'}
          </button>
        ))}
      </div>
      {list.isError && <InlineError error={list.error} onRetry={() => void list.refetch()} />}
      <Table
        caption="Incidents"
        head={
          <>
            <th className={th}>Incident</th>
            <th className={th}>Severity</th>
            <th className={th}>Status</th>
            <th className={th}>Affects</th>
            <th className={th}>Owner</th>
            <th className={th}>Started</th>
            <th className={th}>Follow-up</th>
          </>
        }
      >
        {list.isPending && <EmptyRow cols={7}>Loading…</EmptyRow>}
        {list.data && list.data.items.length === 0 && <EmptyRow cols={7}>{tab === 'active' ? 'No active incidents.' : 'No incidents.'}</EmptyRow>}
        {list.data?.items.map((i) => (
          <tr key={i.id} {...rowOpenProps(() => navigate(`/incidents/${i.id}`))}>
            <td className={td}>
              <Link to={`/incidents/${i.id}`} className="font-medium text-sky-800 hover:underline">
                #{i.number} {i.title}
              </Link>
            </td>
            <td className={td}>
              <StatusBadge status={i.severity} tone={SEVERITY_TONE[i.severity]} label={i.severity} />
            </td>
            <td className={td}>
              <StatusBadge status={i.status} tone={STATUS_TONE[i.status]} />
              {!i.acknowledgedAt && <span className="block text-xs text-red-700">not acknowledged</span>}
            </td>
            <td className={td}>
              {serviceNames(i.services)}
              <span className="block text-xs text-slate-500">{i.scope === 'ALL' ? 'all workspaces' : `${i.affectedCount} workspace${i.affectedCount === 1 ? '' : 's'}`}</span>
            </td>
            <td className={td}>{i.owner?.name ?? <span className="text-red-700">no owner</span>}</td>
            <td className={`${td} whitespace-nowrap`}>{fmt(i.startedAt)}</td>
            <td className={td}>
              <span className="block text-xs">{i.publishedUpdates} customer update{i.publishedUpdates === 1 ? '' : 's'}</span>
              {i.status === 'RESOLVED' && <span className="block text-xs">{i.hasReview ? 'review written' : <span className="text-amber-800">no review yet</span>}</span>}
              {i.openActions > 0 && <span className="block text-xs">{i.openActions} open action{i.openActions === 1 ? '' : 's'}</span>}
            </td>
          </tr>
        ))}
      </Table>

      <Section title="Open corrective actions" description="From every incident review, earliest due first.">
        <Table caption="Open corrective actions" head={<><th className={th}>Action</th><th className={th}>Owner</th><th className={th}>Due</th><th className={th}>Incident</th></>}>
          {list.data && list.data.openActions.length === 0 && <EmptyRow cols={4}>Nothing open.</EmptyRow>}
          {list.data?.openActions.map((a) => (
            <tr key={a.id}>
              <td className={td}>{a.title}</td>
              <td className={td}>{a.owner.name}</td>
              <td className={`${td} whitespace-nowrap`}>
                {a.dueOn}
                {a.overdue && (
                  <>
                    {' '}
                    <StatusBadge status="OVERDUE" tone="danger" label="overdue" />
                  </>
                )}
              </td>
              <td className={td}>
                <Link to={`/incidents/${a.incident.id}`} className="text-sky-800 hover:underline">
                  #{a.incident.number}
                </Link>
              </td>
            </tr>
          ))}
        </Table>
      </Section>

      {creating && (
        <CreateIncidentDialog
          alertId={fromAlert}
          initialTitle={params.get('title') ?? undefined}
          onCancel={() => {
            setCreating(false);
            if (fromAlert) setParams({ status: tab });
          }}
          onDone={(id) => {
            setCreating(false);
            void client.invalidateQueries({ queryKey: ['incidents'] });
            navigate(`/incidents/${id}`);
          }}
        />
      )}
    </div>
  );
}
