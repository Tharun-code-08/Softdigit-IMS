import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { Customer } from '@/hooks/use-customers';
import {
  type ItemPrice,
  type PriceList,
  type PriceListKind,
  useCreateItemPrice,
  useCreatePriceList,
  useDeleteItemPrice,
  useDeletePriceList,
  useItemPrices,
  useUpdateItemPrice,
  useUpdatePriceList,
} from '@/hooks/use-pricing';
import type { Product } from '@/hooks/use-products';
import type { Shop } from '@/hooks/use-shops';
import { cn } from '@/lib/cn';
import { listScope, price, validity } from '@/lib/pricing-format';
import { caption, fail, section, selectClass, td, th } from './pricing-ui';

type Scope = 'DEFAULT' | 'SHOP' | 'CUSTOMER' | 'GROUP' | 'NONE';
type ListDraft = { name: string; kind: PriceListKind; scope: Scope; shopId: string; customerId: string; customerGroupId: string; isActive: boolean };
const emptyList = (): ListDraft => ({ name: '', kind: 'SELLING', scope: 'DEFAULT', shopId: '', customerId: '', customerGroupId: '', isActive: true });
/** B2.2: customer groups a list or rule can be for (folders included: they reach the groups inside). */
export type GroupOption = { id: string; name: string };
const listDraftFrom = (l: PriceList): ListDraft => ({
  name: l.name,
  kind: l.kind,
  scope: l.isDefault ? 'DEFAULT' : l.customerId ? 'CUSTOMER' : l.customerGroupId ? 'GROUP' : l.shopId ? 'SHOP' : 'NONE',
  shopId: l.shopId ?? '',
  customerId: l.customerId ?? '',
  customerGroupId: l.customerGroupId ?? '',
  isActive: l.isActive,
});

/**
 * Price lists (B2.1): a document takes its base rate from the customer's list, then the shop's,
 * then the company default, and falls back to the product's own price.
 */
export function PriceListsSection({
  lists,
  canEdit,
  shops,
  customers,
  products,
  groups = [],
}: {
  lists: PriceList[];
  canEdit: boolean;
  shops: Shop[];
  customers: Customer[];
  products: Product[];
  groups?: GroupOption[];
}) {
  const [editing, setEditing] = useState<PriceList | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const remove = useDeletePriceList();
  const update = useUpdatePriceList();
  const open = lists.find((l) => l.id === openId) ?? null;
  const onRemove = (l: PriceList) => {
    if (!window.confirm(`Delete the price list “${l.name}” and its ${l._count?.items ?? 0} item prices? Documents already made keep their prices.`)) return;
    remove.mutate(
      { id: l.id },
      {
        onSuccess: () => {
          toast.success('Price list deleted');
          if (openId === l.id) setOpenId(null);
        },
        onError: fail('Could not delete the price list'),
      },
    );
  };
  return (
    <div className="space-y-6">
      <section className={section} aria-labelledby="price-lists-heading">
        <h2 id="price-lists-heading" className="font-semibold">
          Price lists
        </h2>
        <p className="text-sm text-muted-foreground">
          A sale takes its price from the customer’s own list, then their customer group’s, then the shop’s list, then the company default. A product with no price in any of them sells at its own
          selling price.
        </p>
        {lists.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[44rem] text-sm" data-testid="price-lists">
              <thead className="border-b border-border text-left text-xs text-muted-foreground">
                <tr>
                  <th className={th}>List</th>
                  <th className={th}>Used for</th>
                  <th className={th}>Kind</th>
                  <th className={cn(th, 'text-right')}>Item prices</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {lists.map((l) => (
                  <tr key={l.id} className={cn('border-b border-border/60 last:border-0', !l.isActive && 'text-muted-foreground')} data-testid={`price-list-${l.id}`}>
                    <td className={cn(td, 'font-medium')}>
                      {l.name}
                      {!l.isActive ? <span className="ml-2 text-xs font-normal">(off)</span> : null}
                    </td>
                    <td className={td}>{listScope(l)}</td>
                    <td className={td}>{l.kind === 'BUYING' ? 'Buying' : 'Selling'}</td>
                    <td className={cn(td, 'text-right tabular-nums')}>{l._count?.items ?? 0}</td>
                    <td className="py-1.5 text-right align-top whitespace-nowrap">
                      <Button size="sm" variant={openId === l.id ? 'secondary' : 'ghost'} onClick={() => setOpenId(openId === l.id ? null : l.id)}>
                        {openId === l.id ? 'Hide prices' : 'Prices'}
                      </Button>
                      {canEdit ? (
                        <>
                          <Button size="sm" variant="ghost" onClick={() => setEditing(l)}>
                            Edit
                          </Button>
                          <Button size="sm" variant="ghost" disabled={remove.isPending || update.isPending} onClick={() => onRemove(l)}>
                            Delete
                          </Button>
                        </>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No price lists yet. Every product sells at its own selling price.</p>
        )}
      </section>
      {open ? <ItemPricesSection key={open.id} list={open} canEdit={canEdit} products={products} /> : null}
      {canEdit ? <PriceListForm key={editing?.id ?? 'new'} list={editing} shops={shops} customers={customers} groups={groups} onDone={() => setEditing(null)} /> : null}
    </div>
  );
}

function PriceListForm({ list, shops, customers, groups, onDone }: { list: PriceList | null; shops: Shop[]; customers: Customer[]; groups: GroupOption[]; onDone: () => void }) {
  const create = useCreatePriceList();
  const update = useUpdatePriceList();
  const [draft, setDraft] = useState<ListDraft>(() => (list ? listDraftFrom(list) : emptyList()));
  const set = <K extends keyof ListDraft>(key: K, value: ListDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const problem = !draft.name.trim()
    ? 'Name the list.'
    : draft.scope === 'SHOP' && !draft.shopId
      ? 'Choose the shop.'
      : draft.scope === 'CUSTOMER' && !draft.customerId
        ? 'Choose the customer.'
        : draft.scope === 'GROUP' && !draft.customerGroupId
          ? 'Choose the customer group.'
          : null;
  const onSave = () => {
    const input = {
      name: draft.name.trim(),
      kind: draft.kind,
      isDefault: draft.scope === 'DEFAULT',
      shopId: draft.scope === 'SHOP' ? draft.shopId : null,
      customerId: draft.scope === 'CUSTOMER' ? draft.customerId : null,
      customerGroupId: draft.scope === 'GROUP' ? draft.customerGroupId : null,
      isActive: draft.isActive,
    };
    const done = {
      onSuccess: () => {
        toast.success(list ? 'Price list saved' : 'Price list added');
        setDraft(emptyList());
        onDone();
      },
      onError: fail('Could not save the price list'),
    };
    if (list) update.mutate({ id: list.id, ...input }, done);
    else create.mutate(input, done);
  };
  return (
    <section className={section} aria-labelledby="price-list-form-heading" data-testid="price-list-form">
      <h2 id="price-list-form-heading" className="font-semibold">
        {list ? `Edit “${list.name}”` : 'Add a price list'}
      </h2>
      <div className="grid gap-3 md:grid-cols-3">
        <label className="space-y-1 text-sm">
          <span className={caption}>Name</span>
          <Input aria-label="Price list name" maxLength={120} value={draft.name} onChange={(e) => set('name', e.target.value)} placeholder="Wholesale" />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Used for</span>
          <select aria-label="Price list used for" className={selectClass} value={draft.scope} onChange={(e) => set('scope', e.target.value as Scope)}>
            <option value="DEFAULT">The company default</option>
            <option value="SHOP">One shop</option>
            <option value="CUSTOMER">One customer</option>
            {groups.length || draft.scope === 'GROUP' ? <option value="GROUP">One customer group</option> : null}
            <option value="NONE">Not used yet</option>
          </select>
        </label>
        {draft.scope === 'SHOP' ? (
          <label className="space-y-1 text-sm">
            <span className={caption}>Shop</span>
            <select aria-label="Price list shop" className={selectClass} value={draft.shopId} onChange={(e) => set('shopId', e.target.value)}>
              <option value="">Choose a shop…</option>
              {shops.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.shopName}
                </option>
              ))}
            </select>
          </label>
        ) : draft.scope === 'GROUP' ? (
          <label className="space-y-1 text-sm">
            <span className={caption}>Customer group (and the groups inside it)</span>
            <select aria-label="Price list customer group" className={selectClass} value={draft.customerGroupId} onChange={(e) => set('customerGroupId', e.target.value)}>
              <option value="">Choose a group…</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </label>
        ) : draft.scope === 'CUSTOMER' ? (
          <label className="space-y-1 text-sm">
            <span className={caption}>Customer</span>
            <select aria-label="Price list customer" className={selectClass} value={draft.customerId} onChange={(e) => set('customerId', e.target.value)}>
              <option value="">Choose a customer…</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.customerName}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <label className="space-y-1 text-sm">
            <span className={caption}>Kind</span>
            <select aria-label="Price list kind" className={selectClass} value={draft.kind} onChange={(e) => set('kind', e.target.value as PriceListKind)}>
              <option value="SELLING">Selling</option>
              <option value="BUYING">Buying</option>
            </select>
          </label>
        )}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-primary" checked={draft.isActive} onChange={(e) => set('isActive', e.target.checked)} />
          In use
        </label>
      </div>
      {draft.scope === 'DEFAULT' ? <p className="text-xs text-muted-foreground">Saving this as the default takes over from the current default list of its kind.</p> : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={onSave} disabled={problem !== null || create.isPending || update.isPending}>
          {list ? 'Save list' : 'Add list'}
        </Button>
        {list ? (
          <Button variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        ) : null}
        {problem && draft.name ? <span className="text-sm text-muted-foreground">{problem}</span> : null}
      </div>
    </section>
  );
}

type ItemDraft = { productId: string; uom: string; rate: string; validFrom: string; validUpto: string };
const emptyItem = (): ItemDraft => ({ productId: '', uom: '', rate: '', validFrom: '', validUpto: '' });

function ItemPricesSection({ list, canEdit, products }: { list: PriceList; canEdit: boolean; products: Product[] }) {
  const { data: items = [], isLoading } = useItemPrices(list.id);
  const create = useCreateItemPrice();
  const update = useUpdateItemPrice();
  const remove = useDeleteItemPrice();
  const [filter, setFilter] = useState('');
  const [editing, setEditing] = useState<ItemPrice | null>(null);
  const [draft, setDraft] = useState<ItemDraft>(emptyItem);
  const set = <K extends keyof ItemDraft>(key: K, value: ItemDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? items.filter((i) => `${i.product?.productCode ?? ''} ${i.product?.description ?? ''}`.toLowerCase().includes(q)) : items;
  }, [items, filter]);
  const product = products.find((p) => p.id === draft.productId);
  const rate = draft.rate.trim() === '' ? NaN : Number(draft.rate);
  const problem = !draft.productId
    ? 'Choose the product.'
    : !Number.isFinite(rate) || rate < 0
      ? 'Give a rate of 0 or more.'
      : draft.validFrom && draft.validUpto && draft.validFrom > draft.validUpto
        ? 'Valid from is after valid until.'
        : null;
  const startEdit = (i: ItemPrice) => {
    setEditing(i);
    setDraft({ productId: i.productId, uom: i.uom ?? '', rate: String(Number(i.rate)), validFrom: i.validFrom?.slice(0, 10) ?? '', validUpto: i.validUpto?.slice(0, 10) ?? '' });
  };
  const reset = () => {
    setEditing(null);
    setDraft(emptyItem());
  };
  const onSave = () => {
    const input = { productId: draft.productId, uom: draft.uom.trim() || null, rate, validFrom: draft.validFrom || null, validUpto: draft.validUpto || null };
    const done = {
      onSuccess: () => {
        toast.success(editing ? 'Price saved' : 'Price added');
        reset();
      },
      onError: fail('Could not save the price'),
    };
    if (editing) update.mutate({ id: editing.id, ...input }, done);
    else create.mutate({ listId: list.id, ...input }, done);
  };
  return (
    <section className={section} aria-labelledby="item-prices-heading" data-testid="item-prices">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="item-prices-heading" className="font-semibold">
          Prices in “{list.name}”
        </h2>
        <Input aria-label="Find a product in this list" className="max-w-xs" placeholder="Find a product…" value={filter} onChange={(e) => setFilter(e.target.value)} />
      </div>
      <p className="text-sm text-muted-foreground">
        A price for the line’s unit wins over one without a unit. Of several dated prices, the latest one starting on or before the document date applies.
      </p>
      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : shown.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[44rem] text-sm">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className={th}>Product</th>
                <th className={th}>Unit</th>
                <th className={cn(th, 'text-right')}>Rate</th>
                <th className={cn(th, 'text-right')}>Own price</th>
                <th className={th}>Valid</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {shown.map((i) => (
                <tr key={i.id} className="border-b border-border/60 last:border-0" data-testid={`item-price-${i.id}`}>
                  <td className={td}>
                    <span className="font-mono text-xs">{i.product?.productCode}</span> {i.product?.description}
                  </td>
                  <td className={td}>{i.uom ?? 'Any'}</td>
                  <td className={cn(td, 'text-right tabular-nums font-medium')}>{price(i.rate)}</td>
                  <td className={cn(td, 'text-right tabular-nums text-muted-foreground')}>{i.product ? price(i.product.sellingPrice) : '—'}</td>
                  <td className={td}>{validity(i.validFrom, i.validUpto)}</td>
                  <td className="py-1.5 text-right align-top whitespace-nowrap">
                    {canEdit ? (
                      <>
                        <Button size="sm" variant="ghost" onClick={() => startEdit(i)}>
                          Edit
                        </Button>
                        <Button size="sm" variant="ghost" disabled={remove.isPending} onClick={() => remove.mutate({ id: i.id }, { onSuccess: () => toast.success('Price removed'), onError: fail('Could not remove the price') })}>
                          Remove
                        </Button>
                      </>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{items.length ? 'No product matches.' : 'No prices in this list yet.'}</p>
      )}
      {canEdit ? (
        <div className="space-y-2 border-t border-border pt-3" data-testid="item-price-form">
          <h3 className="text-sm font-semibold">{editing ? `Edit the price of ${editing.product?.productCode ?? 'this product'}` : 'Add a price'}</h3>
          <div className="grid gap-3 md:grid-cols-5">
            <label className="space-y-1 text-sm md:col-span-2">
              <span className={caption}>Product</span>
              <select aria-label="Item price product" className={selectClass} value={draft.productId} onChange={(e) => set('productId', e.target.value)}>
                <option value="">Choose a product…</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.productCode} {p.description}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-sm">
              <span className={caption}>Unit (optional)</span>
              <Input aria-label="Item price unit" maxLength={40} value={draft.uom} onChange={(e) => set('uom', e.target.value)} placeholder={product?.uom ?? 'Any unit'} />
            </label>
            <label className="space-y-1 text-sm">
              <span className={caption}>Rate</span>
              <Input aria-label="Item price rate" type="number" min={0} step="0.01" value={draft.rate} onChange={(e) => set('rate', e.target.value)} placeholder={product ? String(product.sellingPrice) : ''} />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1 text-sm">
                <span className={caption}>From</span>
                <Input aria-label="Item price valid from" type="date" value={draft.validFrom} onChange={(e) => set('validFrom', e.target.value)} />
              </label>
              <label className="space-y-1 text-sm">
                <span className={caption}>Until</span>
                <Input aria-label="Item price valid until" type="date" value={draft.validUpto} onChange={(e) => set('validUpto', e.target.value)} />
              </label>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" onClick={onSave} disabled={problem !== null || create.isPending || update.isPending}>
              {editing ? 'Save price' : 'Add price'}
            </Button>
            {editing ? (
              <Button size="sm" variant="ghost" onClick={reset}>
                Cancel
              </Button>
            ) : null}
            {problem && (draft.productId || draft.rate) ? <span className="text-sm text-muted-foreground">{problem}</span> : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}
