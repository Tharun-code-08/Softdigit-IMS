import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { chooseAction } from '@/components/ConfirmSheet';
import { showToast } from '@/components/Toast';
import { fetchProductFacts } from '@/hooks/use-product-facts';
import type { Product } from '@/hooks/use-products';
import type { Refusal } from '@/lib/errors';
import { finishFirst, halfTypedQuestion, linesMeanwhile, notAddedText, takeSeed, withSeeded, type OrderSeed, type SeededForm, type SeedLine } from '@/lib/order-seed';

type Lines<L> = { shopId: string; lines: L[] };
/** What it needs of hooks/use-create-form. */
type Form<T> = {
  values: T;
  isReady: boolean;
  isFresh: boolean;
  locked: boolean;
  save: { unknown: unknown };
  set: (more: (now: T) => Partial<T>) => void;
  startOver: () => Promise<void>;
};

/**
 * Puts what was ticked on "Low stock" into a form for something new (lib/order-seed), once. What is half typed there is asked about first, and nothing is added
 * while the end of a save is not known. It counts as typed, so a draft of it is kept. Answers why saving has to wait, or null.
 *
 * `line`: a product as a line of the form. `begin`: what else an empty form takes from it, such as the supplier.
 */
export function useOrderSeed<L extends { productId?: string }, T extends Lines<L>>({ kind, form, what, line, begin }: {
  /** Null: this form is filled in another way. */
  kind: SeededForm | null;
  form: Form<T>;
  /** "purchase order" */
  what: string;
  line: (product: Product, seed: SeedLine, shopId: string) => L;
  begin: (seed: OrderSeed) => Partial<T>;
}): string | null {
  const [adding, setAdding] = useState(0);
  const latest = useRef({ form, line, begin });
  latest.current = { form, line, begin };
  const isThere = useRef(true);
  useEffect(() => {
    isThere.current = true;
    return () => {
      isThere.current = false;
    };
  }, []);

  const pour = useCallback(async (seed: OrderSeed) => {
    const { form: now } = latest.current;
    if (now.save.unknown || now.locked) return showToast(finishFirst(what), 'error', 5000);
    const isEmpty = now.isFresh;
    let isNew = isEmpty;
    if (!isEmpty) {
      const chosen = await chooseAction(halfTypedQuestion(what, { lines: now.values.lines.length, isSameShop: now.values.shopId === seed.shopId, many: seed.lines.length }));
      if (chosen !== 'add' && chosen !== 'new') return;
      isNew = chosen === 'new';
    }
    setAdding(seed.lines.length);
    const products = await fetchProductFacts(seed.lines.map(({ productId }) => productId));
    if (!isThere.current) return;
    const found = seed.lines.flatMap((one) => {
      const product = products.get(one.productId);
      return product && product.isActive && !product.isTemplate ? [{ one, product }] : [];
    });
    const lines = found.map(({ one, product }) => latest.current.line(product, one, seed.shopId));
    // Not before there is something to put in its place: what is half typed stays when nothing could be read.
    if (lines.length > 0 && isNew && !isEmpty) await latest.current.form.startOver();
    // At once: with its lines the form is no longer empty, and so it keeps this shop.
    if (lines.length > 0) latest.current.form.set((values) => ({ ...(isNew ? { ...latest.current.begin(seed), shopId: seed.shopId } : {}), lines: withSeeded(values.lines, lines) }) as unknown as Partial<T>);
    seed.isTaken = lines.length > 0;
    const missing = seed.lines.filter(({ productId }) => !found.some(({ one }) => one.productId === productId));
    if (missing.length > 0) showToast(notAddedText(missing.map(({ name }) => name)), 'error', 6000);
    setAdding(0);
  }, [what]);

  const { isReady } = form;
  useFocusEffect(useCallback(() => {
    const seed = isReady && kind ? takeSeed(kind) : null;
    if (seed) void pour(seed);
  }, [isReady, kind, pour]));
  return adding > 0 ? `Adding ${adding} product${adding === 1 ? '' : 's'}…` : null;
}

/**
 * Somebody else has ordered some of it since the person looked, so the server has saved nothing. Answers which lines it is about, and what is to become of them; null
 * when the person wants to look at them first.
 */
export async function askOrderedMeanwhile({ message, fields }: Refusal, doing: string): Promise<{ places: ReadonlySet<number>; choice: 'leave-out' | 'keep' } | null> {
  const lines = linesMeanwhile(fields);
  const choice = await chooseAction({
    title: 'Ordered already?',
    message: [message, lines.size === 1 ? `${[...lines.values()][0]}.` : 'What there is of each by now stands at its item.'].join(' '),
    icon: 'people-outline',
    choices: [
      { value: 'leave-out', label: lines.size === 1 ? 'Leave it out' : `Leave out these ${lines.size}` },
      { value: 'keep', label: `${doing} all the same` },
      { value: 'look', label: 'Go back' },
    ],
  });
  return choice === 'leave-out' || choice === 'keep' ? { places: new Set(lines.keys()), choice } : null;
}
