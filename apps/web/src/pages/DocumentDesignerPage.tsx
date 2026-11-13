import { useEffect, useState } from 'react';
import { api } from '@/api/client';
import { AppLayout } from '@/components/AppLayout';
import { Button } from '@/components/ui/button';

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
    const data = response.data?.data ?? response.data;
    setShops(Array.isArray(data) ? data : data?.items ?? []);
  }).catch(() => setShops([])); }, []);
  useEffect(() => {
    let cancelled = false;
    setState(null);
    void api.get(`/document-designs/${kind}`, { params: { shopId: shopId || undefined } }).then((response) => {
      if (!cancelled) setState(response.data?.data ?? response.data);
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
      setState(response.data?.data ?? response.data);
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
  return <AppLayout active="Settings"><section className="mx-auto max-w-3xl space-y-5 p-6">
    <h1 className="text-2xl font-semibold">Document templates</h1>
    <p>Personalize document text. GST details and document numbering remain controlled by the document.</p>
    <label className="block">Document<select className="ml-3 rounded border bg-background p-2" value={kind} onChange={(e) => setKind(e.target.value)} disabled={busy}>
      {['invoice', 'purchase-order', 'goods-receipt', 'goods-issue'].map((item) => <option key={item}>{item}</option>)}
    </select></label>
    <label className="block">Applies to<select className="ml-3 rounded border bg-background p-2" value={shopId} disabled={busy} onChange={(e) => setShopId(e.target.value)}>
      <option value="">Whole organisation</option>{shops.map((shop) => <option key={shop.id} value={shop.id}>{shop.shopName}</option>)}
    </select></label>
    <p role={state ? 'status' : 'alert'}>{message}</p>
    {state ? <>
      <p>Supported placeholders: {'{{companyName}}, {{documentNumber}}, {{documentDate}}'}. HTML is not accepted.</p>
      {(['header', 'terms', 'footer'] as const).map((field) => <label className="block capitalize" key={field}>{field}
        <textarea maxLength={2000} disabled={busy} className="mt-1 block w-full rounded border bg-background p-3" value={state.draft[field]} onChange={(e) => setState({ ...state, draft: { ...state.draft, [field]: e.target.value } })} />
      </label>)}
      <label>Spacing<select className="ml-3 rounded border bg-background p-2" value={state.draft.density} onChange={(e) => setState({ ...state, draft: { ...state.draft, density: e.target.value as Design['density'] } })}>
        <option value="comfortable">Comfortable</option><option value="compact">Compact</option>
      </select></label>
      <div className="flex gap-3"><Button disabled={busy} onClick={() => void save('draft')}>Save draft</Button><Button disabled={busy} onClick={() => void save('publish')}>Publish saved draft</Button></div>
      <div className="space-y-2 rounded border p-4"><h2 className="font-semibold">Test with an existing document</h2><p>Preview uses the current editor text and the document's real data. It does not publish or change the document's pinned template.</p>
        <label>Document ID<input className="ml-3 rounded border bg-background p-2" value={documentId} onChange={(e) => setDocumentId(e.target.value)} /></label>
        <Button disabled={busy || !documentId} onClick={() => void preview()}>Download preview</Button>
      </div>
      <h2 className="text-lg font-semibold">Published versions · Active: {state.active ?? 'Default'}</h2>
      {state.versions.map((item) => <div className="flex items-center justify-between rounded border p-3" key={item.version}>v{item.version} · {new Date(item.createdAt).toLocaleString()}<Button variant="outline" disabled={busy || item.version === state.active} onClick={() => void save('rollback', item.version)}>Use this version</Button></div>)}
    </> : !message && <p>Loading document templates…</p>}
  </section></AppLayout>;
}
