import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

type Performance = { observedResponses: string; averageMs: number | null; errorRate: number | null; requestsPerMinute: number; latency: { method: string; p50: number | null; p95: number | null; p99: number | null }; statuses: { status: number; requests: string }[]; endpoints: { endpoint: string; requests: string; average_ms: number }[] };
type Alerts = { items: { id: string; category?: string; resource: string; threshold: number; observed: string; quotaLimit: string; status: string; createdAt: string }[]; nextCursor: string | null };
type Timeline = { items: { id: string; category: string; metric: string; durationMs: number; occurredAt: string; dimensions: Record<string, string | number> }[]; truncated: boolean };
const unwrap = <T,>(value: { data?: T } | T): T => (value && typeof value === 'object' && 'data' in value ? value.data : value) as T;

export function AdminUsageOperations({ companyId, days = 7 }: { companyId: string; days?: number }) {
  const base = `/platform/tenant-usage/${encodeURIComponent(companyId)}`;
  const client = useQueryClient();
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [correlation, setCorrelation] = useState(''); const [selected, setSelected] = useState('');
  const [validation, setValidation] = useState('');
  const performance = useQuery({ queryKey: ['operator-usage-performance', companyId, days], queryFn: async () => unwrap<Performance>((await api.get(`${base}/performance`, { params: { days } })).data), staleTime: 30000, retry: false });
  const alerts = useQuery({ queryKey: ['operator-usage-alerts', companyId, cursors.at(-1)], queryFn: async () => unwrap<Alerts>((await api.get(`${base}/alerts`, { params: { after: cursors.at(-1) } })).data), staleTime: 15000, retry: false });
  const timeline = useQuery({ queryKey: ['operator-usage-correlation', companyId, selected], enabled: !!selected, queryFn: async () => unwrap<Timeline>((await api.get(`${base}/correlations/${selected}`)).data), retry: false });
  const acknowledge = useMutation({ mutationFn: (id: string) => api.post(`${base}/alerts/${id}/acknowledge`), onSuccess: () => client.invalidateQueries({ queryKey: ['operator-usage-alerts', companyId] }) });
  const observed = performance.data;
  const latency = (value: number | null) => value === null ? 'No observations' : `≤ ${value.toLocaleString()} ms`;
  return <div className="space-y-6">
    <section className="space-y-3 rounded-lg border p-4"><h2 className="text-lg font-semibold">API performance</h2>
      {performance.isPending && <p>Loading performance…</p>}{performance.isError && <p role="alert">Performance could not be loaded.</p>}
      {observed?.latency && <><p>{observed.observedResponses} observed responses · {observed.requestsPerMinute.toFixed(2)} requests/minute</p><p>Mean: {observed.averageMs === null ? 'No observations' : `${observed.averageMs.toFixed(1)} ms`} · 4xx/5xx rate: {observed.errorRate === null ? 'No observations' : `${(observed.errorRate * 100).toFixed(2)}%`}</p><p>P50 {latency(observed.latency.p50)} · P95 {latency(observed.latency.p95)} · P99 {latency(observed.latency.p99)}</p><p className="text-sm text-muted-foreground">Percentiles are histogram upper bounds. Response observations can lag admitted requests.</p>
      <div className="overflow-auto"><table className="w-full text-left text-sm"><caption>Slowest observed endpoints (up to 50)</caption><thead><tr><th>Endpoint</th><th>Responses</th><th>Mean ms</th></tr></thead><tbody>{observed.endpoints.map((row) => <tr key={row.endpoint}><td>{row.endpoint}</td><td>{row.requests}</td><td>{row.average_ms?.toFixed(1)}</td></tr>)}</tbody></table></div><p>{observed.statuses.map((row) => `${row.status}: ${row.requests}`).join(' · ') || 'No status observations in this period.'}</p></>}
    </section>
    <section className="space-y-3 rounded-lg border p-4"><h2 className="text-lg font-semibold">Usage alerts</h2>{alerts.isPending && <p>Loading alerts…</p>}{alerts.isError && <p role="alert">Alerts could not be loaded.</p>}{acknowledge.isError && <p role="alert">Acknowledgement failed. Try again.</p>}
      {alerts.data?.items && <><div className="overflow-auto"><table className="w-full text-left text-sm"><thead><tr><th>Resource</th><th>Threshold</th><th>Observed / limit</th><th>Status</th><th>Detected</th><th>Action</th></tr></thead><tbody>{alerts.data.items.map((row) => <tr key={row.id}><td>{row.resource.replaceAll('_', ' ')}</td><td>{row.threshold}{row.category === 'operational' ? '' : '%'}</td><td>{row.observed} / {row.quotaLimit}</td><td>{row.status}</td><td>{new Date(row.createdAt).toLocaleString()}</td><td>{row.status === 'OPEN' && <button className="underline" disabled={acknowledge.isPending} onClick={() => acknowledge.mutate(row.id)}>Acknowledge</button>}</td></tr>)}</tbody></table></div>{!alerts.data.items.length && <p>No alerts recorded.</p>}<div className="flex gap-4"><button disabled={cursors.length === 1} onClick={() => setCursors((rows) => rows.slice(0, -1))}>Previous alerts</button><button disabled={!alerts.data.nextCursor} onClick={() => setCursors((rows) => [...rows, alerts.data!.nextCursor!])}>Next alerts</button></div></>}
    </section>
    <section className="space-y-3 rounded-lg border p-4"><h2 className="text-lg font-semibold">Operation timeline</h2><form onSubmit={(event) => { event.preventDefault(); if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(correlation)) { setValidation('Enter a valid correlation UUID.'); return; } setValidation(''); setSelected(correlation); }}><label>Correlation ID <input className="rounded border p-2" value={correlation} onChange={(event) => setCorrelation(event.target.value)} /></label><button className="ml-3 underline" type="submit">Find operation</button></form>{validation && <p role="alert">{validation}</p>}{timeline.isFetching && <p>Loading timeline…</p>}{timeline.isError && <p role="alert">Timeline could not be loaded.</p>}{timeline.data && <><ol className="space-y-2">{timeline.data.items.map((item) => <li key={item.id}>{new Date(item.occurredAt).toLocaleString()} · {item.category} · {item.metric} · {item.durationMs} ms{item.dimensions.jobType ? ` · ${item.dimensions.jobType}` : ''}</li>)}</ol>{!timeline.data.items.length && <p>No observations found in your organisation.</p>}{timeline.data.truncated && <p>The first 100 observations are shown.</p>}</>}</section>
  </div>;
}
