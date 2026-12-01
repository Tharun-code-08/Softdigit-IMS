import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { formatRegionalDateTime } from '@/lib/format-money';

type Activity = {
  snapshot: { ready: boolean; dirty: boolean; scannedAt: string | null; error: string | null };
  users: { total: number; enabled: number; disabled: number; recentActive: number } | null;
  lastActivityAt: string | null;
  storage: { allocatedBytes: string; verifiedActiveBytes: string | null; coverage: string; categories: { category: string; status: string; allocatedBytes: string; objects: number }[]; largest: { id: string; category: string; allocatedBytes: string; status: string }[]; growth: { bucket: string; metric: string; bytes: string }[] };
  documentActivity: { total: string | null; definition: string; daily: { kind: string; day: string; count: string }[] };
  operationStates: { category: string; status: string; count: number }[];
  executions: { category: string; metric: string; quantity: string; durationMs: string }[];
  integrations: { status: string; count: string; attempts: string; lastUpdatedAt: string }[];
  connections: { id: string; kind: string; lastTestOk: boolean | null; lastTestedAt: string | null }[];
  connectionsTruncated: boolean;
};
type Operations = { items: { id: string; jobType: string; category: string; status: string; attempts: number; correlationId: string; queuedAt: string; startedAt: string | null; finishedAt: string | null; durationMs: number | null }[]; nextCursor: string | null };
type Loader = (path: string, params: Record<string, unknown>) => Promise<unknown>;
type History = { items: { id: string; bucket: string; quantity: string }[]; nextCursor: string | null; definition: string };
const selectClass = 'h-9 rounded-md border border-input bg-background px-3 text-sm font-normal';
const labelClass = 'flex flex-col gap-1 text-sm font-medium';
const captionClass = 'mb-2 text-left text-sm font-medium';
const number = (value: string | number | null | undefined) => value == null ? 'Not verified yet' : Number(value).toLocaleString();
export function UsageActivity({ scopeKey, days, load }: { scopeKey: string; days: number; load: Loader }) {
  const [category, setCategory] = useState(''); const [status, setStatus] = useState('');
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [resource, setResource] = useState('api_requests'); const [period, setPeriod] = useState('day');
  const [historyCursors, setHistoryCursors] = useState<(string | undefined)[]>([undefined]);
  const history = useQuery({ queryKey: ['usage-history', scopeKey, days, resource, period, historyCursors.at(-1)], queryFn: async () => await load('/history', { days, resource, period, after: historyCursors.at(-1), limit: 100 }) as History, staleTime: 30000, retry: false });
  const overview = useQuery({ queryKey: ['usage-activity', scopeKey, days], queryFn: async () => await load('/activity', { days }) as Activity, refetchInterval: 30000, retry: false });
  const operations = useQuery({ queryKey: ['usage-operation-list', scopeKey, days, category, status, cursors.at(-1)], queryFn: async () => await load('/operations', { days, category: category || undefined, status: status || undefined, after: cursors.at(-1), limit: 25 }) as Operations, refetchInterval: 15000, retry: false });
  const data = overview.data;
  const documents = new Map<string, number>();
  for (const row of data?.documentActivity.daily ?? []) documents.set(row.day, (documents.get(row.day) ?? 0) + Number(row.count));
  const points = [...documents].sort(([a], [b]) => a.localeCompare(b));
  const maximum = Math.max(1, ...points.map(([, count]) => count));
  return <section className="space-y-5 rounded-xl border bg-card p-4">
    <h2 className="text-lg font-semibold">Activity, storage and executions</h2>
    <div className="flex flex-wrap gap-3"><label className={labelClass}>Historical resource <select className={selectClass} value={resource} onChange={(event) => { setResource(event.target.value); setHistoryCursors([undefined]); }}>{['api_requests', 'workflow_executions', 'background_jobs', 'storage_bytes'].map((value) => <option key={value} value={value}>{value.replaceAll('_', ' ')}</option>)}</select></label><label className={labelClass}>History interval <select className={selectClass} value={period} onChange={(event) => { setPeriod(event.target.value); setHistoryCursors([undefined]); }}><option value="day">Daily</option><option value="month">Monthly</option></select></label></div>
    {history.isPending && <p>Loading usage history…</p>}{history.isError && <p role="alert">Usage history could not be loaded.</p>}
    {history.data?.items && <><p>{history.data.definition}</p><div className="overflow-auto"><table className="w-full text-left text-sm"><caption className={captionClass}>Historical usage in UTC</caption><thead><tr><th>Period</th><th>Quantity</th></tr></thead><tbody>{history.data.items.map((row) => <tr key={row.id}><td>{row.bucket}</td><td>{number(row.quantity)}</td></tr>)}</tbody></table></div>{!history.data.items.length && <p>No historical usage in this period.</p>}<div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" disabled={historyCursors.length === 1} onClick={() => setHistoryCursors((rows) => rows.slice(0, -1))}>Previous history</Button><Button size="sm" variant="outline" disabled={!history.data.nextCursor} onClick={() => setHistoryCursors((rows) => [...rows, history.data!.nextCursor!])}>Next history</Button></div></>}
    {overview.isPending && <p role="status">Loading source activity…</p>}
    {overview.isError && <p role="alert">Activity is unavailable. Try again.</p>}
    {data && <>
      <p>Source snapshot: {data.snapshot.scannedAt ? formatRegionalDateTime(data.snapshot.scannedAt) : 'Waiting for reconciliation'}{data.snapshot.dirty ? ' · refresh pending' : ''}{data.snapshot.error ? ' · refresh failed; previous data retained' : ''}</p>
      {!data.snapshot.ready && <p>Source totals have not been verified. They will appear after background reconciliation.</p>}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1 rounded-lg border p-3 text-sm"><h3 className="font-medium">Users</h3><p>{number(data.users?.total)} total · {number(data.users?.enabled)} enabled · {number(data.users?.disabled)} disabled</p><p>{number(data.users?.recentActive)} logged in during this period</p></div>
        <div className="space-y-1 rounded-lg border p-3 text-sm"><h3 className="font-medium">Document transactions</h3><p>{number(data.documentActivity.total)}</p><p className="text-sm">{data.documentActivity.definition}</p></div>
        <div className="space-y-1 rounded-lg border p-3 text-sm"><h3 className="font-medium">Tracked storage</h3><p>{number(data.storage.allocatedBytes)} bytes allocated</p><p>{number(data.storage.verifiedActiveBytes)} verified active bytes</p><p>{data.storage.coverage === 'initialized' ? 'Storage baseline initialized' : 'Historical storage initialization required'}</p></div>
        <div className="space-y-1 rounded-lg border p-3 text-sm"><h3 className="font-medium">Last recorded activity</h3><p>{data.lastActivityAt ? formatRegionalDateTime(data.lastActivityAt) : 'No verified activity'}</p></div>
      </div>
      {!!points.length && <figure><figcaption className={captionClass}>Document headers created per UTC day</figcaption><svg viewBox="0 0 600 130" role="img" aria-label="Daily document activity" className="h-36 w-full">{points.map(([day, count], index) => <g key={day}><title>{day}: {count}</title><rect x={index * 600 / points.length} y={120 - count / maximum * 110} width={Math.max(1, 600 / points.length - 3)} height={count / maximum * 110} fill="#2563eb" /></g>)}</svg></figure>}
      <div className="overflow-auto"><table className="w-full text-left text-sm"><caption className={captionClass}>Execution metrics in the selected period</caption><thead><tr><th>Category</th><th>Metric</th><th>Count / value</th><th>Total duration ms</th></tr></thead><tbody>{data.executions.map((row) => <tr key={row.category + row.metric}><td>{row.category}</td><td>{row.metric}</td><td>{number(row.quantity)}</td><td>{number(row.durationMs)}</td></tr>)}</tbody></table>{!data.executions.length && <p>No execution observations in this period.</p>}</div>
      <div className="overflow-auto"><table className="w-full text-left text-sm"><caption className={captionClass}>Latest recorded operation states (all dates)</caption><thead><tr><th>Category</th><th>Status</th><th>Operations</th></tr></thead><tbody>{data.operationStates.map((row) => <tr key={row.category + row.status}><td>{row.category}</td><td>{row.status}</td><td>{row.count}</td></tr>)}</tbody></table></div>
      <div className="overflow-auto"><table className="w-full text-left text-sm"><caption className={captionClass}>Storage categories and largest tracked objects</caption><thead><tr><th>Category / object ID</th><th>Status</th><th>Bytes</th></tr></thead><tbody>{data.storage.categories.map((row, index) => <tr key={'category' + index}><td>{row.category} · {row.objects} objects</td><td>{row.status}</td><td>{number(row.allocatedBytes)}</td></tr>)}{data.storage.largest.map((row) => <tr key={row.id}><td>{row.category} · {row.id}</td><td>{row.status}</td><td>{number(row.allocatedBytes)}</td></tr>)}</tbody></table></div>
      <div className="overflow-auto"><table className="w-full text-left text-sm"><caption className={captionClass}>Integration activity</caption><thead><tr><th>Status</th><th>Operations</th><th>Attempts</th><th>Last update</th></tr></thead><tbody>{data.integrations.map((row) => <tr key={row.status}><td>{row.status}</td><td>{row.count}</td><td>{row.attempts}</td><td>{formatRegionalDateTime(row.lastUpdatedAt)}</td></tr>)}</tbody></table>{!data.integrations.length && <p>No integration operations recorded in this period.</p>}</div>
      <ul>{data.connections.map((row) => <li key={row.id}>{row.kind} · {row.lastTestOk === null ? 'Not tested' : row.lastTestOk ? 'Last test passed' : 'Last test failed'} · {row.lastTestedAt ? formatRegionalDateTime(row.lastTestedAt) : 'No test timestamp'}</li>)}</ul>{data.connectionsTruncated && <p>Showing the first 50 integration connections.</p>}
    </>}
    <h3 className="font-semibold">Execution history</h3>
    <div className="flex flex-wrap gap-3"><label className={labelClass}>Execution category <select className={selectClass} value={category} onChange={(event) => { setCategory(event.target.value); setCursors([undefined]); }}><option value="">All categories</option>{['job', 'workflow', 'integration'].map((value) => <option key={value}>{value}</option>)}</select></label>
      <label className={labelClass}>Execution status <select className={selectClass} value={status} onChange={(event) => { setStatus(event.target.value); setCursors([undefined]); }}><option value="">All statuses</option>{['QUEUED', 'RUNNING', 'COMPLETED', 'RETRYING', 'FAILED', 'CANCELLED', 'STALE'].map((value) => <option key={value}>{value}</option>)}</select></label></div>
    {operations.isPending && <p role="status">Loading execution history…</p>}{operations.isError && <p role="alert">Execution history could not be loaded.</p>}
    {operations.data && <><div className="overflow-auto"><table className="w-full text-left text-sm"><thead><tr><th>Type</th><th>Status</th><th>Attempts</th><th>Queued</th><th>Duration ms</th><th>Correlation ID</th></tr></thead><tbody>{operations.data.items.map((row) => <tr key={row.id}><td>{row.category} · {row.jobType}</td><td>{row.status}</td><td>{row.attempts}</td><td>{formatRegionalDateTime(row.queuedAt)}</td><td>{number(row.durationMs)}</td><td className="break-all">{row.correlationId}</td></tr>)}</tbody></table></div>{!operations.data.items.length && <p>No executions match these filters.</p>}<div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" disabled={cursors.length === 1} onClick={() => setCursors((rows) => rows.slice(0, -1))}>Previous executions</Button><Button size="sm" variant="outline" disabled={!operations.data.nextCursor} onClick={() => setCursors((rows) => [...rows, operations.data!.nextCursor!])}>Next executions</Button></div></>}
  </section>;
}

