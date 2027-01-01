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
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { withFieldsOf } from '../components/MoreFields';
import { OwnFields, answersFrom, typedFrom } from '../components/OwnFields';
import { useDealPrices, useSellableProducts } from '../hooks';
import type { DealInput, DealItem, SetupDocument } from '../types';
import { money } from './DealList';

export type DealValues = { title: string; expectedOn: string; value: string; items: Pick<DealItem, 'productId' | 'quantity' | 'price'>[]; answers?: Record<string, unknown> };
export const NO_DEAL: DealValues = { title: '', expectedOn: '', value: '', items: [] };

/** `auto`: the price is the price list's until somebody types one. `discount`: as typed, or none and it follows the price. */
type Line = { id: number; productId: string; quantity: string; price: string; auto?: boolean; discount?: string };
const asked = (one: { productId: string; quantity: number }) => `${one.productId} ${one.quantity}`;
const round = (amount: number) => Math.round(amount * 100) / 100;

const sent = (lines: Line[]) => lines.filter((one) => one.productId).map((one) => ({ productId: one.productId, quantity: Number(one.quantity), price: one.price.trim() === '' ? null : Number(one.price) }));
const linesOf = (items: DealValues['items']): Line[] => items.flatMap((one, id) => (one.productId ? [{ id, productId: one.productId, quantity: String(Number(one.quantity)), price: one.price === null ? '' : String(Number(one.price)) }] : []));

/** What the lines come to, when every one has a price. */
const sumOf = (items: ReturnType<typeof sent>) => (items.length === 0 || items.some((one) => one.price === null) ? null : Math.round(items.reduce((sum, one) => sum + one.price! * one.quantity, 0) * 100) / 100);

type Props = {
  shopId: string;
  /** The person it is for: their customer may have a price list. */
  contactId: string;
  setup: SetupDocument | undefined;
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
export function DealForm({ shopId, contactId, setup, pipelines = [], was, start, saving, onSave, onCancel }: Props) {
  const id = useId();
  const products = useSellableProducts(shopId, true);
  const [title, setTitle] = useState(start.title);
  const [expectedOn, setExpectedOn] = useState(start.expectedOn);
  const [typed, setTyped] = useState<string | null>(null);
  const [pipelineKey, setPipelineKey] = useState(pipelines[0]?.key ?? '');
  const [typedLines, setLines] = useState<Line[]>(() => linesOf(start.items));
  const own = withFieldsOf(setup, 'deal');
  const [before] = useState(() => typedFrom(own, start.answers ?? {}));
  const [answers, setAnswers] = useState(before);
  const chosen = useDebouncedValue(JSON.stringify(typedLines.filter((one) => one.productId && Number(one.quantity) > 0).map((one) => ({ productId: one.productId, quantity: Number(one.quantity) }))), 400);
  const prices = useDealPrices({ shopId, contactId, items: JSON.parse(chosen) as { productId: string; quantity: number }[] });
  const listed = new Map((Array.isArray(prices.data) ? prices.data : []).map((one) => [asked(one), one.listPrice]));
  const listPriceOf = (line: Line) => listed.get(asked({ productId: line.productId, quantity: Number(line.quantity) })) ?? null;
  const lines = typedLines.map((line) => { const list = line.auto ? listPriceOf(line) : null; return list === null ? line : { ...line, price: String(list) }; });
  // The worth follows the products while it was their sum; a figure somebody agreed or typed stays.
  const follows = start.value === '' || Number(start.value) === sumOf(sent(linesOf(start.items)));
  const sum = sumOf(sent(lines));
  const value = typed ?? (follows && sum !== null && JSON.stringify(sent(lines)) !== JSON.stringify(sent(linesOf(was.items))) ? String(sum) : start.value);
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
    const said = answersFrom(own, answers, before);
    if (Object.keys(said).length > 0) changes.answers = said;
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
                placeholder={products.isLoading ? 'Loading products…' : undefined} onSelect={(product) => set(line.id, { productId: product.id, price: String(product.sellingPrice), auto: true, discount: undefined })} />
            </div>
            <div className="space-y-1.5"><Label htmlFor={`${id}-quantity-${line.id}`}>Quantity</Label><Input id={`${id}-quantity-${line.id}`} type="number" min="0" step="any" inputMode="decimal" value={line.quantity} onChange={(e) => set(line.id, { quantity: e.target.value })} /></div>
            <div className="space-y-1.5"><Label htmlFor={`${id}-price-${line.id}`}>Price each (₹)</Label><Input id={`${id}-price-${line.id}`} type="number" min="0" step="any" inputMode="decimal" value={line.price} onChange={(e) => set(line.id, { price: e.target.value, auto: false, discount: undefined })} /></div>
            <Button type="button" variant="ghost" size="icon" className="h-10" aria-label={`Remove line ${i + 1}`} onClick={() => setLines((now) => now.filter((one) => one.id !== line.id))}><X aria-hidden="true" /></Button>
            <ListPrice line={line} at={i} list={listPriceOf(line)} onDiscount={(discount, price) => set(line.id, { discount, auto: false, price })} />
          </li>
        ))}
      </ul>
      <Button type="button" variant="outline" size="sm" onClick={() => setLines((now) => [...now, { id: Math.max(0, ...now.map((one) => one.id)) + 1, productId: '', quantity: '1', price: '' }])}><Plus aria-hidden="true" /> Add a product</Button>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5"><Label htmlFor={`${id}-value`}>Worth (₹)</Label><Input id={`${id}-value`} type="number" min="0" step="any" inputMode="decimal" value={value} placeholder="From the products" onChange={(e) => setTyped(e.target.value)} /></div>
        <div className="space-y-1.5"><Label htmlFor={`${id}-expected`}>Expected by</Label><Input id={`${id}-expected`} type="date" value={expectedOn} onChange={(e) => setExpectedOn(e.target.value)} /></div>
      </div>
      <OwnFields document={own} value={answers} onChange={setAnswers} shopId={shopId} />
      <FormErrorBanner message={problem} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
        <Button type="submit" loading={saving}>Save</Button>
      </DialogFooter>
    </form>
  );
}

/** What the price list asks for a line, and how far below it the price is. Typing the discount sets the price. */
function ListPrice({ line, at, list, onDiscount }: { line: Line; at: number; list: number | null; onDiscount: (discount: string, price: string) => void }) {
  if (!list) return null;
  const off = line.price.trim() === '' ? 0 : Math.max(0, round((1 - Number(line.price) / list) * 100));
  return (
    <div className="col-span-3 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
      <span>Price list: {money(String(list))}</span>
      <span>Discount</span>
      <Input aria-label={`Discount in percent, line ${at + 1}`} type="number" min="0" max="100" step="any" inputMode="decimal" className="w-24" value={line.discount ?? (off ? String(off) : '')}
        onChange={(e) => { const percent = Number(e.target.value); if (percent >= 0 && percent <= 100) onDiscount(e.target.value, String(round(list * (1 - percent / 100)))); }} />
      <span>%</span>
    </div>
  );
}
