import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { fetchProduct, productKeys, type Product } from '@/hooks/use-products';
import { queryClient } from '@/lib/query-client';
import type { Facts } from '@/lib/queued-form';
import { findKeptProduct, productOf } from '@/lib/work-copy';
import { workCopy } from '@/lib/work-copy-store';

const AT_ONCE = 6;

/** Out of the work copy, which has every product that is in use. */
async function productHere(id: string): Promise<Product | undefined> {
  await workCopy.open();
  const kept = findKeptProduct(workCopy.get('products'), id);
  return kept && productOf(kept);
}

/**
 * The products behind a form's lines (unit, serial numbers, whether an expiry date is required), for
 * lines filled from an order or kept from before. Without an answer the copy on the phone is taken, and a
 * product that it does not have is left out: the form then asks nothing extra and the server decides.
 */
export async function fetchProductFacts(ids: readonly string[]): Promise<Map<string, Product>> {
  const facts = new Map<string, Product>();
  const waiting = [...new Set(ids)];
  const next = async (): Promise<void> => {
    const id = waiting.shift();
    if (!id) return;
    try {
      facts.set(id, await queryClient.fetchQuery({ queryKey: productKeys.detail(id), queryFn: () => fetchProduct(id), staleTime: 5 * 60_000 }));
    } catch {
      const kept = queryClient.getQueryData<Product>(productKeys.detail(id)) ?? (await productHere(id));
      if (kept) facts.set(id, kept);
    }
    return next();
  };
  await Promise.all(Array.from({ length: AT_ONCE }, next));
  return facts;
}

/**
 * Reads what a form is still without about the products of its lines, and hands it to `keep`, which adds it to what is known. Each
 * is asked for once while the form is open.
 */
export function useMissingFacts(ids: readonly string[], keep: Dispatch<SetStateAction<Facts>>): void {
  const missing = [...new Set(ids)].sort().join(',');
  useEffect(() => {
    if (!missing) return;
    let isThere = true;
    void fetchProductFacts(missing.split(',')).then((read) => {
      if (isThere && read.size > 0) keep((known) => new Map([...known, ...read]));
    });
    return () => {
      isThere = false;
    };
  }, [missing, keep]);
}

const NONE: ReadonlyMap<string, Product> = new Map();
/**
 * All that there is to know of these products, such as their stock in each shop, by their ids: for lines that were scanned, as the answer to a code says
 * nothing of the stock. Each is asked for once while the form is open, and is left out without an answer.
 */
export function useProductsOf(ids: readonly string[]): ReadonlyMap<string, Product> {
  const [known, setKnown] = useState(NONE);
  const missing = [...new Set(ids)].filter((id) => !known.has(id)).sort().join(',');
  useEffect(() => {
    if (!missing) return;
    let isThere = true;
    void fetchProductFacts(missing.split(',')).then((read) => {
      if (isThere && read.size > 0) setKnown((now) => new Map([...now, ...read]));
    });
    return () => {
      isThere = false;
    };
  }, [missing]);
  return known;
}
