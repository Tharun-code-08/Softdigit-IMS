import { useEffect, useState } from 'react';
import { api } from '@/api/client';
import { AppLayout } from '@/components/AppLayout';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/shared/page-header';
import { apiData } from '@/lib/api-data';
import { formatRegionalDateTime } from '@/lib/format-money';

const fieldClass = 'h-9 rounded-md border border-input bg-background px-3 text-sm font-normal';
const DOCUMENT_KINDS = [
  { value: 'invoice', label: 'Invoice' },
  { value: 'purchase-order', label: 'Purchase order' },
  { value: 'goods-receipt', label: 'Goods receipt' },
  { value: 'goods-issue', label: 'Goods issue' },
];

type Design = { header: string; footer: string; terms: string; density: 'comfortable' | 'compact' };
type State = { draft: Design; active: number | null; versions: { version: number; createdAt: string }[] };
export function DocumentDesignerPage() {
  const [kind, setKind] = useState('invoice');
  const [state, setState] = useState<State | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [shops, setShops] = useState<{ id: string; shopName: string }[]>([]);
  const [shopId, setShopId] = useState('');
  const [documentId, setDocumentId] = useState('');
  useEffect(() => { void api.get('/shops').then((response) => {
    const data = apiData(response);
    setShops(Array.isArray(data) ? data : data?.items ?? []);
  }).catch(() => setShops([])); }, []);
  useEffect(() => {
    let cancelled = false;
    setState(null);
    void api.get(`/document-designs/${kind}`, { params: { shopId: shopId || undefined } }).then((response) => {
      if (!cancelled) setState(apiData(response));
    }).catch(() => { if (!cancelled) setMessage('Could not load templates. Tenant administrator access is required.'); });
    return () => { cancelled = true; };
  }, [kind, shopId]);
  const save = async (action: 'draft' | 'publish' | 'rollback', version?: number) => {
    if (!state) return;
    setBusy(true); setMessage('');
    try {
      const response = action === 'draft'
        ? await api.put(`/document-designs/${kind}/draft`, state.draft, { params: { shopId: shopId || undefined } })
        : await api.post(`/document-designs/${kind}/${action}`, { version }, { params: { shopId: shopId || undefined } });
      setState(apiData(response));
      setMessage(action === 'draft' ? 'Draft saved. Publish to use it for new document renders.' : 'Published selection updated. Previously rendered documents retain their template.');
    } catch { setMessage('Could not save. Use plain text and only the supported placeholders.'); }
    finally { setBusy(false); }
  };
  const preview = async () => {
    if (!state) return;
    setBusy(true);
    try {
      const response = await api.post(`/document-designs/${kind}/preview/${encodeURIComponent(documentId)}`, state.draft, { responseType: 'blob' });
      const url = URL.createObjectURL(response.data);
      const link = document.createElement('a'); link.href = url; link.download = 'template-preview.pdf'; link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch { setMessage('Preview failed. Enter an accessible document ID of the selected type.'); }
    finally { setBusy(false); }
  };
  return <AppLayout active="Settings"><section className="mx-auto max-w-3xl space-y-5">
    <PageHeader title="Document templates" description="Personalize document text. GST details and document numbering remain controlled by the document." />
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="grid gap-1 text-sm font-medium">Document<select className={fieldClass} value={kind} onChange={(e) => setKind(e.target.value)} disabled={busy}>
        {DOCUMENT_KINDS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
      </select></label>
      <label className="grid gap-1 text-sm font-medium">Applies to<select className={fieldClass} value={shopId} disabled={busy} onChange={(e) => setShopId(e.target.value)}>
        <option value="">Whole organisation</option>{shops.map((shop) => <option key={shop.id} value={shop.id}>{shop.shopName}</option>)}
      </select></label>
    </div>
    <p role={state ? 'status' : 'alert'} className={`text-sm empty:sr-only ${state ? '' : 'text-destructive'}`}>{message}</p>
    {state ? <>
      <p className="text-sm text-muted-foreground">Supported placeholders: <code className="font-mono text-xs">{'{{companyName}}, {{documentNumber}}, {{documentDate}}'}</code>. HTML is not accepted.</p>
      {(['header', 'terms', 'footer'] as const).map((field) => <label className="block text-sm font-medium capitalize" key={field}>{field}
        <textarea maxLength={2000} rows={3} disabled={busy} className="mt-1 block w-full rounded-md border border-input bg-background p-3 text-sm font-normal normal-case" value={state.draft[field]} onChange={(e) => setState({ ...state, draft: { ...state.draft, [field]: e.target.value } })} />
      </label>)}
      <label className="grid gap-1 text-sm font-medium sm:w-60">Spacing<select className={fieldClass} value={state.draft.density} onChange={(e) => setState({ ...state, draft: { ...state.draft, density: e.target.value as Design['density'] } })}>
        <option value="comfortable">Comfortable</option><option value="compact">Compact</option>
      </select></label>
      <div className="flex flex-wrap gap-3"><Button variant="outline" disabled={busy} onClick={() => void save('draft')}>Save draft</Button><Button disabled={busy} onClick={() => void save('publish')}>Publish saved draft</Button></div>
      <div className="space-y-3 rounded-xl border bg-card p-4"><h2 className="text-base font-semibold">Test with an existing document</h2><p className="text-sm text-muted-foreground">Preview uses the current editor text and the document's real data. It does not publish or change the document's pinned template.</p>
        <div className="flex flex-wrap items-end gap-2"><label className="grid min-w-0 flex-1 gap-1 text-sm font-medium">Document ID<input className={`${fieldClass} w-full font-mono`} value={documentId} onChange={(e) => setDocumentId(e.target.value)} /></label>
        <Button variant="outline" disabled={busy || !documentId} onClick={() => void preview()}>Download preview</Button></div>
      </div>
      <h2 className="text-lg font-semibold">Published versions · Active: {state.active ?? 'Default'}</h2>
      {state.versions.map((item) => <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card p-3 text-sm" key={item.version}>v{item.version} · {formatRegionalDateTime(item.createdAt)}<Button size="sm" variant="outline" disabled={busy || item.version === state.active} onClick={() => void save('rollback', item.version)}>Use this version</Button></div>)}
      {!state.versions.length && <p className="text-sm text-muted-foreground">No published versions yet. New documents use the default template.</p>}
    </> : !message && <p role="status" className="text-sm text-muted-foreground">Loading document templates…</p>}
  </section></AppLayout>;
}
