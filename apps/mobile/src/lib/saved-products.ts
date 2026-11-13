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

export function savedProducts(client: QueryClient): Product[] {
  const byId = new Map<string, Product>();
  const lists = client.getQueriesData<ProductListResult | InfiniteData<ProductListResult>>({
    queryKey: ['products', 'list'],
  });
  for (const [, data] of lists) {
    if (!data) continue;
    const pages = 'pages' in data ? data.pages : [data];
    for (const page of pages) {
      for (const product of page?.items ?? []) {
        if (product?.id && !byId.has(product.id)) byId.set(product.id, product);
      }
    }
  }
  return [...byId.values()];
}

/** Saved products whose code or description contains `term`. */
export function searchSavedProducts(
  client: QueryClient,
  term: string,
  { activeOnly = false, limit = 30 }: { activeOnly?: boolean; limit?: number } = {},
): Product[] {
  const needle = term.trim().toLowerCase();
  return savedProducts(client)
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
  options: { activeOnly?: boolean; limit?: number } = {},
): ProductListResult {
  const items = searchSavedProducts(client, term, options);
  return {
    items,
    meta: { total: items.length, page: 1, limit: Math.max(1, options.limit ?? 30), totalPages: 1 },
    fromSaved: true,
  };
}
