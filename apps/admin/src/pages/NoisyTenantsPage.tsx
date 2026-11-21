import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api, unwrap, errorMessage } from '@/lib/api';
type Result = { window: string; items: { companyId: string; requests: string }[]; nextCursor: string | null };
export function NoisyTenantsPage() {
  const [threshold, setThreshold] = useState('');
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const after = cursors[cursors.length - 1];
  const query = useQuery({ queryKey: ['noisy-tenants', threshold, after], enabled: /^\d+$/.test(threshold) && Number(threshold) > 0, queryFn: async () => unwrap<Result>((await api.get('/platform/tenant-usage', { params: { threshold, after } })).data), retry: false });
  return <section className="space-y-4"><h1 className="text-2xl font-semibold">Noisy tenants</h1><p>API request totals for the last completed UTC hour. Only tenant identifiers and operational counts are shown.</p><label className="flex items-center gap-2 text-sm">Minimum requests <input aria-label="Minimum requests" className="w-28 rounded-md border border-slate-300 px-2 py-1.5" type="number" min="1" value={threshold} onChange={(event) => { setThreshold(event.target.value); setCursors([undefined]); }} /></label>{query.isFetching && <p>Loading…</p>}{query.isError && <p role="alert">{errorMessage(query.error)}</p>}{query.data && <><p>Window: {new Date(query.data.window).toLocaleString()}</p><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr><th>Tenant</th><th>Requests</th></tr></thead><tbody>{query.data.items.map((row) => <tr key={row.companyId}><td><Link to={`/tenants/${row.companyId}/usage`}>{row.companyId}</Link></td><td>{row.requests}</td></tr>)}</tbody></table></div>{!query.data.items.length && <p>No tenants exceed this threshold in the aggregated window.</p>}<div className="flex gap-2"><button disabled={cursors.length === 1} onClick={() => setCursors((rows) => rows.slice(0, -1))}>Previous</button><button disabled={!query.data.nextCursor} onClick={() => setCursors((rows) => [...rows, query.data!.nextCursor!])}>Next</button></div></>}</section>;
}
