import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { api } from '@/api/client';
import { AppLayout } from '@/components/AppLayout';
import { Card, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { PageHeader } from '@/components/shared/page-header';
import { UsageOperations } from '@/components/UsageOperations';
import { UsageActivity } from '@/components/UsageActivity';
import { apiData } from '@/lib/api-data';
import { formatRegionalDateTime } from '@/lib/format-money';

const selectClass = 'h-9 rounded-md border border-input bg-background px-3 text-sm';

type Summary = { plan: string; truncated: boolean; policies: Record<string, { limit: number | null; mode: string; period: string }>; current?: { resource: string; committed: string; reserved: string; remaining: string | null; limit: number | null; warning: boolean; resetsAt: string | null }[]; budgets: { resource: string; periodStart: string; committed: string; reserved: string }[]; usage: { id: string; bucket: string; category: string; metric: string; quantity: string; events: number; durationMs: string }[] };
export function TenantUsagePage() {
  const [days, setDays] = useState(30);
  const query = useQuery({ queryKey: ['tenant-usage', days], queryFn: async () => { const response = await api.get('/tenant-usage', { params: { days } }); return apiData(response) as Summary; }, refetchInterval: 15000, retry: false });
  const data = query.data;
  const activity = <UsageActivity scopeKey="tenant" days={days} load={async (path, params) => { const response = await api.get(`/tenant-usage${path}`, { params }); return apiData(response); }} />;
  const hourly = new Map<string, number>();
  for (const row of data?.usage ?? []) if (row.category === 'api' && row.metric === 'requests') hourly.set(row.bucket, (hourly.get(row.bucket) ?? 0) + Number(row.quantity));
  const trend = [...hourly].sort(([a], [b]) => a.localeCompare(b)).map(([hour, requests]) => ({ hour, requests }));
  return <AppLayout active="Settings"><div className="space-y-5">
    <PageHeader title="Organisation usage" description="Plan quotas, API traffic, storage and background work for your organisation.">
      <div className="flex items-center gap-2"><Label htmlFor="usage-period" className="whitespace-nowrap">Period</Label><select id="usage-period" className={selectClass} value={days} onChange={(event) => setDays(Number(event.target.value))}>{[1, 7, 30, 90].map((value) => <option key={value} value={value}>{value === 1 ? '1 day' : `${value} days`}</option>)}</select></div>
    </PageHeader>
    {query.isPending && <p role="status" className="text-sm text-muted-foreground">Loading usage…</p>}
    {query.isError && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">Usage is unavailable. Check your access or try again.</p>}
    {data && <><p className="text-sm font-medium">Plan: {data.plan}</p>
      <div className="grid gap-4 md:grid-cols-3">{Object.entries(data.policies).map(([resource, policy]) => <Card key={resource}><CardContent className="space-y-1 p-4 text-sm"><h2 className="text-base font-semibold capitalize">{resource.replaceAll('_', ' ')}</h2><p className="text-muted-foreground">{policy.limit === null ? 'Unlimited' : policy.limit.toLocaleString()} per {policy.period} · {policy.mode}</p>{data.current?.filter((row) => row.resource === resource).map((row) => <div key={row.resource} className="space-y-1"><p>{row.committed} committed · {row.reserved} reserved</p><p>{row.remaining === null ? 'No finite cap' : `${row.remaining} remaining`}</p>{row.limit !== null && <progress aria-label={`${resource} quota utilization`} className="w-full accent-primary" max={Math.max(1, row.limit)} value={Math.min(Math.max(1, row.limit), Number(row.committed) + Number(row.reserved))} />}{row.warning && <p role="status" className="text-amber-700 dark:text-amber-300">Usage warning threshold reached</p>}{row.resetsAt && <p className="text-xs text-muted-foreground">Resets {formatRegionalDateTime(row.resetsAt)}</p>}</div>)}</CardContent></Card>)}</div>
      {!Object.keys(data.policies).length && <p className="text-sm text-muted-foreground">No quota policies configured. This does not imply unlimited entitlement.</p>}
      <Card><CardContent className="p-4"><h2 className="mb-2 text-base font-semibold">Recorded API requests per hour</h2>{trend.length ? <ResponsiveContainer width="100%" height={260}><LineChart data={trend}><XAxis dataKey="hour" hide /><YAxis fontSize={12} /><Tooltip /><Line dataKey="requests" stroke="#2563eb" /></LineChart></ResponsiveContainer> : <p className="text-sm text-muted-foreground">No aggregated requests in this period.</p>}</CardContent></Card>
      {data.truncated && <p className="text-sm text-muted-foreground">Only the latest 1,000 aggregate rows are shown. Narrow the period.</p>}
      <Card><CardContent className="p-4"><h2 className="mb-2 text-base font-semibold">Quota budgets</h2>{data.budgets.length ? <div className="overflow-auto"><table className="w-full text-sm"><thead><tr><th className="text-left">Resource</th><th className="text-left">Period started</th><th className="text-right">Committed</th><th className="text-right">Reserved</th></tr></thead><tbody>{data.budgets.map((row, index) => <tr key={index}><td className="capitalize">{row.resource.replaceAll('_', ' ')}</td><td>{formatRegionalDateTime(row.periodStart)}</td><td className="text-right tabular-nums">{row.committed}</td><td className="text-right tabular-nums">{row.reserved}</td></tr>)}</tbody></table></div> : <p className="text-sm text-muted-foreground">No quota budgets have been opened in this period.</p>}</CardContent></Card></>}
    {data && <>{activity}<UsageOperations days={days} /></>}</div></AppLayout>;
}
