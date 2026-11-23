import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useProducts, type Product } from '@/hooks/use-products';
import { useCustomers } from '@/hooks/use-customers';
import { useAuthStore } from '@/store/authStore';
import { api } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader } from '@/components/shared/page-header';
import { FreeOffers } from '@/components/pricing/SuggestedPrice';
import { useSuggestedPrices } from '@/hooks/use-suggested-prices';
import { freeOffers, suggestionRequest } from '@/lib/line-suggestions';
import { computeOrderGstTotals, computeSalesLineGst, productGstRateToLinePercents } from '@/lib/sales-order-gst';

/** `isFree`: units a pricing rule gives (B2.1c-2), sold at no charge. */
type CartLine = { product: Product; quantity: number; discountAmount: number; isFree?: boolean };

function money(value: number) {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(value);
}

export function PosPage() {
  const navigate = useNavigate();
  const user = useAuthStore((state) => state.user);
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customerId, setCustomerId] = useState('walk-in');
  const [paymentMethod, setPaymentMethod] = useState('CASH');
  const [tendered, setTendered] = useState('');
  const [busy, setBusy] = useState(false);
  const products = useProducts({ search: search || undefined, shopId: user?.shopId ?? undefined, isActive: true, limit: 30 });
  const customers = useCustomers('', { fetchAll: true });

  // B2.1c-2: with pricing on, each line sells at the price the lists and rules suggest (the server charges the same).
  const drafts = useMemo(() => cart.map((line) => ({ productId: line.product.id, quantity: String(line.quantity), unitPrice: '', isFree: line.isFree })), [cart]);
  const request = useMemo(() => suggestionRequest(drafts), [drafts]);
  const { active: pricingOn, suggestions } = useSuggestedPrices({ customerId: customerId === 'walk-in' ? undefined : customerId, shopId: user?.shopId ?? undefined }, request);
  const priceOf = (line: CartLine, index: number) => (line.isFree ? 0 : (suggestions.get(String(index))?.rate ?? line.product.sellingPrice));
  const offers = pricingOn ? freeOffers(drafts, suggestions) : [];
  // GST on top of the price, worked out as the server does (pos.service): the product's effective rate (its HSN
  // code's, else its own) and cess. CGST + SGST or IGST come to the same total, so the counter split is used.
  const lineTax = cart.map((line, index) => {
    const gst = productGstRateToLinePercents(Number(line.product.effectiveGstRate ?? line.product.gstRate ?? 0), 'INTRA_STATE');
    return computeSalesLineGst({
      quantity: line.quantity,
      unitPrice: priceOf(line, index),
      discountAmount: line.discountAmount,
      cgstPercent: gst.cgstPercent,
      sgstPercent: gst.sgstPercent,
      igstPercent: 0,
      cessRate: Number(line.product.effectiveCessRate ?? 0),
      cessPerUnit: Number(line.product.effectiveCessPerUnit ?? 0),
      supplyType: 'INTRA_STATE',
    });
  });
  const totals = computeOrderGstTotals(lineTax);
  const total = totals.grandTotal;

  function add(product: Product) {
    setCart((items) => {
      const current = items.find((item) => item.product.id === product.id && !item.isFree);
      if (current) return items.map((item) => item === current ? { ...item, quantity: item.quantity + 1 } : item);
      return [...items, { product, quantity: 1, discountAmount: 0 }];
    });
  }

  function update(target: CartLine, quantity: number) {
    if (quantity <= 0) setCart((items) => items.filter((item) => item !== target));
    else setCart((items) => items.map((item) => item === target ? { ...item, quantity } : item));
  }

  function addFree(productId: string, quantity: number) {
    const product = cart.find((line) => line.product.id === productId)?.product;
    if (!product) return;
    setCart((items) => {
      const current = items.find((item) => item.product.id === productId && item.isFree);
      if (current) return items.map((item) => item === current ? { ...item, quantity: item.quantity + quantity } : item);
      return [...items, { product, quantity, discountAmount: 0, isFree: true }];
    });
  }

  async function complete() {
    if (!cart.length) return toast.error('Add at least one product');
    const paid = Number(tendered || total);
    if (!Number.isFinite(paid) || Math.abs(paid - total) > 0.01) return toast.error(`Enter exactly ${money(total)}`);
    setBusy(true);
    try {
      const res = await api.post('/pos/sales', {
        shopId: user?.shopId ?? undefined,
        customerId: customerId === 'walk-in' ? undefined : customerId,
        lines: cart.map((line) => ({ productId: line.product.id, quantity: line.quantity, ...(line.isFree ? { isFree: true } : { discountAmount: line.discountAmount }) })),
        payments: [{ method: paymentMethod, amount: total }],
        idempotencyKey: crypto.randomUUID(),
      });
      const invoice = res.data?.data?.invoice ?? res.data?.invoice;
      // Apps plan S14: the toast opens the invoice the sale issued.
      toast.success(`Sale completed${invoice?.invoiceNumber ? ` · ${invoice.invoiceNumber}` : ''}`, invoice?.id ? { action: { label: 'View invoice', onClick: () => navigate(`/invoices/${invoice.id}`) } } : undefined);
      setCart([]); setTendered('');
    } catch (error: any) {
      toast.error(error?.response?.data?.message ?? 'Could not complete the sale');
    } finally { setBusy(false); }
  }

  return <AppLayout active="Point of sale"><div className="space-y-6">
    <PageHeader title="Point of sale" description="Scan or search products, take payment, and issue a GST invoice."><Button variant="outline" onClick={() => navigate('/invoices')}>View invoices</Button></PageHeader>
    <div className="grid gap-6 lg:grid-cols-[1fr_420px]">
      <Card><CardHeader><CardTitle>Products</CardTitle><Input aria-label="Search by product or barcode" placeholder="Search by product or barcode" value={search} onChange={(event) => setSearch(event.target.value)} autoFocus /></CardHeader><CardContent><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{products.data?.items?.map((product) => <button key={product.id} type="button" className="rounded-lg border p-3 text-left transition hover:border-primary hover:bg-accent" onClick={() => add(product)}><p className="font-medium">{product.description}</p><p className="text-xs text-muted-foreground"><span className="whitespace-nowrap">{product.productCode}</span> · GST {product.gstRate ?? 0}%</p><p className="mt-2 font-semibold tabular-nums">{money(product.sellingPrice)}</p></button>)}</div>{products.isLoading && <p className="py-8 text-center text-sm text-muted-foreground">Loading products…</p>}{!products.isLoading && !products.data?.items?.length && <p className="py-8 text-center text-sm text-muted-foreground">No products found.</p>}</CardContent></Card>
      <Card><CardHeader><CardTitle>Cart</CardTitle></CardHeader><CardContent className="space-y-4">{cart.length === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">Your cart is empty.</p> : <div className="space-y-3">{cart.map((line, index) => <div key={`${line.product.id}${line.isFree ? ':free' : ''}`} className="flex items-center justify-between gap-3 border-b pb-3"><div className="min-w-0 flex-1"><p className="truncate font-medium">{line.product.description}</p><p className="text-xs text-muted-foreground">{line.isFree ? <span className="font-medium text-emerald-700 dark:text-emerald-400">Free</span> : <>{money(priceOf(line, index))} ×{suggestions.get(String(index))?.appliedRuleIds.length ? <span className="ml-1 text-emerald-700 dark:text-emerald-400">offer</span> : null}</>}</p></div><Input aria-label={`Quantity for ${line.product.description}${line.isFree ? ' (free)' : ''}`} className="w-20 shrink-0 text-right tabular-nums" type="number" min="1" inputMode="numeric" value={line.quantity} onChange={(event) => update(line, Number(event.target.value))} /><p className="w-24 shrink-0 whitespace-nowrap text-right font-medium tabular-nums">{money(lineTax[index].taxable)}</p></div>)}</div>}
        <FreeOffers offers={offers} products={cart.map((line) => line.product)} onAdd={(offer) => addFree(offer.productId, offer.quantity)} />
        <div className="space-y-1 border-t pt-4" data-testid="pos-totals"><div className="flex justify-between text-sm text-muted-foreground"><span>Before tax</span><span className="tabular-nums">{money(totals.subtotalBeforeTax)}</span></div><div className="flex justify-between text-sm text-muted-foreground"><span>GST{totals.totalCess ? ' and cess' : ''}</span><span className="tabular-nums">{money(totals.totalTax)}</span></div><div className="flex justify-between text-lg font-semibold"><span>Total</span><span className="tabular-nums">{money(total)}</span></div></div>
        <div className="space-y-2"><Label htmlFor="pos-customer">Customer</Label><Select value={customerId} onValueChange={setCustomerId}><SelectTrigger id="pos-customer"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="walk-in">Walk-in customer</SelectItem>{customers.data.map((customer) => <SelectItem key={customer.id} value={customer.id}>{customer.customerName}</SelectItem>)}</SelectContent></Select></div>
        <div className="space-y-2"><Label htmlFor="pos-payment-method">Payment method</Label><Select value={paymentMethod} onValueChange={setPaymentMethod}><SelectTrigger id="pos-payment-method"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="CASH">Cash</SelectItem><SelectItem value="UPI">UPI</SelectItem><SelectItem value="CARD">Card</SelectItem><SelectItem value="BANK_TRANSFER">Bank transfer</SelectItem><SelectItem value="OTHER">Other</SelectItem></SelectContent></Select></div>
        <div className="space-y-2"><Label htmlFor="pos-tendered">Amount received</Label><Input id="pos-tendered" type="number" inputMode="decimal" min="0" step="0.01" value={tendered} placeholder={total.toFixed(2)} onChange={(event) => setTendered(event.target.value)} /></div>
        <Button className="w-full" disabled={busy || !cart.length} onClick={() => void complete()}>{busy ? 'Completing sale…' : 'Complete sale'}</Button>
      </CardContent></Card>
    </div>
  </div></AppLayout>;
}
