import { useEffect, useState } from 'react';
import { api } from '@/api/client';
import { AppLayout } from '@/components/AppLayout';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/shared/page-header';
import { apiData } from '@/lib/api-data';
/**
 * Sections Home still shows. Goods receipts, goods issues, top products and low stock
 * alerts were taken off Home, so they are not offered here; saved layouts keep them harmlessly.
 */
const labels: Record<string, string> = { kpis: 'KPI cards', movement: 'Inventory movement', categories: 'Product categories', attention: 'Attention summary' };
type Widget = { id: keyof typeof labels; position: number; pinned: boolean };
export function DashboardBuilderPage() {
  const [state, setState] = useState<{ draft: { widgets: Widget[] }; history: { version: number }[] } | null>(null); const [message, setMessage] = useState('');
  useEffect(() => { void api.get('/dashboard/layout').then((response) => setState(apiData(response))).catch(() => setMessage('Dashboard configuration is unavailable.')); }, []);
  const update = async (action: 'draft' | 'publish' | 'rollback', version?: number) => { try { const response = action === 'draft' ? await api.put('/dashboard/layout/draft', state?.draft) : action === 'publish' ? await api.post('/dashboard/layout/publish') : await api.post(`/dashboard/layout/rollback?version=${version}`); setState(apiData(response)); setMessage(action === 'draft' ? 'Draft saved.' : 'Published dashboard version updated.'); } catch { setMessage('Could not save this dashboard configuration.'); } };
  return <AppLayout active="Settings"><section className="mx-auto max-w-2xl space-y-5"><PageHeader title="Dashboard builder" description="Choose the tenant default. Personal ordering can only use widgets the user is already allowed to see." /><p role="status" className="text-sm empty:sr-only">{message}</p>{state ? <><div className="space-y-2">{state.draft.widgets.filter((widget) => widget.id in labels).sort((a, b) => a.position - b.position).map((widget) => <label className="flex cursor-pointer items-center gap-3 rounded-lg border bg-card p-3 text-sm" key={widget.id}><input type="checkbox" className="h-4 w-4 accent-primary" checked onChange={(event) => { if (event.target.checked) return; setState({ ...state, draft: { widgets: state.draft.widgets.filter((item) => item.id !== widget.id) } }); }} />{labels[widget.id]}</label>)}<div className="flex flex-wrap gap-2 pt-1"><Button variant="outline" onClick={() => void update('draft')}>Save draft</Button><Button onClick={() => void update('publish')}>Publish</Button></div></div><h2 className="text-base font-semibold">Published versions</h2>{state.history.map((item) => <div className="flex items-center justify-between rounded-lg border bg-card p-2 pl-3 text-sm" key={item.version}>Version {item.version}<Button size="sm" variant="outline" onClick={() => void update('rollback', item.version)}>Rollback</Button></div>)}{!state.history.length && <p className="text-sm text-muted-foreground">No published versions yet.</p>}</> : !message && <p className="text-sm text-muted-foreground">Loading dashboard configuration…</p>}</section></AppLayout>;
}
