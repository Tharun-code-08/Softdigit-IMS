import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { api, unwrap, errorMessage } from '@/lib/api';
import { AdminUsageOperations } from '@/components/AdminUsageOperations';
import { UsageActivity } from '@/components/UsageActivity';
import { formatDateTime } from '@/lib/format';
type Summary = { plan: string; truncated: boolean; policies: Record<string, unknown>; usage: { id: string; bucket: string; category: string; metric: string; quantity: string; events: number }[] };
export function UsagePage() {
  const { companyId } = useParams();
  const query = useQuery({ queryKey: ['operator-usage', companyId], queryFn: async () => unwrap<Summary>((await api.get(`/platform/tenant-usage/${encodeURIComponent(companyId!)}`)).data), retry: false });
  if (query.isError) return <p role="alert">{errorMessage(query.error)}</p>;
  if (!query.data) return <p>Loading operational aggregates…</p>;
  return <section><h2 className="text-xl font-semibold">Usage · {query.data.plan}</h2><p>Operational aggregates; customer records and request payloads are excluded.</p>{query.data.truncated && <p>Results capped at 1,000 rows.</p>}<div className="mt-4 overflow-x-auto"><table className="data-table"><thead><tr><th>Hour</th><th>Category</th><th>Metric</th><th>Quantity</th></tr></thead><tbody>{query.data.usage.map((row) => <tr key={row.id}><td>{formatDateTime(row.bucket)}</td><td>{row.category}</td><td>{row.metric}</td><td>{row.quantity}</td></tr>)}</tbody></table></div>{!query.data.usage.length && <p>No recorded aggregates.</p>}{companyId && <><UsageActivity scopeKey={companyId} days={30} load={async (path, params) => unwrap((await api.get(`/platform/tenant-usage/${encodeURIComponent(companyId)}${path}`, { params })).data)} /><p className="my-4 text-sm text-slate-600">Alert rules, quotas and the request rate are on this shop’s Limits page.</p><AdminUsageOperations companyId={companyId} /></>}</section>;
}
