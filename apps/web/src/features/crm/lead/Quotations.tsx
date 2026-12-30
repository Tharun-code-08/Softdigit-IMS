import { useId, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { ProductPicker } from '@/components/products/ProductPicker';
import { FormErrorBanner, QueryState, StatusBadge } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Plus, Send, X } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { Product } from '@/hooks/use-products';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatMoney } from '@/lib/format-money';
import { toastQuotationSent } from '@/lib/quotation-sent-toast';
import { Panel } from '../components/bits';
import { useCreateQuotation, useLeadQuotations, useSellableProducts, useSendQuotation } from '../hooks';
import type { LeadDetail } from '../types';
import { dayFromToday, dayText } from '../when';

/** The quotations made from this lead. */
export function Quotations({ leadId, mayQuote }: { leadId: string; mayQuote: boolean }) {
  const navigate = useNavigate();
  const quotations = useLeadQuotations(leadId);
  const send = useSendQuotation(leadId);
  return (
    <Panel title="Quotations">
      <QueryState query={quotations} what="quotations" rows={1} cols={3} empty={<p className="text-sm text-muted-foreground">No quotation yet.</p>}>
        {(all) => (
          <ul className="divide-y divide-border text-sm">
            {all.map((one) => (
              <li key={one.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 first:pt-0 last:pb-0">
                <span className="font-medium">{one.quoteNumber}</span>
                <StatusBadge status={one.status} />
                <span className="text-muted-foreground">{dayText(one.quoteDate)}</span>
                <span className="ml-auto tabular-nums">{one.totalValue === null ? '' : formatMoney(Number(one.totalValue))}</span>
                {mayQuote && one.status === 'DRAFT' ? (
                  <Button type="button" size="sm" variant="outline" aria-label={`Send ${one.quoteNumber}`} loading={send.isPending && send.variables === one.id} disabled={send.isPending}
                    onClick={() => send.mutate(one.id, {
                      onSuccess: (sent) => toastQuotationSent({ emailDelivery: sent.emailDelivery ?? undefined, whatsappDelivery: sent.whatsappDelivery ?? undefined }, navigate, `${one.quoteNumber}: `),
                      onError: (error) => toast.error(getApiErrorMessage(error, 'Could not send the quotation')),
                    })}>
                    <Send aria-hidden="true" /> Send
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </QueryState>
    </Panel>
  );
}

export function QuotationDialog({ lead, open, onClose }: { lead: LeadDetail; open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Create quotation</DialogTitle>
          <DialogDescription>For {lead.organisation ?? lead.name}. It is saved as a draft; you send it when it is right.</DialogDescription>
        </DialogHeader>
        {open && lead.shop ? <QuotationForm lead={lead} shopId={lead.shop.id} onClose={onClose} /> : null}
      </DialogContent>
    </Dialog>
  );
}

type Line = { id: number; product: Product | null; quantity: string; price: string };
const newLine = (id: number): Line => ({ id, product: null, quantity: '1', price: '' });
const lineTotal = (line: Line) => Number(line.quantity) * Number(line.price) || 0;

function QuotationForm({ lead, shopId, onClose }: { lead: LeadDetail; shopId: string; onClose: () => void }) {
  const id = useId();
  const products = useSellableProducts(shopId, true);
  const create = useCreateQuotation(lead.id);
  // One per opened form: a repeat after a lost answer gives the quotation that was made.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [lines, setLines] = useState<Line[]>(() => [newLine(0)]);
  const [validUntil, setValidUntil] = useState('');
  const [remarks, setRemarks] = useState('');
  const [problem, setProblem] = useState('');
  const set = (lineId: number, change: Partial<Line>) => setLines((now) => now.map((one) => (one.id === lineId ? { ...one, ...change } : one)));

  const save = (event: FormEvent) => {
    event.preventDefault();
    const chosen = lines.filter((line) => line.product);
    const wrong = chosen.length === 0 ? 'Choose a product'
      : chosen.some((line) => !(Number(line.quantity) > 0)) ? 'Type a quantity for every product'
        : chosen.some((line) => line.price.trim() === '' || !(Number(line.price) >= 0)) ? 'Type a price for every product' : '';
    setProblem(wrong);
    if (wrong) return;
    create.mutate({
      idempotencyKey, validUntil: validUntil || undefined, remarks: remarks.trim() || undefined,
      items: chosen.map((line) => ({ productId: line.product!.id, quantity: Number(line.quantity), uom: line.product!.uom || undefined, unitPrice: Number(line.price) })),
    }, {
      onSuccess: (made) => { toast.success(`Quotation ${made.quoteNumber} saved as a draft`); onClose(); },
      onError: (error) => setProblem(getApiErrorMessage(error, 'Could not save the quotation')),
    });
  };

  return (
    <form onSubmit={save} className="space-y-4" noValidate>
      {lead.need ? <p className="rounded-lg bg-muted/60 px-3 py-2 text-sm"><span className="text-muted-foreground">They need: </span>{lead.need}</p> : null}
      {products.isError ? <FormErrorBanner message={getApiErrorMessage(products.error, 'Could not load the products.')} onRetry={() => void products.refetch()} /> : null}
      <ul className="space-y-3">
        {lines.map((line, i) => (
          <li key={line.id} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2 sm:grid-cols-[minmax(0,1fr)_6rem_8rem_auto]">
            <div className="col-span-3 space-y-1.5 sm:col-span-1">
              <Label htmlFor={`${id}-product-${line.id}`}>Product</Label>
              <ProductPicker id={`${id}-product-${line.id}`} ariaLabel={`Product, line ${i + 1}`} products={products.data ?? []} value={line.product?.id} price="selling" disabled={products.isLoading}
                placeholder={products.isLoading ? 'Loading products…' : undefined} onSelect={(product) => set(line.id, { product, price: String(product.sellingPrice) })} />
            </div>
            <div className="space-y-1.5"><Label htmlFor={`${id}-quantity-${line.id}`}>Quantity</Label><Input id={`${id}-quantity-${line.id}`} type="number" min="0" step="any" inputMode="decimal" value={line.quantity} onChange={(e) => set(line.id, { quantity: e.target.value })} /></div>
            <div className="space-y-1.5"><Label htmlFor={`${id}-price-${line.id}`}>Price each (₹)</Label><Input id={`${id}-price-${line.id}`} type="number" min="0" step="any" inputMode="decimal" value={line.price} onChange={(e) => set(line.id, { price: e.target.value })} /></div>
            <Button type="button" variant="ghost" size="icon" className="h-10" aria-label={`Remove line ${i + 1}`} disabled={lines.length === 1} onClick={() => setLines((now) => now.filter((one) => one.id !== line.id))}><X aria-hidden="true" /></Button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button type="button" variant="outline" size="sm" onClick={() => setLines((now) => [...now, newLine(Math.max(...now.map((one) => one.id)) + 1)])}><Plus aria-hidden="true" /> Add a product</Button>
        <p className="text-sm" aria-live="polite">Sum of the lines: <strong className="tabular-nums">{formatMoney(lines.reduce((sum, line) => sum + (line.product ? lineTotal(line) : 0), 0))}</strong></p>
      </div>
      <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
        <div className="space-y-1.5"><Label htmlFor={`${id}-until`}>Valid until</Label><Input id={`${id}-until`} type="date" min={dayFromToday(0)} value={validUntil} onChange={(e) => setValidUntil(e.target.value)} /></div>
        <div className="space-y-1.5"><Label htmlFor={`${id}-remarks`}>Remarks</Label><Input id={`${id}-remarks`} value={remarks} maxLength={1000} onChange={(e) => setRemarks(e.target.value)} /></div>
      </div>
      <FormErrorBanner message={problem} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit" loading={create.isPending}>Save quotation</Button>
      </DialogFooter>
    </form>
  );
}
