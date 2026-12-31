import { useId, useState, type FormEvent } from 'react';
import { ProductPicker } from '@/components/products/ProductPicker';
import { FormErrorBanner } from '@/components/shared';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { Plus, X } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { getApiErrorMessage } from '@/lib/api-error';
import { useSellableProducts } from '../hooks';
import type { DealInput, DealItem } from '../types';

export type DealValues = { title: string; expectedOn: string; value: string; items: Pick<DealItem, 'productId' | 'quantity' | 'price'>[] };
export const NO_DEAL: DealValues = { title: '', expectedOn: '', value: '', items: [] };

type Line = { id: number; productId: string; quantity: string; price: string };

const sent = (lines: Line[]) => lines.filter((one) => one.productId).map((one) => ({ productId: one.productId, quantity: Number(one.quantity), price: one.price.trim() === '' ? null : Number(one.price) }));
const linesOf = (items: DealValues['items']): Line[] => items.flatMap((one, id) => (one.productId ? [{ id, productId: one.productId, quantity: String(Number(one.quantity)), price: one.price === null ? '' : String(Number(one.price)) }] : []));

/** What the lines come to, when every one has a price. */
const sumOf = (items: ReturnType<typeof sent>) => (items.length === 0 || items.some((one) => one.price === null) ? null : Math.round(items.reduce((sum, one) => sum + one.price! * one.quantity, 0) * 100) / 100);

type Props = {
  shopId: string;
  /** The ways of selling to choose from, for a new deal. A deal stays in the one it was made in. */
  pipelines?: { key: string; name: string }[];
  /** What the deal has now; only what differs from it is sent. */
  was: DealValues;
  start: DealValues;
  saving: boolean;
  onSave: (changes: DealInput, failed: (message: string) => void) => void;
  onCancel: () => void;
};

/** A new deal and a change of one. The worth follows the products until somebody types it. */
export function DealForm({ shopId, pipelines = [], was, start, saving, onSave, onCancel }: Props) {
  const id = useId();
  const products = useSellableProducts(shopId, true);
  const [title, setTitle] = useState(start.title);
  const [expectedOn, setExpectedOn] = useState(start.expectedOn);
  const [typed, setTyped] = useState<string | null>(null);
  const [pipelineKey, setPipelineKey] = useState(pipelines[0]?.key ?? '');
  const [lines, setLines] = useState<Line[]>(() => linesOf(start.items));
  // The worth follows the products while it was their sum; a figure somebody agreed or typed stays.
  const follows = start.value === '' || Number(start.value) === sumOf(sent(linesOf(start.items)));
  const sum = sumOf(sent(lines));
  const value = typed ?? (follows && sum !== null && JSON.stringify(sent(lines)) !== JSON.stringify(sent(linesOf(start.items))) ? String(sum) : start.value);
  const [problem, setProblem] = useState('');
  const set = (lineId: number, change: Partial<Line>) => setLines((now) => now.map((one) => (one.id === lineId ? { ...one, ...change } : one)));

  const save = (event: FormEvent) => {
    event.preventDefault();
    const items = sent(lines);
    const wrong = !title.trim() ? 'Give the deal a name' : items.some((one) => !(one.quantity > 0)) ? 'Type a quantity for every product' : '';
    setProblem(wrong);
    if (wrong) return;
    const changes: DealInput = {};
    if (pipelines.length > 1) changes.pipelineKey = pipelineKey;
    if (title.trim() !== was.title) changes.title = title.trim();
    if (expectedOn !== was.expectedOn) changes.expectedOn = expectedOn || null;
    // A worth the products decide is left to the server.
    if (typed !== null && typed.trim() !== was.value) changes.value = typed.trim() === '' ? null : Number(typed);
    if (JSON.stringify(items) !== JSON.stringify(sent(linesOf(was.items)))) changes.items = items;
    onSave(changes, setProblem);
  };

  return (
    <form onSubmit={save} className="space-y-4" noValidate>
      <div className="space-y-1.5"><Label htmlFor={`${id}-title`}>Name of the deal</Label><Input id={`${id}-title`} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></div>
      {pipelines.length > 1 ? <ChoiceSelect aria-label="Pipeline" value={pipelineKey} onValueChange={setPipelineKey} options={pipelines.map((one) => ({ value: one.key, label: one.name }))} /> : null}
      {products.isError ? <FormErrorBanner message={getApiErrorMessage(products.error, 'Could not load the products.')} onRetry={() => void products.refetch()} /> : null}
      <ul className="space-y-3">
        {lines.map((line, i) => (
          <li key={line.id} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2 sm:grid-cols-[minmax(0,1fr)_6rem_8rem_auto]">
            <div className="col-span-3 space-y-1.5 sm:col-span-1">
              <Label htmlFor={`${id}-product-${line.id}`}>Product</Label>
              <ProductPicker id={`${id}-product-${line.id}`} ariaLabel={`Product, line ${i + 1}`} products={products.data ?? []} value={line.productId || undefined} price="selling" disabled={products.isLoading}
                placeholder={products.isLoading ? 'Loading products…' : undefined} onSelect={(product) => set(line.id, { productId: product.id, price: String(product.sellingPrice) })} />
            </div>
            <div className="space-y-1.5"><Label htmlFor={`${id}-quantity-${line.id}`}>Quantity</Label><Input id={`${id}-quantity-${line.id}`} type="number" min="0" step="any" inputMode="decimal" value={line.quantity} onChange={(e) => set(line.id, { quantity: e.target.value })} /></div>
            <div className="space-y-1.5"><Label htmlFor={`${id}-price-${line.id}`}>Price each (₹)</Label><Input id={`${id}-price-${line.id}`} type="number" min="0" step="any" inputMode="decimal" value={line.price} onChange={(e) => set(line.id, { price: e.target.value })} /></div>
            <Button type="button" variant="ghost" size="icon" className="h-10" aria-label={`Remove line ${i + 1}`} onClick={() => setLines((now) => now.filter((one) => one.id !== line.id))}><X aria-hidden="true" /></Button>
          </li>
        ))}
      </ul>
      <Button type="button" variant="outline" size="sm" onClick={() => setLines((now) => [...now, { id: Math.max(0, ...now.map((one) => one.id)) + 1, productId: '', quantity: '1', price: '' }])}><Plus aria-hidden="true" /> Add a product</Button>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5"><Label htmlFor={`${id}-value`}>Worth (₹)</Label><Input id={`${id}-value`} type="number" min="0" step="any" inputMode="decimal" value={value} placeholder="From the products" onChange={(e) => setTyped(e.target.value)} /></div>
        <div className="space-y-1.5"><Label htmlFor={`${id}-expected`}>Expected by</Label><Input id={`${id}-expected`} type="date" value={expectedOn} onChange={(e) => setExpectedOn(e.target.value)} /></div>
      </div>
      <FormErrorBanner message={problem} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
        <Button type="submit" loading={saving}>Save</Button>
      </DialogFooter>
    </form>
  );
}
