import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import type { Product, ProductListResult } from '@/hooks/use-products';
import type { FoundProduct } from '@/lib/persisted-keys';

/**
 * Products already on the device, for searching and scanning while offline.
 *
 * Every product list the app has loaded (and the ones restored from the saved
 * cache at start-up) is kept under ['products', 'list', ...], and the products of the
 * work copy among them (lib/query-client), once `workCopy.open()` has answered. These
 * helpers read those lists instead of asking the server.
 */

/** True when a request failed without any response: offline, DNS, timeout. */
export function isNetworkError(err: unknown): boolean {
  const e = err as { isAxiosError?: boolean; response?: unknown } | null;
  return !!e && e.isAxiosError === true && !e.response;
}

/** True when the server has answered, and its answer will be the same the next time: a refusal, and no fault or wait. */
export function isClearNo(err: unknown): boolean {
  const status = (err as { response?: { status?: number } } | null)?.response?.status;
  return status !== undefined && status < 500 && status !== 408 && status !== 429;
}

/** A list of one shop says nothing about what there is in another one, or in all of them. */
export const withoutStock = ({ stockByShop: _byShop, totalStock: _total, currentStock: _current, ...product }: Product): Product => product;

/** A shop that does not keep the product is not offered it, as by the server. Where nobody has said which shops do, it is. */
const isKeptIn = ({ plants }: Product, shopId: string): boolean => !shopId || !plants?.length || plants.some((plant) => plant.shopId === shopId);

/**
 * `shopId`: whose stock will be shown, '' for that of all shops. A product that is only known from the list of another shop comes without a figure. Of several
 * answers that know the stock the latest counts.
 */
export function savedProducts(client: QueryClient, shopId = ''): Product[] {
  const byId = new Map<string, { product: Product; knowsStock: boolean; at: number }>();
  for (const { queryKey, state } of client.getQueryCache().findAll({ queryKey: ['products', 'list'] })) {
    const data = state.data as ProductListResult | InfiniteData<ProductListResult> | undefined;
    if (!data) continue;
    const { shopId: of = '' } = (queryKey[2] ?? {}) as { shopId?: string };
    // One that was put together here, without an answer, has its figures from the others.
    const isFromServer = !('fromSaved' in data && data.fromSaved);
    const knowsStock = isFromServer && (of === '' || of === shopId);
    const pages = 'pages' in data ? data.pages : [data];
    for (const row of pages.flatMap((page): FoundProduct[] => page?.items ?? [])) {
      if (!row?.id) continue;
      const { readAt, ...product } = row;
      const at = readAt ?? state.dataUpdatedAt;
      const before = byId.get(row.id);
      if (before && (before.knowsStock === knowsStock ? before.at >= at : before.knowsStock)) continue;
      byId.set(row.id, { product, knowsStock, at });
    }
  }
  return [...byId.values()].filter(({ product }) => isKeptIn(product, shopId)).map(({ product, knowsStock }) => (knowsStock ? product : withoutStock(product)));
}

/** Saved products whose code or description contains `term`. */
export function searchSavedProducts(
  client: QueryClient,
  term: string,
  { activeOnly = false, limit = 30, shopId, category }: SavedListOptions = {},
): Product[] {
  const needle = term.trim().toLowerCase();
  return savedProducts(client, shopId)
    .filter((p) => (!activeOnly || p.isActive) && (!category || p.category === category))
    .filter((p) => !needle || p.productCode.toLowerCase().includes(needle) || p.description.toLowerCase().includes(needle))
    .sort((a, b) => a.productCode.localeCompare(b.productCode))
    .slice(0, limit);
}

/** A saved product whose code is exactly `code` (case-insensitive), as the API's lookup falls back to. */
export function findSavedProductByCode(client: QueryClient, code: string): Product | undefined {
  const needle = code.trim().toLowerCase();
  if (!needle) return undefined;
  return savedProducts(client).find((p) => p.productCode.toLowerCase() === needle);
}

/** What a page shows when the server has not answered. */
export type SavedListOptions = { activeOnly?: boolean; limit?: number; shopId?: string; category?: string };

/** A product list built from saved products, flagged so screens can say so. */
export function savedProductList(
  client: QueryClient,
  term: string,
  options: SavedListOptions = {},
): ProductListResult {
  const items = searchSavedProducts(client, term, options);
  return {
    items,
    meta: { total: items.length, page: 1, limit: Math.max(1, options.limit ?? 30), totalPages: 1 },
    fromSaved: true,
  };
}
