import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useGoodsReceipts } from '@/hooks/use-goods-receipts';
import { useShops } from '@/hooks/use-shops';
import {
  useChargeAccounts,
  useCreateLandedCost,
  useDeleteLandedCost,
  useLandedCost,
  useLandedCosts,
  usePostLandedCost,
  useUpdateLandedCost,
  type LandedCostAllocation,
  type LandedCostInput,
  type LandedCostVoucher,
} from '@/hooks/use-landed-costs';
import { getApiErrorMessage } from '@/lib/api-error';
import { hasAnyPermission } from '@/lib/permissions';
import { rowOpenProps } from '@/lib/row-open';
import { useAuthStore } from '@/store/authStore';
import { ChoiceSelect } from '@/components/shared/choice-select';

const money = (v: string | number | null | undefined) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(v ?? 0));
const day = (v: string) => new Date(v).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const today = () => new Date().toISOString().slice(0, 10);
const ALLOCATION_LABEL: Record<LandedCostAllocation, string> = { VALUE: 'By value', QUANTITY: 'By quantity' };

type Draft = { shopId: string; voucherDate: string; allocation: LandedCostAllocation; notes: string; receiptIds: string[]; charges: { description: string; amount: string; accountId: string }[] };
const emptyCharge = () => ({ description: '', amount: '', accountId: '' });

/** A new voucher, or a draft being changed: receipts, how to spread, and the charges. */
function VoucherForm({ initial, onDone }: { initial?: LandedCostVoucher; onDone: (id?: string) => void }) {
  const user = useAuthStore((s) => s.user);
  const shops = useShops().data ?? [];
  const accounts = useChargeAccounts().data ?? [];
  const [draft, setDraft] = useState<Draft>(() => ({
    shopId: initial?.shopId ?? user?.shopId ?? '',
    voucherDate: initial?.voucherDate?.slice(0, 10) ?? today(),
    allocation: initial?.allocation ?? 'VALUE',
    notes: initial?.notes ?? '',
    receiptIds: initial?.receipts?.map((r) => r.grId) ?? [],
    charges: initial?.charges?.length ? initial.charges.map((c) => ({ description: c.description, amount: String(Number(c.amount)), accountId: c.accountId ?? '' })) : [emptyCharge()],
  }));
  const receipts = (useGoodsReceipts({ shopId: draft.shopId || undefined, status: 'POSTED' }).data?.items ?? []).filter((gr) => !draft.shopId || gr.shopId === draft.shopId);
  const create = useCreateLandedCost();
  const update = useUpdateLandedCost();
  const busy = create.isPending || update.isPending;
  const setCharge = (i: number, patch: Partial<Draft['charges'][number]>) => setDraft((d) => ({ ...d, charges: d.charges.map((c, j) => (j === i ? { ...c, ...patch } : c)) }));
  const charges = draft.charges.filter((c) => c.description.trim() || c.amount);
  const total = charges.reduce((a, c) => a + (Number(c.amount) || 0), 0);
  const save = () => {
    if (!draft.shopId) return toast.error('Choose the shop');
    if (!draft.receiptIds.length) return toast.error('Pick at least one posted goods receipt');
    if (!charges.length || charges.some((c) => !c.description.trim() || !(Number(c.amount) > 0))) return toast.error('Every charge needs a description and an amount');
    const input: LandedCostInput = {
      shopId: draft.shopId,
      voucherDate: draft.voucherDate,
      allocation: draft.allocation,
      notes: draft.notes || undefined,
      receiptIds: draft.receiptIds,
      charges: charges.map((c) => ({ description: c.description.trim(), amount: Number(c.amount), accountId: c.accountId || undefined })),
    };
    const done = { onSuccess: (v: LandedCostVoucher) => { toast.success(`Saved ${v.voucherNumber}`); onDone(v.id); }, onError: (e: unknown) => toast.error(getApiErrorMessage(e, 'Could not save the voucher')) };
    if (initial) update.mutate({ id: initial.id, input }, done);
    else create.mutate(input, done);
  };

  return (
    <Card data-testid="landed-cost-form">
      <CardHeader>
        <CardTitle>{initial ? `Change ${initial.voucherNumber}` : 'New landed cost'}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 max-md:grid-cols-2 max-md:[&>*]:min-w-0 sm:grid-cols-3">
          <div className="space-y-1 max-md:col-span-2">
            <Label htmlFor="lc-shop">Shop</Label>
            <ChoiceSelect
              id="lc-shop"
              value={draft.shopId}
              disabled={!!initial}
              onValueChange={(shopId) => setDraft({ ...draft, shopId, receiptIds: [] })}
              emptyLabel="Choose a shop"
              options={shops.map((s) => ({ value: s.id, label: s.shopName }))}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="lc-date">Date</Label>
            <Input id="lc-date" type="date" value={draft.voucherDate} max={today()} onChange={(e) => setDraft({ ...draft, voucherDate: e.target.value })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="lc-allocation">Spread the charges</Label>
            <ChoiceSelect
              id="lc-allocation"
              value={draft.allocation}
              onValueChange={(next) => setDraft({ ...draft, allocation: next as LandedCostAllocation })}
              options={(Object.keys(ALLOCATION_LABEL) as LandedCostAllocation[]).map((a) => ({ value: a, label: ALLOCATION_LABEL[a] }))}
            />
          </div>
        </div>
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium">Goods receipts</legend>
          {receipts.length ? (
            <div className="grid max-h-56 gap-1 overflow-y-auto sm:grid-cols-2">
              {receipts.map((gr) => (
                <label key={gr.id} className="flex items-center gap-2 rounded border px-2 py-1 text-sm max-md:min-h-11 max-md:rounded-xl max-md:px-3">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-primary"
                    checked={draft.receiptIds.includes(gr.id)}
                    onChange={() => setDraft((d) => ({ ...d, receiptIds: d.receiptIds.includes(gr.id) ? d.receiptIds.filter((x) => x !== gr.id) : [...d.receiptIds, gr.id] }))}
                  />
                  <span className="font-mono text-xs">{gr.grNumber}</span>
                  <span className="truncate text-muted-foreground">{gr.supplierName}</span>
                  <span className="ml-auto tabular-nums">{money(gr.totalValue)}</span>
                </label>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{draft.shopId ? 'No posted goods receipts for this shop.' : 'Choose a shop to pick its receipts.'}</p>
          )}
        </fieldset>
        <div className="space-y-2">
          <p className="text-sm font-medium">Charges</p>
          {draft.charges.map((c, i) => (
            <div key={i} className="grid grid-cols-12 items-center gap-2">
              <Input aria-label={`Charge ${i + 1} description`} className="col-span-12 sm:col-span-4" placeholder="Freight, duty, insurance…" value={c.description} onChange={(e) => setCharge(i, { description: e.target.value })} />
              <Input aria-label={`Charge ${i + 1} amount`} className="col-span-4 sm:col-span-2" type="number" inputMode="decimal" min="0" step="0.01" value={c.amount} onChange={(e) => setCharge(i, { amount: e.target.value })} />
              <ChoiceSelect
                aria-label={`Charge ${i + 1} account`}
                className="col-span-7 sm:col-span-5"
                search="accounts"
                value={c.accountId}
                onValueChange={(accountId) => setCharge(i, { accountId })}
                emptyLabel="Expenses Included In Valuation"
                options={accounts.map((a) => ({ value: a.id, label: `${a.code} · ${a.name}` }))}
              />
              <Button type="button" variant="ghost" size="sm" className="col-span-1 max-md:px-0 max-md:text-lg" aria-label={`Remove charge ${i + 1}`} disabled={draft.charges.length <= 1} onClick={() => setDraft((d) => ({ ...d, charges: d.charges.filter((_, j) => j !== i) }))}>
                ×
              </Button>
            </div>
          ))}
          <div className="flex items-center justify-between">
            <Button type="button" variant="outline" size="sm" onClick={() => setDraft((d) => ({ ...d, charges: [...d.charges, emptyCharge()] }))}>
              Add charge
            </Button>
            <span className="text-sm font-medium tabular-nums" data-testid="landed-cost-total">
              Total {money(total)}
            </span>
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor="lc-notes">Notes</Label>
          <Input id="lc-notes" value={draft.notes} maxLength={1000} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} />
        </div>
        <div className="m-sticky-actions flex gap-2">
          <Button onClick={save} disabled={busy}>
            {busy ? 'Saving…' : 'Save draft'}
          </Button>
          <Button variant="ghost" onClick={() => onDone()}>
            Cancel
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

/** One voucher: its charges, how they spread over the receipt lines, and posting it. */
function VoucherDetail({ id, canEdit, onEdit, onClose }: { id: string; canEdit: boolean; onEdit: (v: LandedCostVoucher) => void; onClose: () => void }) {
  const voucher = useLandedCost(id).data;
  const post = usePostLandedCost();
  const remove = useDeleteLandedCost();
  if (!voucher) return <p className="text-sm text-muted-foreground">Loading the voucher…</p>;
  const draft = voucher.status === 'DRAFT';
  const rows = draft
    ? (voucher.preview ?? []).map((l) => ({ key: l.grItemId, label: `${l.grNumber} · ${l.productCode}`, quantity: l.quantity, amount: l.amount, onHand: l.onHand, stock: l.stockAmount, cogs: l.cogsAmount }))
    : (voucher.lines ?? []).map((l) => ({ key: l.id, label: l.product.productCode, quantity: l.grItem.quantity, amount: l.amount, onHand: null as string | null, stock: l.stockAmount, cogs: l.cogsAmount }));
  const sum = (k: 'stock' | 'cogs') => rows.reduce((a, r) => a + Number(r[k]), 0);

  return (
    <Card data-testid="landed-cost-detail">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 max-md:flex-nowrap">
        <CardTitle className="flex items-center gap-2">
          {voucher.voucherNumber}
          <span className={`rounded px-2 py-0.5 text-xs font-medium ${draft ? 'bg-muted text-muted-foreground' : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300'}`}>{draft ? 'Draft' : 'Posted'}</span>
        </CardTitle>
        <Button variant="ghost" size="sm" onClick={onClose}>
          Back to the list
        </Button>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <p className="text-muted-foreground">
          {voucher.shop.shopName} · {day(voucher.voucherDate)} · {ALLOCATION_LABEL[voucher.allocation].toLowerCase()} · receipts {(voucher.receipts ?? []).map((r) => r.goodsReceipt.grNumber).join(', ')}
        </p>
        <ul className="space-y-0.5" data-testid="landed-cost-charges">
          {(voucher.charges ?? []).map((c) => (
            <li key={c.id} className="flex justify-between gap-2">
              <span>
                {c.description} <span className="text-muted-foreground">→ {c.account ? `${c.account.code} · ${c.account.name}` : 'Expenses Included In Valuation'}</span>
              </span>
              <span className="tabular-nums">{money(c.amount)}</span>
            </li>
          ))}
          <li className="flex justify-between border-t pt-1 font-medium">
            <span>Total</span>
            <span className="tabular-nums">{money(voucher.total)}</span>
          </li>
        </ul>
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="landed-cost-lines">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-1 font-medium">Line</th>
                <th className="py-1 text-right font-medium">Received</th>
                {draft ? <th className="py-1 text-right font-medium">Still in stock</th> : null}
                <th className="py-1 text-right font-medium" data-mobile-cell="amount">Share</th>
                <th className="py-1 text-right font-medium">To stock</th>
                <th className="py-1 text-right font-medium">To cost of goods sold</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="border-t">
                  <td className="py-1.5 font-mono text-xs">{r.label}</td>
                  <td className="py-1.5 text-right tabular-nums">{Number(r.quantity)}</td>
                  {draft ? <td className="py-1.5 text-right tabular-nums">{Number(r.onHand)}</td> : null}
                  <td className="py-1.5 text-right tabular-nums">{money(r.amount)}</td>
                  <td className="py-1.5 text-right tabular-nums">{money(r.stock)}</td>
                  <td className="py-1.5 text-right tabular-nums">{money(r.cogs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {draft && !rows.length ? <p className="py-2 text-muted-foreground">The charges can't be spread over these receipts yet.</p> : null}
        </div>
        {draft ? (
          <p className="text-muted-foreground">
            Posting adds {money(sum('stock'))} to the stock still on hand (and its cost){sum('cogs') ? ` and ${money(sum('cogs'))} to Cost of Goods Sold for goods already sold` : ''}.
          </p>
        ) : null}
        {canEdit && draft ? (
          <div className="flex flex-wrap gap-2 border-t pt-3">
            <Button
              disabled={post.isPending || !rows.length}
              onClick={() => post.mutate(voucher.id, { onSuccess: () => toast.success(`Posted ${voucher.voucherNumber}`), onError: (e) => toast.error(getApiErrorMessage(e, 'Could not post the voucher')) })}
            >
              Post
            </Button>
            <Button variant="outline" onClick={() => onEdit(voucher)}>
              Change
            </Button>
            <Button
              variant="ghost"
              className="text-destructive"
              disabled={remove.isPending}
              onClick={() =>
                remove.mutate(voucher.id, {
                  onSuccess: () => {
                    toast.success(`Deleted ${voucher.voucherNumber}`);
                    onClose();
                  },
                  onError: (e) => toast.error(getApiErrorMessage(e, 'Could not delete it')),
                })
              }
            >
              Delete draft
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

/** B3.4a: landed costs: freight, duty and insurance added to the cost of goods received. */
export function LandedCostsPage() {
  const user = useAuthStore((s) => s.user);
  const canEdit = hasAnyPermission(user, 'goods_receipt:create', 'accounting:post');
  const [params, setParams] = useSearchParams();
  const record = params.get('record');
  const [form, setForm] = useState<{ editing?: LandedCostVoucher } | null>(null);
  const list = useLandedCosts();
  const open = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('record', id);
    else next.delete('record');
    setParams(next);
  };

  return (
    <AppLayout>
      <div className="space-y-6">
        <PageHeader title="Landed costs" description="Add freight, duty and insurance to the cost of goods you received; goods already sold take their share as cost of goods sold.">
          {canEdit && !form ? <Button onClick={() => setForm({})}>New landed cost</Button> : null}
        </PageHeader>
        {form ? (
          <VoucherForm
            initial={form.editing}
            onDone={(id) => {
              setForm(null);
              if (id) open(id);
            }}
          />
        ) : record ? (
          <VoucherDetail id={record} canEdit={canEdit} onEdit={(v) => setForm({ editing: v })} onClose={() => open(null)} />
        ) : (
          <Card>
            <CardContent className="overflow-x-auto pt-6">
              <table className="w-full text-sm" data-testid="landed-cost-list">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="py-2 font-medium">Voucher</th>
                    <th className="py-2 font-medium">Shop</th>
                    <th className="py-2 font-medium">Date</th>
                    <th className="py-2 text-right font-medium">Receipts</th>
                    <th className="py-2 text-right font-medium" data-mobile-cell="amount">Charges</th>
                    <th className="py-2 pl-3 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {(list.data ?? []).map((v) => (
                    <tr key={v.id} className="border-t" {...rowOpenProps(() => open(v.id))}>
                      <td className="py-2">
                        <button type="button" className="font-mono text-primary underline" onClick={() => open(v.id)}>
                          {v.voucherNumber}
                        </button>
                      </td>
                      <td className="py-2">{v.shop.shopName}</td>
                      <td className="py-2">{day(v.voucherDate)}</td>
                      <td className="py-2 text-right tabular-nums">{v._count?.receipts ?? 0}</td>
                      <td className="py-2 text-right tabular-nums">{money(v.total)}</td>
                      <td className="py-2 pl-3">{v.status === 'DRAFT' ? 'Draft' : 'Posted'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!list.isLoading && !list.data?.length ? <p className="py-8 text-center text-sm text-muted-foreground">No landed costs yet.</p> : null}
            </CardContent>
          </Card>
        )}
      </div>
    </AppLayout>
  );
}

export default LandedCostsPage;
