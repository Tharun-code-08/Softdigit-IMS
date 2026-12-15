import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { OnCallSection } from '@/components/OnCallSection';
import { EmptyRow, ReasonedAction, Section, Table, td, tdNum, th, thNum } from '@/components/OpsBits';
import { buttonClass } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { InlineError } from '@/components/ui/InlineError';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/api';
import { adminLink } from '@/lib/safe-redirect';
import { opsApi, when, type AlertRules, type OpsAlert, type RulesView } from '@/lib/ops-api';

const TABS = [
  { id: 'live', label: 'Open' },
  { id: 'resolved', label: 'Resolved' },
  { id: 'all', label: 'All' },
] as const;
type Tab = (typeof TABS)[number]['id'];

/** The note is the reason here: what the admin is doing about it. One send per click. */
function AcknowledgeDialog({ alert, onDone, onCancel }: { alert: OpsAlert; onDone: () => void; onCancel: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <ConfirmDialog
      title={`Acknowledge "${alert.title}"?`}
      confirmLabel="Acknowledge"
      reason={{ label: 'What you are doing about it', required: true, maxLength: 500 }}
      busy={busy}
      error={error}
      onCancel={onCancel}
      onConfirm={async (note) => {
        if (note.length < 3) return setError('Write at least 3 characters.');
        setBusy(true);
        setError(null);
        try {
          await opsApi.acknowledge(alert.id, note);
          onDone();
        } catch (e) {
          setError(errorMessage(e));
        } finally {
          setBusy(false);
        }
      }}
    >
      <p>You take ownership: the other admin sees your name and note. The alert still closes by itself once the problem is gone.</p>
    </ConfirmDialog>
  );
}

function RulesEditor({ view, onDone, onCancel }: { view: RulesView; onDone: () => void; onCancel: () => void }) {
  const [draft, setDraft] = useState<AlertRules>(() => structuredClone(view.rules));
  const set = (id: string, patch: Partial<{ enabled: boolean; threshold: number }>) => setDraft((d) => ({ ...d, rules: { ...d.rules, [id]: { ...d.rules[id], ...patch } } }));
  const problems = Object.entries(view.catalogue).filter(([id, spec]) => !spec.fixed && (!Number.isInteger(draft.rules[id]?.threshold) || draft.rules[id].threshold < spec.min || draft.rules[id].threshold > spec.max));
  const sustainOk = Number.isInteger(draft.sustainChecks) && draft.sustainChecks >= 1 && draft.sustainChecks <= 12;
  const cooldownOk = Number.isInteger(draft.cooldownMinutes) && draft.cooldownMinutes >= 5 && draft.cooldownMinutes <= 1440;
  const valid = problems.length === 0 && sustainOk && cooldownOk;
  const input = 'w-24 rounded-md border border-slate-300 bg-white px-2 py-1 text-right tabular-nums';

  return (
    <ReasonedAction
      title="Alert rules"
      confirmLabel="Save rules"
      disabled={!valid}
      run={(reason, requestId) => opsApi.setRules({ ...draft, reason, requestId })}
      onDone={onDone}
      onCancel={onCancel}
    >
      <div className="space-y-3">
        <div className="flex flex-wrap gap-4">
          <label className="text-sm">
            <span className="block">Problem must last (checks, 5 min apart)</span>
            <input type="number" min={1} max={12} value={draft.sustainChecks} aria-invalid={!sustainOk} onChange={(e) => setDraft({ ...draft, sustainChecks: Number(e.target.value) })} className={input} />
          </label>
          <label className="text-sm">
            <span className="block">Quiet reopen window (minutes)</span>
            <input type="number" min={5} max={1440} value={draft.cooldownMinutes} aria-invalid={!cooldownOk} onChange={(e) => setDraft({ ...draft, cooldownMinutes: Number(e.target.value) })} className={input} />
          </label>
        </div>
        <div className="max-h-72 overflow-y-auto rounded-md border border-slate-200">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Rules</caption>
            <thead className="bg-slate-50 text-xs text-slate-500">
              <tr>
                <th className={th}>On</th>
                <th className={th}>Rule</th>
                <th className={thNum}>Threshold</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {Object.entries(view.catalogue).map(([id, spec]) => {
                const bad = problems.some(([p]) => p === id);
                return (
                  <tr key={id}>
                    <td className={td}>
                      <input type="checkbox" aria-label={`${spec.label} on`} checked={draft.rules[id]?.enabled ?? true} onChange={(e) => set(id, { enabled: e.target.checked })} />
                    </td>
                    <td className={td}>
                      {spec.label} <StatusBadge status={spec.severity} tone={spec.severity === 'CRITICAL' ? 'danger' : 'warning'} label={spec.severity.toLowerCase()} />
                    </td>
                    <td className={tdNum}>
                      {spec.fixed ? (
                        <span className="text-xs text-slate-500">any</span>
                      ) : (
                        <label className="inline-flex items-center gap-1">
                          <span className="sr-only">{spec.label} threshold</span>
                          {spec.below && <span className="text-xs text-slate-500">below</span>}
                          <input type="number" min={spec.min} max={spec.max} value={draft.rules[id]?.threshold ?? spec.threshold} aria-invalid={bad} onChange={(e) => set(id, { threshold: Number(e.target.value) })} className={`${input} ${bad ? 'border-red-500' : ''}`} />
                          <span className="text-xs text-slate-500">{spec.unit}</span>
                        </label>
                      )}
                      {bad && <span className="block text-xs text-red-700">{spec.min} to {spec.max}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </ReasonedAction>
  );
}

/**
 * Operations alerts (Control Center release 7): an alert opens only when a problem lasts, a lasting problem stays one
 * alert, and only a newly opened alert notifies. Acknowledging takes ownership.
 */
export function AlertsPage() {
  const client = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('live');
  const [ack, setAck] = useState<OpsAlert | null>(null);
  const [editing, setEditing] = useState(false);
  const alerts = useQuery({ queryKey: ['ops', 'alerts', tab], queryFn: () => opsApi.alerts(tab), refetchInterval: 60_000 });
  const rules = useQuery({ queryKey: ['ops', 'rules'], queryFn: opsApi.rules });
  const refresh = () => void client.invalidateQueries({ queryKey: ['ops'] });
  const r = rules.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Alerts"
        description={r ? `An alert opens after ${r.rules.sustainChecks} check(s) in a row (${r.rules.sustainChecks * 5} minutes). A problem back within ${r.rules.cooldownMinutes} minutes reopens its alert without a new notification.` : 'Sustained problems only.'}
        actions={
          <button type="button" disabled={!r} onClick={() => setEditing(true)} className={buttonClass('secondary')}>
            Edit rules…
          </button>
        }
      />
      {rules.isError && <InlineError error={rules.error} onRetry={() => void rules.refetch()} />}

      <div role="tablist" aria-label="Alert status" className="flex gap-1">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)} className={buttonClass(tab === t.id ? 'primary' : 'ghost', 'sm')}>
            {t.label}
          </button>
        ))}
      </div>

      <Section title={TABS.find((t) => t.id === tab)!.label}>
        {alerts.isError ? (
          <InlineError error={alerts.error} onRetry={() => void alerts.refetch()} />
        ) : (
          <Table
            caption="Alerts"
            head={
              <>
                <th className={th}>Alert</th>
                <th className={th}>Status</th>
                <th className={th}>Seen</th>
                <th className={thNum}>Checks</th>
                <th className={th}>Owner</th>
                <th className={th}>
                  <span className="sr-only">Actions</span>
                </th>
              </>
            }
          >
            {alerts.isPending && <EmptyRow cols={6}>Loading…</EmptyRow>}
            {alerts.data?.length === 0 && <EmptyRow cols={6}>{tab === 'live' ? 'No open alerts.' : 'Nothing here.'}</EmptyRow>}
            {alerts.data?.map((a) => (
              <tr key={a.id}>
                <td className={td}>
                  <span className="font-medium text-slate-900">{a.title}</span>{' '}
                  <StatusBadge status={a.severity} tone={a.severity === 'CRITICAL' ? 'danger' : 'warning'} label={a.severity.toLowerCase()} />
                  <span className="block text-xs text-slate-600">{a.observed}</span>
                  <span className="block text-xs text-slate-500">{a.ruleLabel}</span>
                </td>
                <td className={td}>
                  <StatusBadge status={a.status} tone={a.status === 'OPEN' ? 'danger' : a.status === 'ACKNOWLEDGED' ? 'info' : 'success'} />
                </td>
                <td className={`${td} text-xs`}>
                  First {when(a.firstSeenAt)}
                  <br />
                  Last {when(a.lastSeenAt)}
                  {a.resolvedAt && (
                    <>
                      <br />
                      Resolved {when(a.resolvedAt)}
                    </>
                  )}
                </td>
                <td className={tdNum}>{a.occurrences}</td>
                <td className={`${td} text-xs`}>
                  {a.acknowledgedBy ? (
                    <>
                      {a.acknowledgedBy}
                      {a.acknowledgeNote && <span className="block text-slate-600">{a.acknowledgeNote}</span>}
                    </>
                  ) : (
                    'Nobody yet'
                  )}
                </td>
                <td className={`${td} whitespace-nowrap`}>
                  {adminLink(a.actionUrl) && (
                    <Link to={adminLink(a.actionUrl)!} className={buttonClass('ghost', 'sm')}>
                      Look into it
                    </Link>
                  )}
                  {a.status !== 'RESOLVED' && (
                    <Link to={`/incidents?fromAlert=${encodeURIComponent(a.id)}&title=${encodeURIComponent(a.title)}`} className={buttonClass('ghost', 'sm')}>
                      Open incident
                    </Link>
                  )}
                  {a.status === 'OPEN' && (
                    <button type="button" className={buttonClass('secondary', 'sm')} onClick={() => setAck(a)}>
                      Acknowledge…
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Section>

      <OnCallSection />

      {ack && (
        <AcknowledgeDialog
          alert={ack}
          onCancel={() => setAck(null)}
          onDone={() => {
            setAck(null);
            toast.show('Alert acknowledged.');
            refresh();
          }}
        />
      )}
      {editing && r && (
        <RulesEditor
          view={r}
          onCancel={() => setEditing(false)}
          onDone={() => {
            setEditing(false);
            toast.show('Alert rules saved.');
            refresh();
          }}
        />
      )}
    </div>
  );
}
