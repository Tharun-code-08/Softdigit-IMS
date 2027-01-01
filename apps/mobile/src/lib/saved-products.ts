import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import type { Product, ProductListResult } from '@/hooks/use-products';

/**
 * Products already on the device, for searching and scanning while offline.
 *
 * Every product list the app has loaded (and the ones restored from the saved
 * cache at start-up) is kept under ['products', 'list', ...]. These helpers read
 * those lists instead of asking the server.
 */

/** True when a request failed without any response: offline, DNS, timeout. */
export function isNetworkError(err: unknown): boolean {
  const e = err as { isAxiosError?: boolean; response?: unknown } | null;
  return !!e && e.isAxiosError === true && !e.response;
}

/** A list of one shop says nothing about what there is in another one, or in all of them. */
const withoutStock = ({ stockByShop: _byShop, totalStock: _total, currentStock: _current, ...product }: Product): Product => product;

/** `shopId`: whose stock will be shown, '' for that of all shops. A product that is only known from the list of another shop comes without a figure. */
export function savedProducts(client: QueryClient, shopId = ''): Product[] {
  const byId = new Map<string, Product>();
  const lists = client
    .getQueriesData<ProductListResult | InfiniteData<ProductListResult>>({ queryKey: ['products', 'list'] })
    .map(([key, data]) => {
      const { shopId: of = '' } = (key[2] ?? {}) as { shopId?: string };
      // One that was put together here, without an answer, has its figures from the others.
      const isFromServer = !(data && 'fromSaved' in data && data.fromSaved);
      return { data, knowsStock: isFromServer && (of === '' || of === shopId) };
    });
  for (const { data, knowsStock } of [...lists.filter((list) => list.knowsStock), ...lists.filter((list) => !list.knowsStock)]) {
    if (!data) continue;
    const pages = 'pages' in data ? data.pages : [data];
    for (const page of pages) {
      for (const product of page?.items ?? []) {
        if (product?.id && !byId.has(product.id)) byId.set(product.id, knowsStock ? product : withoutStock(product));
      }
    }
  }
  return [...byId.values()];
}

/** Saved products whose code or description contains `term`. */
export function searchSavedProducts(
  client: QueryClient,
  term: string,
  { activeOnly = false, limit = 30, shopId }: { activeOnly?: boolean; limit?: number; shopId?: string } = {},
): Product[] {
  const needle = term.trim().toLowerCase();
  return savedProducts(client, shopId)
    .filter((p) => !activeOnly || p.isActive)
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

/** A product list built from saved products, flagged so screens can say so. */
export function savedProductList(
  client: QueryClient,
  term: string,
  options: { activeOnly?: boolean; limit?: number; shopId?: string } = {},
): ProductListResult {
  const items = searchSavedProducts(client, term, options);
  return {
    items,
    meta: { total: items.length, page: 1, limit: Math.max(1, options.limit ?? 30), totalPages: 1 },
    fromSaved: true,
  };
}
