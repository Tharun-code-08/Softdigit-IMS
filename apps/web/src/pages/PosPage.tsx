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

type CartLine = { product: Product; quantity: number; discountAmount: number };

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

  const total = useMemo(() => cart.reduce((sum, line) => sum + line.product.sellingPrice * line.quantity - line.discountAmount, 0), [cart]);

  function add(product: Product) {
    setCart((items) => {
      const current = items.find((item) => item.product.id === product.id);
      if (current) return items.map((item) => item.product.id === product.id ? { ...item, quantity: item.quantity + 1 } : item);
      return [...items, { product, quantity: 1, discountAmount: 0 }];
    });
  }

  function update(productId: string, quantity: number) {
    if (quantity <= 0) setCart((items) => items.filter((item) => item.product.id !== productId));
    else setCart((items) => items.map((item) => item.product.id === productId ? { ...item, quantity } : item));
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
        lines: cart.map((line) => ({ productId: line.product.id, quantity: line.quantity, discountAmount: line.discountAmount })),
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
      <Card><CardHeader><CardTitle>Cart</CardTitle></CardHeader><CardContent className="space-y-4">{cart.length === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">Your cart is empty.</p> : <div className="space-y-3">{cart.map((line) => <div key={line.product.id} className="flex items-center justify-between gap-3 border-b pb-3"><div className="min-w-0 flex-1"><p className="truncate font-medium">{line.product.description}</p><p className="text-xs text-muted-foreground">{money(line.product.sellingPrice)} ×</p></div><Input aria-label={`Quantity for ${line.product.description}`} className="w-20 shrink-0 text-right tabular-nums" type="number" min="1" inputMode="numeric" value={line.quantity} onChange={(event) => update(line.product.id, Number(event.target.value))} /><p className="w-24 shrink-0 whitespace-nowrap text-right font-medium tabular-nums">{money(line.product.sellingPrice * line.quantity - line.discountAmount)}</p></div>)}</div>}
        <div className="border-t pt-4"><div className="flex justify-between text-lg font-semibold"><span>Total</span><span className="tabular-nums">{money(total)}</span></div></div>
        <div className="space-y-2"><Label htmlFor="pos-customer">Customer</Label><Select value={customerId} onValueChange={setCustomerId}><SelectTrigger id="pos-customer"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="walk-in">Walk-in customer</SelectItem>{customers.data.map((customer) => <SelectItem key={customer.id} value={customer.id}>{customer.customerName}</SelectItem>)}</SelectContent></Select></div>
        <div className="space-y-2"><Label htmlFor="pos-payment-method">Payment method</Label><Select value={paymentMethod} onValueChange={setPaymentMethod}><SelectTrigger id="pos-payment-method"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="CASH">Cash</SelectItem><SelectItem value="UPI">UPI</SelectItem><SelectItem value="CARD">Card</SelectItem><SelectItem value="BANK_TRANSFER">Bank transfer</SelectItem><SelectItem value="OTHER">Other</SelectItem></SelectContent></Select></div>
        <div className="space-y-2"><Label htmlFor="pos-tendered">Amount received</Label><Input id="pos-tendered" type="number" inputMode="decimal" min="0" step="0.01" value={tendered} placeholder={total.toFixed(2)} onChange={(event) => setTendered(event.target.value)} /></div>
        <Button className="w-full" disabled={busy || !cart.length} onClick={() => void complete()}>{busy ? 'Completing sale…' : 'Complete sale'}</Button>
      </CardContent></Card>
    </div>
  </div></AppLayout>;
}
