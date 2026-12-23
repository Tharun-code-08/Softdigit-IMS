import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/api/client';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader } from '@/components/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { AlertTriangle, CheckCircle2, ExternalLink, ImageIcon, MessageCircle, XCircle } from '@/components/ui/icons';
import { getApiErrorMessage } from '@/lib/api-error';
import { apiData } from '@/lib/api-data';
import { patchIn, useOptimisticMutation } from '@/lib/optimistic';

/** The WhatsApp Inbox: documents sent on WhatsApp, what was read from them, and what needs a person. */

export type IntakeStatus =
  | 'RECEIVED'
  | 'CLASSIFIED'
  | 'EXTRACTED'
  | 'VALIDATED'
  | 'AWAITING_CONFIRMATION'
  | 'NEEDS_REVIEW'
  | 'APPLYING'
  | 'APPLIED'
  | 'REJECTED'
  | 'FAILED';
export type IntakeDocType = 'PURCHASE_BILL' | 'SALES_BILL' | 'PAYMENT_RECEIPT' | 'RETURN' | 'VISITING_CARD' | 'STOCK_COUNT';

export type InboxItem = {
  id: string;
  docType: IntakeDocType | null;
  status: IntakeStatus;
  confidence: number | null;
  summary: string | null;
  phoneNumber: string;
  sender: string | null;
  senderKind: 'STAFF' | 'CUSTOMER';
  error: string | null;
  createdAt: string;
  updatedAt: string;
};
type InboxList = { items: InboxItem[]; counts: Partial<Record<IntakeStatus, number>>; serverTime: string };

type Issue = { code: string; severity: 'error' | 'warning'; message: string; line?: number };
type Suggestion = { productId?: string; id?: string; score: number; label: string };
type Matches = {
  kind: 'PURCHASE_BILL' | 'PAYMENT_RECEIPT' | 'VISITING_CARD';
  supplier?: { id: string | null; score: number; method: string; suggestions: Suggestion[]; createName: string | null };
  lines?: Array<{ productId: string | null; score: number; method: string; suggestions: Suggestion[] }>;
  customer?: { id: string | null; score: number; method: string; suggestions: Suggestion[] };
  invoice?: { id: string; number: string; openBalance: number } | null;
  invoiceSuggestions?: Array<{ id: string; number: string; openBalance: number }>;
  existing?: { id: string | null; score: number; method: string; suggestions: Suggestion[] };
  manual?: Record<string, unknown>;
};
type IntakeEvent = { id: string; fromStatus: IntakeStatus | null; toStatus: IntakeStatus; note: string | null; createdAt: string };
export type IntakeDetail = InboxItem & {
  mediaMime: string;
  caption: string | null;
  extracted: Record<string, unknown> | null;
  corrected: Record<string, unknown> | null;
  matches: Matches | null;
  validation: Issue[] | null;
  appliedRefs: Record<string, unknown> | null;
  aiModel: string | null;
  aiCostMicros: number;
  rejectedReason: string | null;
  supported: boolean;
  canApply: boolean;
  missingPermission: string | null;
  events: IntakeEvent[];
};

export const STATUS_LABEL: Record<IntakeStatus, string> = {
  RECEIVED: 'Waiting for its type',
  CLASSIFIED: 'Reading',
  EXTRACTED: 'Read',
  VALIDATED: 'Checked',
  AWAITING_CONFIRMATION: 'Waiting for confirmation',
  NEEDS_REVIEW: 'Needs a check',
  APPLYING: 'Applying',
  APPLIED: 'Applied',
  REJECTED: 'Rejected',
  FAILED: 'Failed',
};
const STATUS_VARIANT: Record<IntakeStatus, 'success' | 'warning' | 'destructive' | 'outline' | 'info'> = {
  RECEIVED: 'outline',
  CLASSIFIED: 'info',
  EXTRACTED: 'info',
  VALIDATED: 'info',
  AWAITING_CONFIRMATION: 'info',
  NEEDS_REVIEW: 'warning',
  APPLYING: 'info',
  APPLIED: 'success',
  REJECTED: 'outline',
  FAILED: 'destructive',
};
export const TYPE_LABEL: Record<IntakeDocType, string> = {
  PURCHASE_BILL: 'Purchase bill',
  SALES_BILL: 'Sales bill',
  PAYMENT_RECEIPT: 'Payment receipt',
  RETURN: 'Return',
  VISITING_CARD: 'Visiting card',
  STOCK_COUNT: 'Stock count sheet',
};
const READABLE: IntakeDocType[] = ['PURCHASE_BILL', 'PAYMENT_RECEIPT', 'VISITING_CARD'];

const FILTERS: Array<{ key: string; label: string; statuses: IntakeStatus[] }> = [
  { key: 'check', label: 'To check', statuses: ['NEEDS_REVIEW', 'RECEIVED', 'FAILED'] },
  { key: 'waiting', label: 'Waiting', statuses: ['AWAITING_CONFIRMATION', 'CLASSIFIED', 'EXTRACTED', 'VALIDATED', 'APPLYING'] },
  { key: 'applied', label: 'Applied', statuses: ['APPLIED'] },
  { key: 'all', label: 'All', statuses: [] },
];

const body = <T,>(res: { data: unknown }) => apiData<T>(res);
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const percent = (n: number | null) => (n === null ? '—' : `${Math.round(n * 100)}%`);

/** "invoiceNumber" -> "Invoice number". */
export function fieldLabel(key: string): string {
  const words = key.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return words === 'gstin' || words === 'hsn' ? words.toUpperCase() : words[0].toUpperCase() + words.slice(1);
}

type Draft = Record<string, unknown>;

/** The order a person reads a document in (the database keeps JSON keys in its own order). Unknown keys go last. */
const FIELD_ORDER = [
  'supplier', 'name', 'company', 'designation', 'code', 'hsn', 'invoiceNumber', 'invoiceDate', 'payerName', 'paidOn', 'method', 'reference',
  'quantity', 'unit', 'rate', 'discount', 'taxRate', 'taxAmount', 'amount', 'batch', 'expiry', 'phone', 'email', 'gstin', 'website', 'address',
  'lines', 'subtotal', 'taxTotal', 'roundOff', 'grandTotal', 'notes',
];
const rank = (key: string) => (FIELD_ORDER.indexOf(key) + FIELD_ORDER.length + 1) % (FIELD_ORDER.length + 1);

/** Values as strings for editing (the server checks them against the document's schema, numbers included). */
function toDraft(value: unknown): unknown {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map(toDraft);
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => rank(a) - rank(b));
    return Object.fromEntries(entries.map(([k, v]) => [k, toDraft(v)]));
  }
  return String(value);
}
function fromDraft(value: unknown): unknown {
  if (value === '') return null;
  if (Array.isArray(value)) return value.map(fromDraft);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, fromDraft(v)]));
  return value;
}

function MediaPreview({ id, mime }: { id: string; mime: string }) {
  const media = useQuery({
    queryKey: ['whatsapp-intake', 'media', id],
    queryFn: async () => URL.createObjectURL((await api.get(`/whatsapp-intake/documents/${id}/media`, { responseType: 'blob' })).data as Blob),
    staleTime: Infinity,
    retry: false,
  });
  useEffect(() => () => (media.data ? URL.revokeObjectURL(media.data) : undefined), [media.data]);
  if (media.isLoading) return <div className="flex h-64 items-center justify-center rounded border text-sm text-muted-foreground">Loading the file…</div>;
  if (!media.data) return <div className="flex h-64 items-center justify-center rounded border text-sm text-muted-foreground"><ImageIcon className="mr-2 h-4 w-4" />The file is not available.</div>;
  if (mime === 'application/pdf') return <iframe title="Document" src={media.data} className="h-[480px] w-full rounded border" />;
  return (
    <a href={media.data} target="_blank" rel="noreferrer">
      <img loading="lazy" decoding="async" src={media.data} alt="Document sent on WhatsApp" className="max-h-[480px] w-full rounded border object-contain" />
    </a>
  );
}

function SuggestionSelect({ label, value, suggestions, onChange, extra }: { label: string; value: string | null; suggestions: Suggestion[]; onChange: (v: string | null) => void; extra?: Array<{ id: string; label: string }> }) {
  const options = [...suggestions.map((s) => ({ id: (s.productId ?? s.id)!, label: `${s.label} (${percent(s.score)})` })), ...(extra ?? [])];
  const known = value && !options.some((o) => o.id === value) ? [{ id: value, label: 'Chosen' }] : [];
  return (
    <select aria-label={label} className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">{options.length ? 'Choose…' : 'No suggestions'}</option>
      {[...known, ...options].map((o) => (
        <option key={o.id} value={o.id}>{o.label}</option>
      ))}
    </select>
  );
}

/** Finds a product by name or code, for a line no suggestion fits. */
function ProductSearch({ onPick }: { onPick: (id: string, label: string) => void }) {
  const [q, setQ] = useState('');
  const results = useQuery({
    queryKey: ['whatsapp-intake', 'product-search', q],
    enabled: q.trim().length >= 2,
    queryFn: async () => {
      const res = await api.get('/products', { params: { search: q.trim(), limit: 8 } });
      const raw = apiData<unknown>(res) as { items?: unknown[]; data?: unknown[] } | unknown[];
      const rows = (Array.isArray(raw) ? raw : (raw.items ?? raw.data ?? [])) as Array<{ id: string; productCode: string; description: string }>;
      return rows.slice(0, 8);
    },
  });
  return (
    <div className="space-y-1">
      <Input aria-label="Search products" placeholder="Search products…" value={q} onChange={(e) => setQ(e.target.value)} className="h-8" />
      {results.data?.length ? (
        <div className="max-h-40 overflow-auto rounded border bg-background text-xs">
          {results.data.map((p) => (
            <button key={p.id} type="button" className="block w-full px-2 py-1 text-left hover:bg-muted" onClick={() => { onPick(p.id, `${p.description} (${p.productCode})`); setQ(''); }}>
              {p.description} <span className="text-muted-foreground">({p.productCode})</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function DocumentPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const detail = useQuery({
    queryKey: ['whatsapp-intake', 'document', id],
    queryFn: async () => body<IntakeDetail>(await api.get(`/whatsapp-intake/documents/${id}`)),
    refetchInterval: (q) => (q.state.data && ['CLASSIFIED', 'EXTRACTED', 'VALIDATED', 'APPLYING'].includes(q.state.data.status) ? 3_000 : 15_000),
  });
  const doc = detail.data;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [manual, setManual] = useState<Record<string, unknown>>({});
  const [picked, setPicked] = useState<Record<number, string>>({});
  const [reason, setReason] = useState('');
  useEffect(() => {
    setDraft(null);
    setManual({});
    setPicked({});
  }, [id, doc?.updatedAt]);

  const values = (doc?.corrected ?? doc?.extracted ?? null) as Draft | null;
  const editing = draft ?? (values ? (toDraft(values) as Draft) : null);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['whatsapp-intake'] });
  };
  const errorIssues = (err: unknown) => {
    const data = (err as { response?: { data?: { error?: { details?: { issues?: string[] } }; issues?: string[] } } }).response?.data;
    return data?.issues ?? data?.error?.details?.issues ?? [];
  };
  const save = useMutation({
    mutationFn: async (input: { docType?: IntakeDocType; data?: unknown; manual?: Record<string, unknown> }) => body<IntakeDetail>(await api.patch(`/whatsapp-intake/documents/${id}`, input)),
    onSuccess: () => {
      toast.success('Saved and checked again.');
      refresh();
    },
    onError: (err) => toast.error([getApiErrorMessage(err, 'Could not save.'), ...errorIssues(err)].join(' ')),
  });
  const approve = useOptimisticMutation({
    mutationFn: async () => body<IntakeDetail>(await api.post(`/whatsapp-intake/documents/${id}/approve`)),
    optimistic: () => patchIn(['whatsapp-intake'], id, { status: 'APPLYING' }),
    onSuccess: () => {
      toast.success('Approved: applying it now.');
      refresh();
    },
    onError: (err) => toast.error([getApiErrorMessage(err, 'Could not approve.'), ...errorIssues(err)].join(' ')),
  });
  const reject = useOptimisticMutation({
    mutationFn: async () => body<IntakeDetail>(await api.post(`/whatsapp-intake/documents/${id}/reject`, { reason: reason || undefined })),
    optimistic: () => patchIn(['whatsapp-intake'], id, { status: 'REJECTED' }),
    onSuccess: () => {
      toast.success('Rejected: nothing was applied.');
      refresh();
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'Could not reject.')),
  });

  if (detail.isLoading) return <Card><CardContent className="py-6 text-sm text-muted-foreground">Loading…</CardContent></Card>;
  if (!doc) return <Card><CardContent className="py-6 text-sm text-destructive">{getApiErrorMessage(detail.error, 'Could not load this document.')}</CardContent></Card>;

  const issues = doc.validation ?? [];
  const m = doc.matches;
  const finished = doc.status === 'APPLIED' || doc.status === 'REJECTED' || doc.status === 'APPLYING';
  const started = Boolean(doc.appliedRefs && Object.keys(doc.appliedRefs).length);
  const editable = !finished && !started && Boolean(editing);
  const setManualValue = (key: string, value: unknown) => setManual((prev) => ({ ...prev, [key]: value }));
  const lineProducts = (manual.lineProducts as Array<string | null> | undefined) ?? m?.lines?.map((l) => l.productId) ?? [];

  const setField = (path: Array<string | number>, value: string) => {
    setDraft((prev) => {
      const next = structuredClone(prev ?? (toDraft(values) as Draft)) as Record<string | number, unknown>;
      let at = next;
      for (const key of path.slice(0, -1)) at = at[key] as Record<string | number, unknown>;
      at[path[path.length - 1]] = value;
      return next as Draft;
    });
  };

  const refs = doc.appliedRefs as Record<string, string | boolean | string[]> | null;

  return (
    <Card data-testid="intake-detail">
      <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
        <div>
          <CardTitle className="text-base">{doc.docType ? TYPE_LABEL[doc.docType] : 'Document'} <Badge variant={STATUS_VARIANT[doc.status]} className="ml-2 align-middle">{STATUS_LABEL[doc.status]}</Badge></CardTitle>
          <p className="mt-1 text-xs text-muted-foreground">From {doc.sender ?? 'unknown'} ({doc.senderKind === 'CUSTOMER' ? 'customer' : 'staff'}, {doc.phoneNumber}) · {when(doc.createdAt)} · Confidence {percent(doc.confidence)}</p>
        </div>
        <Button variant="ghost" size="sm" onClick={onClose}>Close</Button>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <MediaPreview id={doc.id} mime={doc.mediaMime} />
        {doc.caption ? <p className="text-xs text-muted-foreground">Caption: {doc.caption}</p> : null}
        {doc.summary ? <p className="rounded bg-muted/50 p-2">{doc.summary}</p> : null}
        {doc.error ? <p role="alert" className="text-destructive">{doc.error}</p> : null}

        {(doc.status === 'RECEIVED' || doc.status === 'FAILED' || !doc.docType) && !started ? (
          <div className="space-y-1">
            <p className="font-medium">What is this document?</p>
            <div className="flex flex-wrap gap-2">
              {READABLE.filter((t) => doc.senderKind === 'STAFF' || t === 'PAYMENT_RECEIPT').map((t) => (
                <Button key={t} size="sm" variant={doc.docType === t ? 'default' : 'outline'} disabled={save.isPending} onClick={() => save.mutate({ docType: t })}>
                  {doc.docType === t ? `Read again as ${TYPE_LABEL[t].toLowerCase()}` : TYPE_LABEL[t]}
                </Button>
              ))}
            </div>
          </div>
        ) : null}

        {issues.length ? (
          <ul className="space-y-1" data-testid="intake-issues">
            {issues.map((i, n) => (
              <li key={n} className={i.severity === 'error' ? 'flex gap-2 text-destructive' : 'flex gap-2 text-amber-700 dark:text-amber-300'}>
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                {i.message}
              </li>
            ))}
          </ul>
        ) : null}

        {m && editable ? (
          <div className="space-y-3 rounded border p-3">
            <p className="font-medium">Matches</p>
            {m.kind === 'PURCHASE_BILL' && m.supplier ? (
              <label className="block space-y-1">
                <span className="text-xs text-muted-foreground">Supplier {m.supplier.createName ? `(a new supplier "${m.supplier.createName}" is added unless you pick one)` : ''}</span>
                <SuggestionSelect label="Supplier" value={(manual.supplierId as string | undefined) ?? m.supplier.id} suggestions={m.supplier.suggestions} onChange={(v) => setManualValue('supplierId', v)} />
              </label>
            ) : null}
            {m.kind === 'PURCHASE_BILL' && m.lines
              ? m.lines.map((line, i) => (
                  <div key={i} className="grid gap-1 sm:grid-cols-2">
                    <span className="text-xs text-muted-foreground">Line {i + 1}: {String((values?.lines as Array<{ name?: string }> | undefined)?.[i]?.name ?? '')} · {line.method === 'none' ? 'not matched' : `${line.method} ${percent(line.score)}`}</span>
                    <div className="space-y-1">
                      <SuggestionSelect
                        label={`Product for line ${i + 1}`}
                        value={lineProducts[i] ?? null}
                        suggestions={line.suggestions}
                        extra={picked[i] && lineProducts[i] ? [{ id: lineProducts[i]!, label: picked[i] }] : []}
                        onChange={(v) => {
                          const next = [...lineProducts];
                          next[i] = v;
                          setManualValue('lineProducts', next);
                        }}
                      />
                      <ProductSearch
                        onPick={(pid, label) => {
                          const next = [...lineProducts];
                          next[i] = pid;
                          setPicked((p) => ({ ...p, [i]: label }));
                          setManualValue('lineProducts', next);
                        }}
                      />
                    </div>
                  </div>
                ))
              : null}
            {m.kind === 'PAYMENT_RECEIPT' ? (
              <>
                {m.customer && m.customer.method !== 'sender' ? (
                  <label className="block space-y-1">
                    <span className="text-xs text-muted-foreground">Customer who paid</span>
                    <SuggestionSelect label="Customer" value={(manual.customerId as string | undefined) ?? m.customer.id} suggestions={m.customer.suggestions} onChange={(v) => setManualValue('customerId', v)} />
                  </label>
                ) : null}
                <label className="block space-y-1">
                  <span className="text-xs text-muted-foreground">Invoice it pays</span>
                  <SuggestionSelect
                    label="Invoice"
                    value={(manual.invoiceId as string | undefined) ?? m.invoice?.id ?? null}
                    suggestions={[]}
                    extra={[...(m.invoice ? [m.invoice] : []), ...(m.invoiceSuggestions ?? []).filter((s) => s.id !== m.invoice?.id)].map((s) => ({ id: s.id, label: `${s.number} (due ${s.openBalance.toLocaleString('en-IN')})` }))}
                    onChange={(v) => setManualValue('invoiceId', v)}
                  />
                </label>
              </>
            ) : null}
            {m.kind === 'VISITING_CARD' && m.existing ? (
              <label className="block space-y-1">
                <span className="text-xs text-muted-foreground">Existing customer to update (leave empty to add a new one)</span>
                <SuggestionSelect
                  label="Existing customer"
                  value={manual.createNew ? null : ((manual.customerId as string | undefined) ?? m.existing.id)}
                  suggestions={m.existing.suggestions}
                  onChange={(v) => setManual((prev) => ({ ...prev, customerId: v, createNew: !v }))}
                />
              </label>
            ) : null}
          </div>
        ) : null}

        {editing ? (
          <details open={editable && issues.some((i) => i.severity === 'error')} className="rounded border p-3">
            <summary className="cursor-pointer font-medium">What was read{doc.corrected ? ' (corrected)' : ''}</summary>
            <div className="mt-3 space-y-3">
              {Object.entries(editing).map(([key, value]) =>
                Array.isArray(value) ? (
                  <div key={key} className="overflow-x-auto">
                    <p className="mb-1 text-xs text-muted-foreground">{fieldLabel(key)}</p>
                    <table className="w-full text-xs">
                      <thead>
                        <tr>{Object.keys((value[0] ?? {}) as object).map((col) => <th key={col} className="px-1 text-left font-normal text-muted-foreground">{fieldLabel(col)}</th>)}</tr>
                      </thead>
                      <tbody>
                        {(value as Array<Record<string, string>>).map((row, r) => (
                          <tr key={r}>
                            {Object.entries(row).map(([col, cell]) => (
                              <td key={col} className="px-1 py-0.5">
                                <Input aria-label={`${fieldLabel(col)} line ${r + 1}`} className="h-7 min-w-[70px] px-1 text-xs" value={cell} disabled={!editable} onChange={(e) => setField([key, r, col], e.target.value)} />
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : value && typeof value === 'object' ? (
                  <fieldset key={key} className="grid gap-2 sm:grid-cols-2">
                    <legend className="mb-1 text-xs text-muted-foreground">{fieldLabel(key)}</legend>
                    {Object.entries(value as Record<string, string>).map(([sub, v]) => (
                      <label key={sub} className="space-y-0.5">
                        <span className="text-xs">{fieldLabel(sub)}</span>
                        <Input aria-label={`${fieldLabel(key)} ${fieldLabel(sub)}`} className="h-8" value={v} disabled={!editable} onChange={(e) => setField([key, sub], e.target.value)} />
                      </label>
                    ))}
                  </fieldset>
                ) : (
                  <label key={key} className="block space-y-0.5">
                    <span className="text-xs">{fieldLabel(key)}</span>
                    <Input aria-label={fieldLabel(key)} className="h-8" value={String(value ?? '')} disabled={!editable} onChange={(e) => setField([key], e.target.value)} />
                  </label>
                ),
              )}
            </div>
          </details>
        ) : null}

        {refs && Object.keys(refs).length ? (
          <div className="rounded border p-3">
            <p className="mb-1 font-medium">{doc.status === 'APPLIED' ? 'Applied' : 'Applied so far'}</p>
            <ul className="space-y-1 text-xs">
              {refs.goodsReceiptNumber ? <li>Goods receipt {String(refs.goodsReceiptNumber)} {refs.goodsReceiptPosted ? '(posted: stock in)' : '(not posted yet)'}</li> : null}
              {refs.supplierBillId ? <li><Link className="inline-flex items-center gap-1 underline" to={`/supplier-bills/${String(refs.supplierBillId)}`}>Supplier bill {String(refs.supplierBillNumber ?? '')} <ExternalLink className="h-3 w-3" /></Link></li> : null}
              {refs.supplierCreated ? <li>New supplier added</li> : null}
              {refs.paymentId ? <li><Link className="inline-flex items-center gap-1 underline" to={`/payments/${String(refs.paymentId)}`}>Payment {String(refs.receiptNumber ?? '')} <ExternalLink className="h-3 w-3" /></Link></li> : null}
              {refs.customerId ? <li>{refs.customerCreated ? 'New customer added' : 'Customer updated'}</li> : null}
            </ul>
          </div>
        ) : null}

        {doc.missingPermission && !finished ? <p className="text-xs text-muted-foreground">You need the {doc.missingPermission} permission to apply this document.</p> : null}

        {!finished ? (
          <div className="flex flex-wrap items-center gap-2">
            {editable ? (
              <Button
                variant="outline"
                disabled={save.isPending || (!draft && !Object.keys(manual).length)}
                onClick={() => save.mutate({ ...(draft ? { data: fromDraft(draft) } : {}), ...(Object.keys(manual).length ? { manual } : {}) })}
              >
                {save.isPending ? 'Saving…' : 'Save and check'}
              </Button>
            ) : null}
            {doc.canApply || started ? (
              <Button disabled={approve.isPending || Boolean(draft) || Boolean(doc.missingPermission)} onClick={() => approve.mutate()} title={draft ? 'Save your changes first' : undefined}>
                <CheckCircle2 className="mr-1 h-4 w-4" />
                {approve.isPending ? 'Approving…' : started ? 'Apply the rest' : 'Approve and apply'}
              </Button>
            ) : null}
            {!started ? (
              <>
                <Input aria-label="Reason for rejecting" placeholder="Reason (optional)" className="h-9 w-48" value={reason} onChange={(e) => setReason(e.target.value)} />
                <Button variant="outline" disabled={reject.isPending} onClick={() => reject.mutate()}>
                  <XCircle className="mr-1 h-4 w-4" />
                  Reject
                </Button>
              </>
            ) : null}
          </div>
        ) : null}
        {doc.rejectedReason ? <p className="text-xs text-muted-foreground">Rejected: {doc.rejectedReason}</p> : null}

        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">History{doc.aiCostMicros ? ` · reading cost $${(doc.aiCostMicros / 1_000_000).toFixed(4)}${doc.aiModel ? ` (${doc.aiModel})` : ''}` : ''}</summary>
          <ol className="mt-2 space-y-1">
            {doc.events.map((e) => (
              <li key={e.id}>
                <span className="text-muted-foreground">{when(e.createdAt)}</span> · {STATUS_LABEL[e.toStatus]}
                {e.note ? ` · ${e.note}` : ''}
              </li>
            ))}
          </ol>
        </details>
      </CardContent>
    </Card>
  );
}

export function WhatsAppInboxPage() {
  const [params, setParams] = useSearchParams();
  const selected = params.get('doc');
  const [filter, setFilter] = useState(selected ? 'all' : 'check');
  const statuses = useMemo(() => FILTERS.find((f) => f.key === filter)?.statuses ?? [], [filter]);
  const list = useQuery({
    queryKey: ['whatsapp-intake', 'list', filter],
    queryFn: async () => body<InboxList>(await api.get('/whatsapp-intake/documents', { params: statuses.length ? { status: statuses.join(',') } : {} })),
    // The live feed: new photos and status changes show up without a reload.
    refetchInterval: 10_000,
  });
  const counts = list.data?.counts ?? {};
  const countFor = (f: (typeof FILTERS)[number]) => (f.statuses.length ? f.statuses.reduce((n, s) => n + (counts[s] ?? 0), 0) : Object.values(counts).reduce((n, c) => n + (c ?? 0), 0));
  const open = (id: string | null) => setParams(id ? { doc: id } : {}, { replace: true });

  return (
    <AppLayout active="WhatsApp Inbox">
      <PageHeader title="WhatsApp Inbox" description="Bills, receipts and visiting cards sent on WhatsApp: check what was read, correct it, then approve or reject.">
        <Button asChild variant="outline">
          <Link to="/settings?tab=whatsapp">Settings</Link>
        </Button>
      </PageHeader>
      <div className="mb-3 flex flex-wrap gap-2" role="tablist" aria-label="Filter">
        {FILTERS.map((f) => (
          <Button key={f.key} role="tab" aria-selected={filter === f.key} size="sm" variant={filter === f.key ? 'default' : 'outline'} onClick={() => setFilter(f.key)}>
            {f.label}
            <span className="ml-1 opacity-70">{countFor(f)}</span>
          </Button>
        ))}
      </div>
      {list.isError ? <p role="alert" className="mb-4 text-sm text-destructive">{getApiErrorMessage(list.error, 'Could not load the WhatsApp Inbox.')}</p> : null}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <Card className={selected ? 'max-md:hidden' : undefined}>
          <CardContent className="p-0">
            {list.isLoading ? (
              <p className="px-4 py-6 text-sm text-muted-foreground">Loading…</p>
            ) : !list.data?.items.length ? (
              <div className="px-4 py-8 text-center text-sm text-muted-foreground">
                <MessageCircle className="mx-auto mb-2 h-6 w-6" />
                Nothing here. Photos of bills, receipts and visiting cards sent on WhatsApp appear here.
              </div>
            ) : (
              <ul className="divide-y" data-testid="intake-list">
                {list.data.items.map((item) => (
                  <li key={item.id}>
                    <button type="button" onClick={() => open(item.id)} className={`w-full px-4 py-3 text-left text-sm hover:bg-muted/50 ${selected === item.id ? 'bg-muted' : ''}`}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium">{item.docType ? TYPE_LABEL[item.docType] : 'Document'}</span>
                        <Badge variant={STATUS_VARIANT[item.status]}>{STATUS_LABEL[item.status]}</Badge>
                      </div>
                      <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{item.summary ?? item.error ?? 'Not read yet'}</p>
                      <p className="mt-1 text-xs text-muted-foreground">{item.sender ?? item.phoneNumber} · {when(item.createdAt)}{item.confidence !== null ? ` · ${percent(item.confidence)}` : ''}</p>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
        {selected ? <DocumentPanel id={selected} onClose={() => open(null)} /> : <Card className="max-md:hidden"><CardContent className="py-8 text-center text-sm text-muted-foreground">Choose a document to see it.</CardContent></Card>}
      </div>
    </AppLayout>
  );
}

export default WhatsAppInboxPage;
