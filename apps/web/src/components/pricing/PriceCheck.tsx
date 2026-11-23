import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { Customer } from '@/hooks/use-customers';
import { type PriceList, type PricedLine, type PricingRule, useResolvePrices } from '@/hooks/use-pricing';
import type { Product } from '@/hooks/use-products';
import type { Shop } from '@/hooks/use-shops';
import { price } from '@/lib/pricing-format';
import { caption, fail, section, selectClass } from './pricing-ui';

/** Try the lists and rules: the price a sale would suggest for one product (POST /pricing/resolve). */
export function PriceCheck({ shops, customers, products, lists, rules }: { shops: Shop[]; customers: Customer[]; products: Product[]; lists: PriceList[]; rules: PricingRule[] }) {
  const resolve = useResolvePrices();
  const [productId, setProductId] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [customerId, setCustomerId] = useState('');
  const [shopId, setShopId] = useState('');
  const [date, setDate] = useState('');
  const [result, setResult] = useState<PricedLine | null>(null);
  const qty = Number(quantity);
  const ready = Boolean(productId) && Number.isFinite(qty) && qty > 0;
  const onCheck = () =>
    resolve.mutate(
      { customerId: customerId || undefined, shopId: shopId || undefined, date: date || undefined, lines: [{ productId, quantity: qty }] },
      { onSuccess: (r) => setResult(r.lines[0] ?? null), onError: fail('Could not work out the price') },
    );
  /** Any change makes the last answer stale. */
  const change = (setter: (value: string) => void) => (e: { target: { value: string } }) => {
    setter(e.target.value);
    setResult(null);
  };
  const listName = (id: string) => lists.find((l) => l.id === id)?.name ?? 'a price list';
  const ruleName = (id: string) => rules.find((r) => r.id === id)?.name ?? 'a rule';
  return (
    <section className={section} aria-labelledby="price-check-heading" data-testid="price-check">
      <h2 id="price-check-heading" className="font-semibold">
        Check a price
      </h2>
      <p className="text-sm text-muted-foreground">See the price a sale would suggest, and which list and rules gave it.</p>
      <div className="grid gap-3 md:grid-cols-5">
        <label className="space-y-1 text-sm md:col-span-2">
          <span className={caption}>Product</span>
          <select aria-label="Check product" className={selectClass} value={productId} onChange={change(setProductId)}>
            <option value="">Choose a product…</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.productCode} {p.description}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Quantity</span>
          <Input aria-label="Check quantity" type="number" min={0} step="any" value={quantity} onChange={change(setQuantity)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Customer</span>
          <select aria-label="Check customer" className={selectClass} value={customerId} onChange={change(setCustomerId)}>
            <option value="">Walk-in</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.customerName}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Shop</span>
          <select aria-label="Check shop" className={selectClass} value={shopId} onChange={change(setShopId)}>
            <option value="">My shop</option>
            {shops.map((s) => (
              <option key={s.id} value={s.id}>
                {s.shopName}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Date</span>
          <Input aria-label="Check date" type="date" value={date} onChange={change(setDate)} />
        </label>
      </div>
      <Button onClick={onCheck} disabled={!ready || resolve.isPending}>
        Check price
      </Button>
      {result ? (
        <div className="space-y-1 rounded-lg bg-muted/50 p-3 text-sm" data-testid="price-check-result" aria-live="polite">
          <p className="text-base font-semibold">
            {price(result.rate)} each{result.freeQty > 0 ? ` + ${result.freeQty} free` : ''}
          </p>
          <p className="text-muted-foreground">
            Starts at {price(result.baseRate)} from {result.baseSource.type === 'PRICE_LIST' ? `“${listName(result.baseSource.priceListId)}”` : 'the product’s own price'}.
          </p>
          <p className="text-muted-foreground">{result.appliedRuleIds.length ? `Rules applied: ${result.appliedRuleIds.map((id) => `“${ruleName(id)}”`).join(', then ')}.` : 'No rule applies.'}</p>
        </div>
      ) : null}
    </section>
  );
}
