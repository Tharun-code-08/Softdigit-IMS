import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { CommentsPanel } from '@/components/comments/CommentsPanel';
import { CommentOnCreate } from '@/components/comments/CommentOnCreate';
import { useCommentOnCreate } from '@/hooks/use-comment-on-create';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useProducts } from '@/hooks/use-products';
import { ProductPicker } from '@/components/products/ProductPicker';
import { useShops } from '@/hooks/use-shops';
import {
  MATERIAL_REQUEST_STATUS_LABEL,
  useCancelMaterialRequest,
  useCreateMaterialRequest,
  useMaterialRequest,
  useMaterialRequestApprovers,
  useMaterialRequests,
  useReorderCheck,
  useSubmitMaterialRequest,
  useUpdateMaterialRequest,
  type MaterialRequest,
  type MaterialRequestInput,
  type MaterialRequestPurpose,
  type MaterialRequestStatus,
} from '@/hooks/use-material-requests';
import { getApiErrorMessage } from '@/lib/api-error';
import { RequestOrdersPanel } from '@/components/material-requests/RequestOrdersPanel';
import { hasAnyPermission } from '@/lib/permissions';
import { rowOpenProps } from '@/lib/row-open';
import { useAuthStore } from '@/store/authStore';

const fieldClass = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm';
const PURPOSE_LABEL: Record<MaterialRequestPurpose, string> = { PURCHASE: 'Buy', TRANSFER: 'Move from another shop' };
const STATUS_TONE: Record<MaterialRequestStatus, string> = {
  DRAFT: 'bg-muted text-muted-foreground',
  PENDING_APPROVAL: 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300',
  APPROVED: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300',
  REJECTED: 'bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300',
  ORDERED: 'bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300',
  CANCELLED: 'bg-muted text-muted-foreground line-through',
};
const day = (value: string | null) => (value ? new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

function StatusPill({ status }: { status: MaterialRequestStatus }) {
  return <span className={`inline-block rounded px-2 py-0.5 text-xs font-medium ${STATUS_TONE[status]}`}>{MATERIAL_REQUEST_STATUS_LABEL[status]}</span>;
}

type Draft = { shopId: string; purpose: MaterialRequestPurpose; requiredBy: string; notes: string; items: { productId: string; quantity: string; notes: string }[] };
const emptyLine = () => ({ productId: '', quantity: '1', notes: '' });

/** A new request, or a draft or rejected one being changed. */
function RequestForm({ initial, onDone }: { initial?: MaterialRequest; onDone: (id?: string) => void }) {
  const user = useAuthStore((s) => s.user);
  const shops = useShops().data ?? [];
  const [draft, setDraft] = useState<Draft>(() => ({
    shopId: initial?.shopId ?? user?.shopId ?? '',
    purpose: initial?.purpose ?? 'PURCHASE',
    requiredBy: initial?.requiredBy?.slice(0, 10) ?? '',
    notes: initial?.notes ?? '',
    items: initial?.items?.length ? initial.items.map((i) => ({ productId: i.productId, quantity: String(Number(i.quantity)), notes: i.notes ?? '' })) : [emptyLine()],
  }));
  const products = (useProducts({ isActive: true, limit: 500, shopId: draft.shopId || undefined }).data?.items ?? []).filter((p) => !p.isTemplate);
  const create = useCreateMaterialRequest();
  const update = useUpdateMaterialRequest();
  const comment = useCommentOnCreate('material-requests');
  const busy = create.isPending || update.isPending || comment.sending;
  const setLine = (index: number, patch: Partial<Draft['items'][number]>) => setDraft((d) => ({ ...d, items: d.items.map((l, i) => (i === index ? { ...l, ...patch } : l)) }));
  const lines = draft.items.filter((l) => l.productId);
  const save = () => {
    if (!draft.shopId) return toast.error('Choose the shop the goods are for');
    if (!lines.length) return toast.error('Add at least one product');
    if (lines.some((l) => !(Number(l.quantity) > 0))) return toast.error('Every line needs a quantity above zero');
    const input: MaterialRequestInput = {
      shopId: draft.shopId,
      purpose: draft.purpose,
      requiredBy: draft.requiredBy || undefined,
      notes: draft.notes || undefined,
      items: lines.map((l) => ({ productId: l.productId, quantity: Number(l.quantity), notes: l.notes || undefined })),
    };
    const done = { onSuccess: async (r: MaterialRequest) => { toast.success(`Saved ${r.requestNumber}`); await comment.send(r.id); onDone(r.id); }, onError: (e: unknown) => toast.error(getApiErrorMessage(e, 'Could not save the request')) };
    if (initial) update.mutate({ id: initial.id, input }, done);
    else create.mutate(input, done);
  };

  return (
    <Card data-testid="material-request-form">
      <CardHeader>
        <CardTitle>{initial ? `Change ${initial.requestNumber}` : 'New material request'}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 max-md:grid-cols-2 max-md:[&>*]:min-w-0 sm:grid-cols-3">
          <div className="space-y-1 max-md:col-span-2">
            <Label htmlFor="mr-shop">Shop</Label>
            <select id="mr-shop" className={fieldClass} value={draft.shopId} disabled={!!initial} onChange={(e) => setDraft({ ...draft, shopId: e.target.value })}>
              <option value="">Choose a shop</option>
              {shops.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.shopName}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="mr-purpose">To</Label>
            <select id="mr-purpose" className={fieldClass} value={draft.purpose} onChange={(e) => setDraft({ ...draft, purpose: e.target.value as MaterialRequestPurpose })}>
              {(Object.keys(PURPOSE_LABEL) as MaterialRequestPurpose[]).map((p) => (
                <option key={p} value={p}>
                  {PURPOSE_LABEL[p]}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="mr-required">Needed by</Label>
            <Input id="mr-required" type="date" value={draft.requiredBy} onChange={(e) => setDraft({ ...draft, requiredBy: e.target.value })} />
          </div>
        </div>
        <div className="space-y-2">
          <p className="text-sm font-medium">Products</p>
          {draft.items.map((line, index) => {
            const product = products.find((p) => p.id === line.productId);
            return (
              <div key={index} className="grid grid-cols-12 items-center gap-2">
                <div className="col-span-12 sm:col-span-6">
                  <ProductPicker
                    products={products}
                    value={line.productId}
                    ariaLabel={`Line ${index + 1} product`}
                    onSelect={(p) => setLine(index, { productId: p.id })}
                  />
                </div>
                <Input aria-label={`Line ${index + 1} quantity`} className="col-span-4 sm:col-span-2" type="number" inputMode="decimal" min="0" value={line.quantity} onChange={(e) => setLine(index, { quantity: e.target.value })} />
                <span className="col-span-2 text-xs text-muted-foreground sm:col-span-1">{product?.uom ?? ''}</span>
                <Input aria-label={`Line ${index + 1} note`} className="col-span-5 sm:col-span-2" placeholder="Note" value={line.notes} onChange={(e) => setLine(index, { notes: e.target.value })} />
                <Button type="button" variant="ghost" size="sm" className="col-span-1 max-md:px-0 max-md:text-lg" aria-label={`Remove line ${index + 1}`} disabled={draft.items.length <= 1} onClick={() => setDraft((d) => ({ ...d, items: d.items.filter((_, i) => i !== index) }))}>
                  ×
                </Button>
              </div>
            );
          })}
          <Button type="button" variant="outline" size="sm" onClick={() => setDraft((d) => ({ ...d, items: [...d.items, emptyLine()] }))}>
            Add product
          </Button>
        </div>
        <div className="space-y-1">
          <Label htmlFor="mr-notes">Notes</Label>
          <Input id="mr-notes" value={draft.notes} maxLength={1000} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} />
        </div>
        {!initial && <CommentOnCreate comment={comment} />}
        <div className="m-sticky-actions flex gap-2">
          <Button onClick={save} disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
          <Button variant="ghost" onClick={() => onDone()}>
            Cancel
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

/** One request: its lines, where it stands, and what can be done with it next. */
function RequestDetail({ id, canEdit, onEdit, onClose }: { id: string; canEdit: boolean; onEdit: (r: MaterialRequest) => void; onClose: () => void }) {
  const user = useAuthStore((s) => s.user);
  const request = useMaterialRequest(id).data;
  // The company's other active members (staff cannot read the people list).
  const users = useMaterialRequestApprovers(canEdit).data ?? [];
  const submit = useSubmitMaterialRequest();
  const cancel = useCancelMaterialRequest();
  const [approverId, setApproverId] = useState('');
  if (!request) return <p className="text-sm text-muted-foreground">Loading the request…</p>;
  const editable = request.status === 'DRAFT' || request.status === 'REJECTED';
  const approvers = users.filter((u) => u.id !== user?.id && u.id !== request.requestedById);
  const approver = users.find((u) => u.id === request.approvalAssigneeId);

  return (
    <Card data-testid="material-request-detail">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2">
          {request.requestNumber} <StatusPill status={request.status} />
        </CardTitle>
        <Button variant="ghost" size="sm" onClick={onClose}>
          Back to the list
        </Button>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <dl className="grid gap-2 max-md:grid-cols-2 max-md:gap-3 sm:grid-cols-4">
          <div>
            <dt className="text-xs text-muted-foreground">Shop</dt>
            <dd>{request.shop.shopName}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">To</dt>
            <dd>{PURPOSE_LABEL[request.purpose]}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Raised</dt>
            <dd>
              {day(request.requestDate)}
              {request.source === 'REORDER' ? ' (reorder level)' : ''}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Needed by</dt>
            <dd>{day(request.requiredBy)}</dd>
          </div>
        </dl>
        {request.notes ? <p className="text-muted-foreground">{request.notes}</p> : null}
        <table className="w-full text-sm" data-testid="material-request-lines">
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th className="py-1 font-medium">Product</th>
              <th className="py-1 text-right font-medium" data-mobile-cell="amount">Quantity</th>
              <th className="py-1 pl-3 font-medium">Note</th>
            </tr>
          </thead>
          <tbody>
            {(request.items ?? []).map((line) => (
              <tr key={line.id ?? line.productId} className="border-t">
                <td className="py-1.5">
                  <span className="font-mono text-xs">{line.product?.productCode}</span> {line.product?.description}
                </td>
                <td className="py-1.5 text-right tabular-nums">
                  {Number(line.quantity)} {line.product?.uom}
                  {Number(line.orderedQuantity ?? 0) > 0 ? <span className="block text-xs text-muted-foreground">{Number(line.orderedQuantity)} ordered</span> : null}
                </td>
                <td className="py-1.5 pl-3 text-muted-foreground">{line.notes ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <RequestOrdersPanel request={request} />
        {request.status === 'REJECTED' && request.rejectionReason ? (
          <p className="rounded-md border border-red-200 bg-red-50 p-2 text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">Rejected: {request.rejectionReason}</p>
        ) : null}
        {request.status === 'PENDING_APPROVAL' ? (
          <p className="text-muted-foreground">
            Waiting for {approver?.name ?? 'the approver'} to decide it in{' '}
            <Link className="text-primary underline" to={request.approvalId ? `/approvals/${request.approvalId}` : '/approvals'}>
              Approvals
            </Link>
            .
          </p>
        ) : null}
        {canEdit && editable ? (
          <div className="flex flex-wrap items-end gap-2 border-t pt-3 max-md:[&>button]:flex-1">
            <div className="space-y-1 max-md:w-full">
              <Label htmlFor="mr-approver">Approver</Label>
              <select id="mr-approver" className={`${fieldClass} w-64 max-md:w-full`} value={approverId} onChange={(e) => setApproverId(e.target.value)}>
                <option value="">Choose who approves it</option>
                {approvers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {/* Names only (staff see no one's email); a short suffix tells apart people with the same name. */}
                    {approvers.filter((o) => o.name === u.name).length > 1 ? `${u.name} · ${u.id.slice(0, 4)}` : u.name}
                  </option>
                ))}
              </select>
            </div>
            <Button
              disabled={!approverId || submit.isPending}
              onClick={() =>
                submit.mutate(
                  { id: request.id, approverId },
                  { onSuccess: () => toast.success(`Sent ${request.requestNumber} for approval`), onError: (e) => toast.error(getApiErrorMessage(e, 'Could not send it for approval')) },
                )
              }
            >
              Send for approval
            </Button>
            <Button variant="outline" onClick={() => onEdit(request)}>
              Change
            </Button>
          </div>
        ) : null}
        {canEdit && (editable || request.status === 'APPROVED') ? (
          <Button
            variant="ghost"
            className="text-destructive"
            disabled={cancel.isPending}
            onClick={() => cancel.mutate(request.id, { onSuccess: () => toast.success(`Cancelled ${request.requestNumber}`), onError: (e) => toast.error(getApiErrorMessage(e, 'Could not cancel it')) })}
          >
            Cancel request
          </Button>
        ) : null}
        <CommentsPanel kind="material-requests" recordId={request.id} />
      </CardContent>
    </Card>
  );
}

/** B3.3a: material requests: a shop asks for goods to buy or move, approved in the approvals inbox. */
export function MaterialRequestsPage() {
  const user = useAuthStore((s) => s.user);
  const canEdit = hasAnyPermission(user, 'shop:write', 'material_request:write');
  const [params, setParams] = useSearchParams();
  const record = params.get('record');
  const [status, setStatus] = useState('');
  const [form, setForm] = useState<{ editing?: MaterialRequest } | null>(null);
  const list = useMaterialRequests({ status });
  const reorder = useReorderCheck();
  const open = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('record', id);
    else next.delete('record');
    setParams(next);
  };

  return (
    <AppLayout>
      <div className="space-y-6">
        <PageHeader title="Material requests" description="Ask for goods to buy or to move from another shop; an approver decides each request in Approvals.">
          {canEdit && !form ? (
            <>
              <Button
                variant="outline"
                disabled={reorder.isPending}
                title="Raise draft requests for products at or below their reorder level (this also runs every night)"
                onClick={() =>
                  reorder.mutate(undefined, {
                    onSuccess: (run) =>
                      toast.success(
                        run.requests.length
                          ? `Raised ${run.requests.map((r) => r.requestNumber).join(', ')} for products at their reorder level`
                          : run.skippedOpen
                            ? 'Products at their reorder level are already asked for or ordered'
                            : 'No products are at their reorder level',
                      ),
                    onError: (e) => toast.error(getApiErrorMessage(e, 'Could not check reorder levels')),
                  })
                }
              >
                Check reorder levels
              </Button>
              <Button onClick={() => setForm({})}>New request</Button>
            </>
          ) : null}
        </PageHeader>
        {form ? (
          <RequestForm
            initial={form.editing}
            onDone={(id) => {
              setForm(null);
              if (id) open(id);
            }}
          />
        ) : record ? (
          <RequestDetail id={record} canEdit={canEdit} onEdit={(r) => setForm({ editing: r })} onClose={() => open(null)} />
        ) : (
          <Card>
            <CardContent className="space-y-3 pt-6">
              <div className="flex items-center gap-2">
                <Label htmlFor="mr-status">Status</Label>
                <select id="mr-status" className={`${fieldClass} w-56 max-md:w-full`} value={status} onChange={(e) => setStatus(e.target.value)}>
                  <option value="">All</option>
                  {(Object.keys(MATERIAL_REQUEST_STATUS_LABEL) as MaterialRequestStatus[]).map((s) => (
                    <option key={s} value={s}>
                      {MATERIAL_REQUEST_STATUS_LABEL[s]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm" data-testid="material-request-list">
                  <thead className="text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="py-2 font-medium">Request</th>
                      <th className="py-2 font-medium">Shop</th>
                      <th className="py-2 font-medium">To</th>
                      <th className="py-2 text-right font-medium">Lines</th>
                      <th className="py-2 pl-3 font-medium">Needed by</th>
                      <th className="py-2 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(list.data ?? []).map((r) => (
                      <tr key={r.id} className="border-t" {...rowOpenProps(() => open(r.id))}>
                        <td className="py-2">
                          <button type="button" className="font-mono text-primary underline" onClick={() => open(r.id)}>
                            {r.requestNumber}
                          </button>
                          {r.source === 'REORDER' ? <span className="ml-2 rounded bg-sky-100 px-1.5 py-0.5 text-[11px] text-sky-800 dark:bg-sky-500/15 dark:text-sky-300">Reorder</span> : null}
                        </td>
                        <td className="py-2">{r.shop.shopName}</td>
                        <td className="py-2">{PURPOSE_LABEL[r.purpose]}</td>
                        <td className="py-2 text-right tabular-nums">{r._count?.items ?? r.items?.length ?? 0}</td>
                        <td className="py-2 pl-3">{day(r.requiredBy)}</td>
                        <td className="py-2">
                          <StatusPill status={r.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!list.isLoading && !list.data?.length ? <p className="py-8 text-center text-sm text-muted-foreground">No material requests{status ? ' with this status' : ''}.</p> : null}
              </div>
            </CardContent>
          </Card>
        )}
      </div>
    </AppLayout>
  );
}

export default MaterialRequestsPage;
