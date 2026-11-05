import { useCallback, useEffect, useState } from 'react';
import { BarChart3, Download } from '@/components/ui/icons';
import { AppLayout } from '@/components/AppLayout';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { api } from '@/api/client';

const types = ['overview', 'sales', 'purchasing', 'inventory', 'customers', 'shops'] as const;
type ReportType = (typeof types)[number];

export function EnterpriseReportsPage() {
  const [type, setType] = useState<ReportType>('overview');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await api.get('/reports/enterprise', { params: { type, date_from: from || undefined, date_to: to || undefined } });
      setResult(response.data?.data ?? response.data);
    } finally {
      setLoading(false);
    }
  }, [from, to, type]);
  useEffect(() => { void load(); }, [load]);

  const data = (result?.data ?? result) as Record<string, unknown> | undefined;
  const rows = Array.isArray(data?.rows) ? (data.rows as Record<string, unknown>[]) : [];
  const summary = data && !rows.length ? Object.entries(data).filter(([, value]) => ['string', 'number'].includes(typeof value)) : [];
  const download = () => {
    const params = new URLSearchParams({ type });
    if (from) params.set('date_from', from);
    if (to) params.set('date_to', to);
    window.open(`/api/v1/reports/enterprise/export?${params.toString()}`, '_blank');
  };

  return <AppLayout active="Enterprise reports"><div className="space-y-6 p-6">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-2xl font-semibold">Enterprise reports</h1><p className="text-muted-foreground">One governed view across sales, stock, purchasing and stores.</p></div><Button variant="outline" onClick={download}><Download className="mr-2 h-4 w-4" />Export CSV</Button></div>
    <Card><CardContent className="flex flex-wrap items-end gap-3 p-4"><label className="grid gap-1 text-sm">Report<select className="h-10 rounded-md border bg-background px-3" value={type} onChange={(e) => setType(e.target.value as ReportType)}>{types.map((item) => <option key={item} value={item}>{item[0].toUpperCase() + item.slice(1)}</option>)}</select></label><label className="grid gap-1 text-sm">From<input className="h-10 rounded-md border bg-background px-3" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label><label className="grid gap-1 text-sm">To<input className="h-10 rounded-md border bg-background px-3" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label><Button onClick={load} disabled={loading}>{loading ? 'Loading…' : 'Run report'}</Button></CardContent></Card>
    <Card><CardHeader><CardTitle className="flex items-center gap-2"><BarChart3 className="h-5 w-5" />{type[0].toUpperCase() + type.slice(1)} report</CardTitle></CardHeader><CardContent>{summary.length > 0 && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{summary.map(([key, value]) => <div className="rounded-lg border p-3" key={key}><div className="text-xs text-muted-foreground">{key}</div><div className="text-xl font-semibold">{String(value)}</div></div>)}</div>}{rows.length > 0 && <div className="overflow-auto"><table className="w-full text-sm"><thead><tr>{Object.keys(rows[0]).map((key) => <th className="border-b px-3 py-2 text-left" key={key}>{key}</th>)}</tr></thead><tbody>{rows.map((row, index) => <tr key={index}>{Object.keys(rows[0]).map((key) => <td className="border-b px-3 py-2" key={key}>{String(row[key] ?? '')}</td>)}</tr>)}</tbody></table></div>}{!summary.length && !rows.length && <p className="text-muted-foreground">No records match this range.</p>}</CardContent></Card>
  </div></AppLayout>;
}

export default EnterpriseReportsPage;
