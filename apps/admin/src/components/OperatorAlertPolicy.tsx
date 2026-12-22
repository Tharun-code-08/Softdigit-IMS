import { useState } from 'react';
import { ReasonedAction } from '@/components/OpsBits';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage, unwrap } from '@/lib/api';
import { Select } from '@/components/ui/Select';

const METRICS = {
  api_requests: 'API requests', api_errors_percent: 'API error percentage', api_p95_ms: 'API P95 latency (ms)',
  workflow_failures: 'Failed workflow attempts', job_failures: 'Failed job attempts', integration_failures: 'Failed integration attempts',
} as const;
type Metric = keyof typeof METRICS;
type Rule = { threshold: number; minimumSamples: number; severity: 'WARNING' | 'CRITICAL' };
type Rules = Partial<Record<Metric, Rule | null>>;

export function OperatorAlertPolicy({ companyId }: { companyId: string }) {
  const client = useQueryClient(); const base = `/platform/tenant-usage/${encodeURIComponent(companyId)}/alert-policy`;
  const query = useQuery({ queryKey: ['operator-alert-policy', companyId], queryFn: async () => unwrap<{ rules: Rules; version?: string | null }>((await api.get(base)).data), retry: false });
  const [metric, setMetric] = useState<Metric>('api_requests');
  const [threshold, setThreshold] = useState(''); const [minimum, setMinimum] = useState('10'); const [severity, setSeverity] = useState<Rule['severity']>('WARNING');
  const [pending, setPending] = useState<Rules | null>(null);
  const saved = () => { setPending(null); void client.invalidateQueries({ queryKey: ['operator-alert-policy', companyId] }); };
  // Saves go through a reason dialog, once per dialog, and are refused over a newer change (release 11).
  const choose = (key: Metric, rule?: Rule | null) => { setMetric(key); setThreshold(rule ? String(rule.threshold) : ''); setMinimum(rule ? String(rule.minimumSamples) : '10'); setSeverity(rule?.severity ?? 'WARNING'); };
  return <section className="my-6 space-y-3 rounded-lg border p-4"><h2 className="text-lg font-semibold">Operational alert rules</h2><p>Rules evaluate the last completed UTC hour. Minimum sample sizes prevent small traffic samples from producing noisy alerts.</p>
    {query.isPending && <p>Loading alert rules…</p>}{query.isError && <p role="alert">{errorMessage(query.error)}</p>}
    {query.data && <><form className="flex flex-wrap items-end gap-3" onSubmit={(event) => { event.preventDefault(); setPending({ ...query.data.rules, [metric]: { threshold: Number(threshold), minimumSamples: Number(minimum), severity } }); }}>
      <label className="grid gap-1">Metric<Select className="rounded border p-2" value={metric} onChange={(event) => { const selected = event.target.value as Metric; choose(selected, query.data.rules[selected]); }}>{Object.entries(METRICS).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</Select></label>
      <label className="grid gap-1">Alert at<input className="rounded border p-2" required type="number" step="1" min="1" max={metric === 'api_errors_percent' ? 100 : 1000000000} value={threshold} onChange={(event) => setThreshold(event.target.value)} /></label>
      <label className="grid gap-1">Minimum observations<input className="rounded border p-2" required type="number" step="1" min="1" max="1000000000" value={minimum} onChange={(event) => setMinimum(event.target.value)} /></label>
      <label className="grid gap-1">Severity<Select className="rounded border p-2" value={severity} onChange={(event) => setSeverity(event.target.value as Rule['severity'])}><option value="WARNING">Warning</option><option value="CRITICAL">Critical</option></Select></label>
      <button className="rounded border p-2" disabled={pending !== null} type="submit">Save rule</button>
    </form>
    <div className="overflow-auto"><table className="w-full text-left text-sm"><thead><tr><th>Metric</th><th>Threshold</th><th>Minimum observations</th><th>Severity</th><th>Actions</th></tr></thead><tbody>{(Object.keys(query.data.rules) as Metric[]).map((key) => { const rule = query.data.rules[key]; return <tr key={key}><td>{METRICS[key]}</td><td>{rule?.threshold ?? 'Disabled'}</td><td>{rule?.minimumSamples ?? '—'}</td><td>{rule?.severity ?? '—'}</td><td><button className="mr-3 underline" onClick={() => choose(key, rule)}>Edit {METRICS[key]}</button>{rule && <button className="underline" disabled={pending !== null} onClick={() => setPending({ ...query.data.rules, [key]: null })}>Disable {METRICS[key]}</button>}</td></tr>; })}</tbody></table></div>
    {!Object.keys(query.data.rules).length && <p>No operational rules configured.</p>}</>}
    {pending && query.data && <ReasonedAction title="Save the alert rules for this shop?" confirmLabel="Save rules" run={async (reason, requestId) => unwrap((await api.put(base, { value: pending, reason, requestId, expectedVersion: query.data.version ?? null })).data)} onDone={saved} onCancel={() => setPending(null)}><p className="text-sm text-slate-700">Open operational alerts for this shop are closed; the new rules apply from the next hour.</p></ReasonedAction>}
  </section>;
}
