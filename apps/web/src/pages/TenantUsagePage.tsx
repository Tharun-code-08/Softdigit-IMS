import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { api } from '@/api/client';
import { AppLayout } from '@/components/AppLayout';
import { Card, CardContent } from '@/components/ui/card';
import { UsageOperations } from '@/components/UsageOperations';

type Summary = { plan: string; truncated: boolean; policies: Record<string, { limit: number | null; mode: string; period: string }>; budgets: { resource: string; periodStart: string; committed: string; reserved: string }[]; usage: { id: string; bucket: string; category: string; metric: string; quantity: string; events: number; durationMs: string }[] };
export function TenantUsagePage() {
  const [days, setDays] = useState(30);
  const query = useQuery({ queryKey: ['tenant-usage', days], queryFn: async () => { const response = await api.get('/tenant-usage', { params: { days } }); return (response.data?.data ?? response.data) as Summary; }, refetchInterval: 15000, retry: false });
  const data = query.data;
  const hourly = new Map<string, number>();
  for (const row of data?.usage ?? []) if (row.category === 'api' && row.metric === 'requests') hourly.set(row.bucket, (hourly.get(row.bucket) ?? 0) + Number(row.quantity));
  const trend = [...hourly].sort(([a], [b]) => a.localeCompare(b)).map(([hour, requests]) => ({ hour, requests }));
  return <AppLayout active="Settings"><div className="space-y-5 p-6"><h1 className="text-2xl font-semibold">Organisation usage</h1><label>Period <select value={days} onChange={(event) => setDays(Number(event.target.value))}>{[1, 7, 30, 90].map((value) => <option key={value} value={value}>{value} days</option>)}</select></label>{query.isPending && <p>Loading usage…</p>}{query.isError && <p role="alert">Usage is unavailable. Check your access or try again.</p>}{data && <><p>Plan: {data.plan}</p><div className="grid gap-4 md:grid-cols-3">{Object.entries(data.policies).map(([resource, policy]) => <Card key={resource}><CardContent className="p-4"><h2>{resource.replaceAll('_', ' ')}</h2><p>{policy.limit === null ? 'Unlimited' : policy.limit.toLocaleString()} per {policy.period} · {policy.mode}</p>{resource !== 'api_requests' && <p>Usage tracking for this resource is not yet available.</p>}</CardContent></Card>)}</div>{!Object.keys(data.policies).length && <p>No quota policies configured. This does not imply unlimited entitlement.</p>}<Card><CardContent className="p-4"><h2>Recorded API requests per hour</h2>{trend.length ? <ResponsiveContainer width="100%" height={260}><LineChart data={trend}><XAxis dataKey="hour" hide /><YAxis /><Tooltip /><Line dataKey="requests" stroke="#2563eb" /></LineChart></ResponsiveContainer> : <p>No aggregated requests in this period.</p>}</CardContent></Card>{data.truncated && <p>Only the latest 1,000 aggregate rows are shown. Narrow the period.</p>}<div className="overflow-auto"><table className="w-full text-sm"><thead><tr><th>Resource</th><th>Period started</th><th>Committed</th><th>Reserved</th></tr></thead><tbody>{data.budgets.map((row, index) => <tr key={index}><td>{row.resource}</td><td>{new Date(row.periodStart).toLocaleString()}</td><td>{row.committed}</td><td>{row.reserved}</td></tr>)}</tbody></table></div></>}{data && <UsageOperations days={days} />}</div></AppLayout>;
}
