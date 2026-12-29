import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { Field, field, ScopePicker, scopeBody, scopeValid, serviceNames, type ScopeDraft } from '@/components/IncidentBits';
import { EmptyRow, Section, Table, td, th } from '@/components/OpsBits';
import { buttonClass } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { InlineError } from '@/components/ui/InlineError';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/api';
import { fmt, incidentsApi, INCIDENT_STATUSES, SEVERITIES, SEVERITY_HELP, SEVERITY_TONE, STATUS_TONE, type Incident, type IncidentStatus, type Severity } from '@/lib/incidents-api';
import { Select } from '@/components/ui/Select';
import { rowOpenProps } from '@/lib/row-open';

/** Runs a change with one request id until it succeeds, then starts a new one (inline forms and dialogs). */
function useChange() {
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (work: (requestId: string) => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await work(requestId);
      setRequestId(crypto.randomUUID());
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run, setError };
}

const STATUS_HELP: Record<IncidentStatus, string> = {
  INVESTIGATING: 'Looking for the cause',
  IDENTIFIED: 'Cause known, fix under way',
  MONITORING: 'Fixed, watching that it holds',
  RESOLVED: 'Over',
};

function StatusDialog({ incident, onDone, onCancel }: { incident: Incident; onDone: () => void; onCancel: () => void }) {
  const choices = incident.status === 'RESOLVED' ? (['INVESTIGATING'] as IncidentStatus[]) : INCIDENT_STATUSES.filter((s) => s !== incident.status);
  const [status, setStatus] = useState<IncidentStatus>(choices[0]);
  const [note, setNote] = useState('');
  const c = useChange();
  return (
    <ConfirmDialog
      title={incident.status === 'RESOLVED' ? 'Reopen this incident?' : 'Change the status'}
      confirmLabel={incident.status === 'RESOLVED' ? 'Reopen' : 'Change status'}
      busy={c.busy}
      error={c.error}
      onCancel={onCancel}
      onConfirm={async () => {
        if (await c.run((requestId) => incidentsApi.setStatus(incident.id, { requestId, status, note: note.trim() || undefined, expectedVersion: incident.version }))) onDone();
      }}
    >
      <div className="space-y-3">
        <Field label="New status" hint={STATUS_HELP[status]}>
          <Select className={field} value={status} onChange={(e) => setStatus(e.target.value as IncidentStatus)}>
            {choices.map((s) => (
              <option key={s} value={s}>
                {s.toLowerCase()}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Internal note (optional, never shown to customers)">
          <textarea className={field} rows={3} maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <p className="text-xs text-slate-500">Changing the status tells no customer. Publish an update for that.</p>
      </div>
    </ConfirmDialog>
  );
}

function AssignDialog({ incident, onDone, onCancel }: { incident: Incident; onDone: () => void; onCancel: () => void }) {
  const people = useQuery({ queryKey: ['incident-people'], queryFn: incidentsApi.people });
  const [ownerId, setOwnerId] = useState(incident.owner?.id ?? '');
  const [responders, setResponders] = useState<string[]>(incident.responders.map((r) => r.id));
  const c = useChange();
  return (
    <ConfirmDialog
      title="Owner and responders"
      confirmLabel="Save"
      busy={c.busy}
      disabled={!ownerId}
      error={c.error}
      onCancel={onCancel}
      onConfirm={async () => {
        if (await c.run((requestId) => incidentsApi.assign(incident.id, { requestId, ownerId, responderIds: responders.filter((r) => r !== ownerId), expectedVersion: incident.version }))) onDone();
      }}
    >
      <div className="space-y-3">
        <Field label="Owner">
          <Select className={field} value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
            <option value="">Choose</option>
            {people.data?.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </Field>
        <fieldset>
          <legend className="text-xs font-medium text-slate-600">Responders</legend>
          {people.data
            ?.filter((p) => p.id !== ownerId)
            .map((p) => (
              <label key={p.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={responders.includes(p.id)} onChange={() => setResponders(responders.includes(p.id) ? responders.filter((r) => r !== p.id) : [...responders, p.id])} />
                {p.name}
              </label>
            ))}
        </fieldset>
      </div>
    </ConfirmDialog>
  );
}

function EditDialog({ incident, onDone, onCancel }: { incident: Incident; onDone: () => void; onCancel: () => void }) {
  const [title, setTitle] = useState(incident.title);
  const [severity, setSeverity] = useState<Severity>(incident.severity);
  const [impact, setImpact] = useState(incident.impactSummary ?? '');
  const [scope, setScope] = useState<ScopeDraft>({ services: incident.services, scope: incident.scope, companies: incident.companies });
  const c = useChange();
  return (
    <ConfirmDialog
      title={`Edit incident #${incident.number}`}
      confirmLabel="Save"
      busy={c.busy}
      disabled={title.trim().length < 3 || !scopeValid(scope)}
      error={c.error}
      onCancel={onCancel}
      onConfirm={async () => {
        if (await c.run((requestId) => incidentsApi.edit(incident.id, { requestId, title: title.trim(), severity, impactSummary: impact.trim() || undefined, expectedVersion: incident.version, ...scopeBody(scope) }))) onDone();
      }}
    >
      <div className="space-y-3">
        <Field label="Title (internal)">
          <input className={field} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label="Severity" hint={SEVERITY_HELP[severity]}>
          <Select className={field} value={severity} onChange={(e) => setSeverity(e.target.value as Severity)}>
            {SEVERITIES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
        </Field>
        <ScopePicker value={scope} onChange={setScope} />
        <Field label="Customer impact (internal until published)">
          <textarea className={field} rows={2} maxLength={1000} value={impact} onChange={(e) => setImpact(e.target.value)} />
        </Field>
      </div>
    </ConfirmDialog>
  );
}

/**
 * The approved path to customers: the admin writes the text for customers, sees exactly what they will read and where,
 * and ticks that it contains nothing internal.
 */
function PublishDialog({ incident, onDone, onCancel }: { incident: Incident; onDone: () => void; onCancel: () => void }) {
  const [body, setBody] = useState(incident.impactSummary ?? '');
  const [confirmed, setConfirmed] = useState(false);
  const c = useChange();
  const audience = incident.scope === 'ALL' ? 'everyone in every workspace' : `everyone in ${incident.companies.length} workspace${incident.companies.length === 1 ? '' : 's'} (${incident.companies.map((x) => x.name).join(', ')})`;
  return (
    <ConfirmDialog
      title="Publish a customer update"
      confirmLabel="Publish to customers"
      busy={c.busy}
      disabled={!confirmed || body.trim().length < 10}
      error={c.error}
      onCancel={onCancel}
      onConfirm={async () => {
        if (await c.run((requestId) => incidentsApi.publish(incident.id, { requestId, body: body.trim(), customerVisible: true }))) onDone();
      }}
    >
      <div className="space-y-3">
        <Field label="What customers will read" hint={`${body.trim().length} of 1000 characters. Write it fresh: notes and the internal title are never copied.`}>
          <textarea className={field} rows={4} maxLength={1000} value={body} onChange={(e) => setBody(e.target.value)} />
        </Field>
        <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm" aria-label="Preview">
          <p className="text-xs font-medium uppercase tracking-wide text-amber-900">Preview: banner in the app, status {incident.status.toLowerCase()}</p>
          <p className="mt-1 whitespace-pre-wrap text-slate-900">{body.trim() || 'Nothing written yet.'}</p>
        </div>
        <p className="text-xs text-slate-600">Shown to {audience}, while the incident is open and for a day after it is resolved.</p>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
          This text is written for customers and holds no internal detail, names or diagnostics.
        </label>
      </div>
    </ConfirmDialog>
  );
}

function NoteComposer({ id, onDone }: { id: string; onDone: () => void }) {
  const [body, setBody] = useState('');
  const c = useChange();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!body.trim()) return;
    if (await c.run((requestId) => incidentsApi.note(id, { requestId, body: body.trim() }))) {
      setBody('');
      onDone();
    }
  };
  return (
    <form onSubmit={submit} className="space-y-2">
      <label className="block">
        <span className="sr-only">Internal note</span>
        <textarea className={field} rows={2} maxLength={4000} placeholder="Internal note: what you tried, what you found. Never shown to customers." value={body} onChange={(e) => setBody(e.target.value)} />
      </label>
      <div className="flex items-center gap-2">
        <button type="submit" disabled={c.busy || !body.trim()} className={buttonClass('secondary', 'sm')}>
          {c.busy ? 'Adding…' : 'Add note'}
        </button>
        {c.error && <p className="text-sm text-red-700">{c.error}</p>}
      </div>
    </form>
  );
}

function LinkForm({ id, onDone }: { id: string; onDone: () => void }) {
  const [kind, setKind] = useState<'diagnosticIds' | 'conversationIds' | 'alertIds'>('diagnosticIds');
  const [value, setValue] = useState('');
  const c = useChange();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const v = value.trim();
    if (!v) return;
    if (await c.run((requestId) => incidentsApi.link(id, { requestId, [kind]: [v] }))) {
      setValue('');
      onDone();
    }
  };
  return (
    <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
      <label>
        <span className="sr-only">Link type</span>
        <Select className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
          <option value="diagnosticIds">Request ID</option>
          <option value="conversationIds">Support conversation ID</option>
          <option value="alertIds">Alert ID</option>
        </Select>
      </label>
      <label className="min-w-0 flex-1">
        <span className="sr-only">ID to link</span>
        <input className={field} value={value} onChange={(e) => setValue(e.target.value)} placeholder="Paste the ID" />
      </label>
      <button type="submit" disabled={c.busy || !value.trim()} className={buttonClass('secondary', 'sm')}>
        Link
      </button>
      {c.error && <p className="w-full text-sm text-red-700">{c.error}</p>}
    </form>
  );
}

function ReviewForm({ incident, onDone }: { incident: Incident; onDone: () => void }) {
  const r = incident.review;
  const [summary, setSummary] = useState(r?.summary ?? '');
  const [rootCause, setRootCause] = useState(r?.rootCause ?? '');
  const [factors, setFactors] = useState(r?.contributingFactors ?? '');
  const c = useChange();
  const valid = summary.trim().length >= 10 && rootCause.trim().length >= 10 && factors.trim().length >= 3;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await c.run((requestId) => incidentsApi.review(incident.id, { requestId, summary: summary.trim(), rootCause: rootCause.trim(), contributingFactors: factors.trim(), expectedVersion: r?.version ?? 0 }))) onDone();
  };
  return (
    <form onSubmit={submit} className="space-y-3">
      <Field label="What happened">
        <textarea className={field} rows={3} maxLength={4000} value={summary} onChange={(e) => setSummary(e.target.value)} />
      </Field>
      <Field label="Root cause">
        <textarea className={field} rows={2} maxLength={4000} value={rootCause} onChange={(e) => setRootCause(e.target.value)} />
      </Field>
      <Field label="Contributing factors">
        <textarea className={field} rows={2} maxLength={4000} value={factors} onChange={(e) => setFactors(e.target.value)} />
      </Field>
      <div className="flex items-center gap-2">
        <button type="submit" disabled={c.busy || !valid} className={buttonClass('primary', 'sm')}>
          {r ? 'Save the review' : 'Write the review'}
        </button>
        {r && <span className="text-xs text-slate-500">Version {r.version}, last saved {fmt(r.updatedAt)} by {r.updatedBy?.name}</span>}
        {c.error && <p className="text-sm text-red-700">{c.error}</p>}
      </div>
    </form>
  );
}

function ActionForm({ id, onDone }: { id: string; onDone: () => void }) {
  const people = useQuery({ queryKey: ['incident-people'], queryFn: incidentsApi.people });
  const [title, setTitle] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [dueOn, setDueOn] = useState('');
  const c = useChange();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await c.run((requestId) => incidentsApi.addAction(id, { requestId, title: title.trim(), ownerId, dueOn }))) {
      setTitle('');
      setDueOn('');
      onDone();
    }
  };
  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
      <label className="min-w-48 flex-1">
        <span className="block text-xs font-medium text-slate-600">Corrective action</span>
        <input className={field} value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label>
        <span className="block text-xs font-medium text-slate-600">Owner</span>
        <Select className={field} value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
          <option value="">Choose</option>
          {people.data?.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      </label>
      <label>
        <span className="block text-xs font-medium text-slate-600">Due</span>
        <input type="date" className={field} value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
      </label>
      <button type="submit" disabled={c.busy || title.trim().length < 3 || !ownerId || !dueOn} className={buttonClass('secondary', 'sm')}>
        Add action
      </button>
      {c.error && <p className="w-full text-sm text-red-700">{c.error}</p>}
    </form>
  );
}

const KIND_TEXT: Record<string, string> = {
  created: 'opened the incident',
  edited: 'edited the incident',
  acknowledged: 'acknowledged',
  assigned: 'changed the owner or responders',
  status: 'changed the status',
  note: 'added a note',
  linked: 'linked records',
  published: 'published a customer update',
  review: 'saved the review',
  action_added: 'added a corrective action',
  action_done: 'completed a corrective action',
  action_reopened: 'reopened a corrective action',
};

function timelineDetail(kind: string, data: Record<string, unknown> | null): ReactNode {
  if (!data) return null;
  if (kind === 'status') return `${String(data.from).toLowerCase()} → ${String(data.to).toLowerCase()}`;
  if (kind === 'created') return `${String(data.severity)}${data.fromAlert ? ', from an alert' : ''}`;
  return null;
}

/** One incident (Control Center release 8). */
export function IncidentDetailPage() {
  const navigate = useNavigate();
  const { incidentId = '' } = useParams();
  const client = useQueryClient();
  const toast = useToast();
  const [dialog, setDialog] = useState<'status' | 'assign' | 'edit' | 'publish' | null>(null);
  const q = useQuery({ queryKey: ['incident', incidentId], queryFn: () => incidentsApi.get(incidentId), enabled: !!incidentId });
  const ack = useChange();
  const toggle = useChange();
  const i = q.data;
  const refresh = (message?: string) => {
    setDialog(null);
    if (message) toast.show(message);
    void client.invalidateQueries({ queryKey: ['incident', incidentId] });
    void client.invalidateQueries({ queryKey: ['incidents'] });
  };

  if (q.isError) return <InlineError error={q.error} onRetry={() => void q.refetch()} />;
  if (!i) return <p className="text-sm text-slate-500">Loading…</p>;

  return (
    <div className="space-y-6">
      <p className="text-sm">
        <Link to="/incidents" className="text-sky-800 hover:underline">
          Incidents
        </Link>{' '}
        / #{i.number}
      </p>
      <PageHeader
        title={`#${i.number} ${i.title}`}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge status={i.severity} tone={SEVERITY_TONE[i.severity]} label={i.severity} />
            <StatusBadge status={i.status} tone={STATUS_TONE[i.status]} />
            <span>{serviceNames(i.services)}</span>
            <span>· {i.scope === 'ALL' ? 'all workspaces' : i.companies.map((c) => c.name).join(', ')}</span>
          </span>
        }
        actions={
          <span className="flex flex-wrap gap-2">
            {!i.acknowledgedAt && (
              <button type="button" className={buttonClass('primary')} disabled={ack.busy} onClick={() => void ack.run((requestId) => incidentsApi.acknowledge(i.id, { requestId })).then((done) => done && refresh('Acknowledged.'))}>
                Acknowledge
              </button>
            )}
            <button type="button" className={buttonClass('secondary')} onClick={() => setDialog('status')}>
              {i.status === 'RESOLVED' ? 'Reopen…' : 'Change status…'}
            </button>
            <button type="button" className={buttonClass('secondary')} onClick={() => setDialog('publish')}>
              Publish update…
            </button>
            <button type="button" className={buttonClass('ghost')} onClick={() => setDialog('assign')}>
              Owner…
            </button>
            <button type="button" className={buttonClass('ghost')} onClick={() => setDialog('edit')}>
              Edit…
            </button>
          </span>
        }
      />
      {ack.error && <p className="text-sm text-red-700">{ack.error}</p>}

      <dl className="grid gap-3 card p-4 text-sm sm:grid-cols-3">
        {[
          ['Owner', i.owner?.name ?? 'none'],
          ['Responders', i.responders.map((r) => r.name).join(', ') || 'none'],
          ['Opened by', i.createdBy?.name ?? 'n/a'],
          ['Started', fmt(i.startedAt)],
          ['Detected', fmt(i.detectedAt)],
          ['Acknowledged', fmt(i.acknowledgedAt)],
          ['Resolved', fmt(i.resolvedAt)],
          ['Customer impact (internal)', i.impactSummary ?? 'not written'],
        ].map(([k, v]) => (
          <div key={k}>
            <dt className="text-xs text-slate-500">{k}</dt>
            <dd className="text-slate-900">{v}</dd>
          </div>
        ))}
      </dl>

      <Section title="Customer updates" description="What affected customers have been told, newest last. Only these ever reach customers.">
        {i.updates.length === 0 ? (
          <p className="text-sm text-slate-500">Nothing published. Customers see no banner for this incident.</p>
        ) : (
          <ol className="space-y-2">
            {i.updates.map((u) => (
              <li key={u.id} className="card p-3 text-sm">
                <p className="text-xs text-slate-500">
                  {fmt(u.publishedAt)} · {u.status.toLowerCase()} · {u.publishedBy?.name}
                </p>
                <p className="mt-1 whitespace-pre-wrap">{u.body}</p>
              </li>
            ))}
          </ol>
        )}
      </Section>

      <Section title="Timeline (internal)" description="Never shown to customers.">
        <ol className="space-y-2 border-l border-slate-200 pl-4">
          {i.timeline.map((e) => (
            <li key={e.id} className="text-sm">
              <p className="text-xs text-slate-500">{fmt(e.at)}</p>
              <p>
                <span className="font-medium">{e.author?.name ?? 'Someone'}</span> {KIND_TEXT[e.kind] ?? e.kind}
                {timelineDetail(e.kind, e.data) && <span className="text-slate-600"> ({timelineDetail(e.kind, e.data)})</span>}
              </p>
              {e.body && <p className="mt-1 whitespace-pre-wrap rounded bg-slate-50 p-2 text-slate-800">{e.body}</p>}
            </li>
          ))}
        </ol>
        <NoteComposer id={i.id} onDone={() => refresh()} />
      </Section>

      <Section title="Related records" description="Alerts, support conversations and request IDs to look into.">
        <ul className="space-y-1 text-sm">
          {i.alerts.map((a) => (
            <li key={a.id}>
              Alert: {a.title} <StatusBadge status={a.status} /> <span className="text-xs text-slate-500">since {fmt(a.firstSeenAt)}</span>
            </li>
          ))}
          {i.conversations.map((c) => (
            <li key={c.id} {...rowOpenProps(() => navigate(`/support/${c.id}`))}>
              <Link to={`/support/${c.id}`} className="text-sky-800 hover:underline">
                Support conversation
              </Link>{' '}
              {c.companyName} <StatusBadge status={c.status} />
            </li>
          ))}
          {i.diagnosticIds.map((d) => (
            <li key={d}>
              <Link to={`/operations/trace?id=${encodeURIComponent(d)}`} className="font-mono text-sky-800 hover:underline">
                {d}
              </Link>
            </li>
          ))}
          {i.alerts.length + i.conversations.length + i.diagnosticIds.length === 0 && <li className="text-slate-500">Nothing linked yet.</li>}
        </ul>
        <LinkForm id={i.id} onDone={() => refresh('Linked.')} />
      </Section>

      <Section title="Post-incident review" description={i.status === 'RESOLVED' ? 'Root cause, contributing factors and what to change.' : 'Written once the incident is resolved.'}>
        {i.status === 'RESOLVED' ? <ReviewForm key={i.review?.version ?? 0} incident={i} onDone={() => refresh('Review saved.')} /> : <p className="text-sm text-slate-500">Resolve the incident to write its review.</p>}
      </Section>

      <Section title="Corrective actions" description="Each with an owner and a due date, tracked until done.">
        <Table caption="Corrective actions" head={<><th className={th}>Action</th><th className={th}>Owner</th><th className={th}>Due</th><th className={th}>State</th></>}>
          {i.actions.length === 0 && <EmptyRow cols={4}>No actions yet.</EmptyRow>}
          {i.actions.map((a) => (
            <tr key={a.id}>
              <td className={td}>{a.title}</td>
              <td className={td}>{a.owner?.name}</td>
              <td className={`${td} whitespace-nowrap`}>{a.dueOn}</td>
              <td className={td}>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={a.status === 'DONE'}
                    disabled={toggle.busy}
                    onChange={() => void toggle.run((requestId) => incidentsApi.setActionDone(i.id, a.id, { requestId, done: a.status !== 'DONE' })).then((ok) => ok && refresh())}
                  />
                  {a.status === 'DONE' ? `done ${fmt(a.doneAt)} by ${a.doneBy?.name}` : 'open'}
                </label>
              </td>
            </tr>
          ))}
        </Table>
        {toggle.error && <p className="text-sm text-red-700">{toggle.error}</p>}
        <ActionForm id={i.id} onDone={() => refresh('Action added.')} />
      </Section>

      {dialog === 'status' && <StatusDialog incident={i} onCancel={() => setDialog(null)} onDone={() => refresh('Status changed.')} />}
      {dialog === 'assign' && <AssignDialog incident={i} onCancel={() => setDialog(null)} onDone={() => refresh('Saved.')} />}
      {dialog === 'edit' && <EditDialog incident={i} onCancel={() => setDialog(null)} onDone={() => refresh('Saved.')} />}
      {dialog === 'publish' && <PublishDialog incident={i} onCancel={() => setDialog(null)} onDone={() => refresh('Published to customers.')} />}
    </div>
  );
}
