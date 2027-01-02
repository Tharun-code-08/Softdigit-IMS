import { hashKey, type InfiniteData } from '@tanstack/react-query';
import type { PersistedClient } from '@tanstack/react-query-persist-client';
import type { Product, ProductListResult } from '@/hooks/use-products';
import { productKeys } from '@/lib/query-keys';

/**
 * The answers that are also written to the phone, to be there without a signal. mobile-config is among them so that
 * module access is known when the app starts offline; storage locations, because a goods receipt made offline needs one
 * on every line. The lists of products stand here only until the work copy has them (`worthKeeping`, lib/kept-copy). Nothing about HR is ever written to the phone. A list of products that somebody has searched for is not written as it is (`joinSearches`).
 */
export const KEPT_ON_PHONE = ['dashboard', 'products', 'alerts', 'shops', 'storage-locations', 'mobile-config'] as const;

const KEPT: ReadonlySet<unknown> = new Set(KEPT_ON_PHONE);

export const isKeptOnPhone = (queryKey: readonly unknown[]): boolean => KEPT.has(queryKey[0]);

/** So many products that were found by a search stay on the phone. More would make the copy too large to be read back, and then all of it is lost. */
const MOST_FOUND = 500;

/** A product in the list of `joinSearches`, with the time of the answer that it is from: one list holds older and newer ones. */
export type FoundProduct = Product & { readAt?: number };

type Written = PersistedClient['clientState']['queries'][number];
/** `found`: the list that `joinSearches` has made before, as it came back from the phone. */
type Filters = { search?: string; shopId?: string; found?: boolean };
const filtersOf = ({ queryKey: [kind, part, filters] }: Written): Filters => (kind === 'products' && part === 'list' ? ((filters ?? {}) as Filters) : {});
function isSearch(query: Written): boolean {
  const { search, found } = filtersOf(query);
  return Boolean(search) || found === true;
}

function productsOf(query: Written): FoundProduct[] {
  const data = query.state.data as Partial<ProductListResult & InfiniteData<Pick<ProductListResult, 'items'> | undefined>> | undefined;
  // One that was put together on the phone has nothing that the others have not.
  if (!data || data.fromSaved) return [];
  const rows: FoundProduct[] = data.pages ? data.pages.flatMap((page) => page?.items ?? []) : (data.items ?? []);
  return rows.filter((row) => Boolean(row?.id));
}

/**
 * The copy as it is written. Each search is an answer of its own, so with them it would grow with every word that is typed. In their place stands one list for each
 * shop that was asked about, with the products that they have found, each once and the latest first: so without a signal they are found again (lib/saved-products).
 */
export function joinSearches(copy: PersistedClient): PersistedClient {
  const { queries } = copy.clientState;
  const answers = queries.filter(isSearch)
    .flatMap((search) => productsOf(search).map((product) => ({ search, product, readAt: product.readAt ?? search.state.dataUpdatedAt })))
    .sort((one, other) => other.readAt - one.readAt);
  const lists = new Map<string, { latest: Written; products: Map<string, FoundProduct> }>();
  let many = 0;
  for (const { search, product, readAt } of answers) {
    if (many >= MOST_FOUND) break;
    const shopId = filtersOf(search).shopId ?? '';
    const list = lists.get(shopId) ?? { latest: search, products: new Map<string, FoundProduct>() };
    if (list.products.has(product.id)) continue;
    list.products.set(product.id, { ...product, readAt });
    lists.set(shopId, list);
    many += 1;
  }
  const found = [...lists].map(([shopId, { latest, products }]): Written => {
    const items = [...products.values()];
    const data: ProductListResult = { items, meta: { total: items.length, page: 1, limit: items.length, totalPages: 1 } };
    const queryKey = productKeys.list({ found: true, ...(shopId ? { shopId } : {}) });
    return { queryKey, queryHash: hashKey(queryKey), dehydratedAt: latest.dehydratedAt, state: { ...latest.state, data, status: 'success', error: null } };
  });
  return { ...copy, clientState: { ...copy.clientState, queries: [...queries.filter((query) => !isSearch(query)), ...found] } };
}
