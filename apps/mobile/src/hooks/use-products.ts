import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { productList, productOne } from '@/contracts/product';
import { useInFront } from '@/hooks/use-in-front';
import { usePagedList, type PagedList } from '@/hooks/use-paged-list';
import { useWorkCopy } from '@/hooks/use-work-copy';
import { answerOf, checked } from '@/lib/answer-check';
import { QUERY_STALE_TIME } from '@/lib/constants';
import { unwrapData } from '@/lib/envelope';
import { NO_SIGNAL_WORDS, NotSentError, SLOW_WORDS } from '@/lib/errors';
import { levelsRow, refusedRow, type LevelChanges, type ProductChanges } from '@/lib/product-changes';
import type { ProductBody } from '@/lib/product-form';
import { normalizeOneProduct, normalizeProduct, type Product } from '@/lib/product-record';
import { queryClient } from '@/lib/query-client';
import { dashboardKeys, productKeys, reportKeys } from '@/lib/query-keys';
import { isNetworkError, savedProductList, searchSavedProducts } from '@/lib/saved-products';
import { idempotencyHeaders } from '@/lib/save-once';
import { keptProduct, withRow } from '@/lib/work-copy';
import { workCopy } from '@/lib/work-copy-store';

export { resolveProductStock, stockStatus, type Product } from '@/lib/product-record';
export { productKeys } from '@/lib/query-keys';

export type ProductFilters = {
  page?: number;
  limit?: number;
  search?: string;
  shopId?: string;
  isActive?: boolean;
  /** Exact category name (server-side filter). */
  category?: string;
  /** Stock level against the minimum (server-side filter). */
  stockStatus?: 'in_stock' | 'low_stock' | 'out_of_stock';
};

export type ProductListResult = {
  items: Product[];
  meta: { total: number; page: number; limit: number; totalPages: number };
  /** Built from products saved on the device because the server could not be reached. */
  fromSaved?: boolean;
};

/** Saved-product results are refreshed as soon as the server is reachable again. */
const productListStaleTime = (query: { state: { data?: ProductListResult | { pages?: ProductListResult[] } } }) => {
  const data = query.state.data;
  const fromSaved = data && ('pages' in data ? data.pages?.[0]?.fromSaved : (data as ProductListResult).fromSaved);
  return fromSaved ? 0 : 60_000;
};

function extractListRows(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  const source = payload as {
    data?: unknown;
    items?: unknown[];
    success?: boolean;
  };
  if (Array.isArray(source.items)) return source.items;
  if (Array.isArray(source.data)) return source.data;
  if (source.data && typeof source.data === 'object' && !Array.isArray(source.data)) {
    const nested = source.data as { data?: unknown[]; items?: unknown[] };
    if (Array.isArray(nested.data)) return nested.data;
    if (Array.isArray(nested.items)) return nested.items;
  }
  return [];
}

function extractListMeta(payload: unknown, filters: ProductFilters, rowCount: number) {
  if (!payload || typeof payload !== 'object') {
    return {
      total: rowCount,
      page: filters.page ?? 1,
      limit: filters.limit ?? (rowCount || 1),
      totalPages: 1,
    };
  }
  const source = payload as {
    meta?: Partial<ProductListResult['meta']>;
    data?: { meta?: Partial<ProductListResult['meta']> };
  };
  const meta = source.meta ?? source.data?.meta;
  const limit = Math.max(1, meta?.limit ?? filters.limit ?? (rowCount || 1));
  const total = meta?.total ?? rowCount;
  const page = meta?.page ?? filters.page ?? 1;
  return {
    total,
    page,
    limit,
    totalPages: meta?.totalPages ?? Math.max(1, Math.ceil(total / limit)),
  };
}

function normalizeProductList(payload: unknown, filters: ProductFilters): ProductListResult {
  const rows = extractListRows(payload);
  const items = rows.map(normalizeProduct);
  const meta = extractListMeta(payload, filters, items.length);
  return { items, meta };
}

export function useProducts(filters: ProductFilters = {}) {
  return useQuery({
    queryKey: productKeys.list(filters),
    queryFn: async () => {
      const params: Record<string, string | number | boolean> = {};
      if (filters.page) params.page = filters.page;
      if (filters.limit) params.limit = filters.limit;
      if (filters.search) params.search = filters.search;
      if (filters.shopId) params.shop_id = filters.shopId;
      if (filters.isActive !== undefined) params.is_active = filters.isActive;
      if (filters.category) params.category = filters.category;
      if (filters.stockStatus) params.stock_status = filters.stockStatus;
      try {
        const res = await api.get('/products', { params });
        checked(productList, res.data);
        return normalizeProductList(res.data, filters);
      } catch (err) {
        // Offline: search the products already on the device instead.
        if (filters.search && isNetworkError(err)) {
          await workCopy.open();
          return savedProductList(queryClient, filters.search, { activeOnly: filters.isActive, limit: filters.limit, shopId: filters.shopId });
        }
        throw err;
      }
    },
    staleTime: productListStaleTime,
  });
}

/**
 * The list of products, page by page. Without an answer it is made of the products that are on the phone, and says that it is
 * not up to date.
 */
export function useProductList({ search, shopId, category, stockStatus: level, isActive = true }: Omit<ProductFilters, 'page' | 'limit'>): PagedList<Product> {
  const list = usePagedList<Product>({
    queryKey: [...productKeys.list({ search, shopId, category, level, isActive }), 'pages'],
    path: '/products',
    params: { search, shop_id: shopId, category, stock_status: level, is_active: isActive },
    map: normalizeProduct,
    contract: productList,
    rowId: (product) => product.id,
    staleTime: QUERY_STALE_TIME.products,
  });
  // How much of it there is hangs on figures that only the server has.
  const isUnanswered = list.view === 'error' && !level && (list.error === NO_SIGNAL_WORDS || list.error === SLOW_WORDS);
  const { version } = useWorkCopy();
  const saved = useMemo(() => {
    if (!isUnanswered) return [];
    return searchSavedProducts(queryClient, search ?? '', { activeOnly: isActive, limit: Infinity, shopId, category }).filter((product) => product.isActive === isActive);
    // `version`: the products of the work copy are among them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isUnanswered, search, category, isActive, shopId, version]);
  return saved.length === 0 ? list : { ...list, rows: saved, total: saved.length, view: 'rows', refreshFailed: true };
}

/** One product as it is now, with its stock in each shop. */
export async function fetchProduct(id: string): Promise<Product> {
  return normalizeOneProduct(answerOf(productOne, (await api.get(`/products/${id}`)).data));
}

export function useProduct(id: string) {
  return useQuery({
    queryKey: productKeys.detail(id),
    queryFn: () => fetchProduct(id),
    enabled: !!id,
    subscribed: useInFront(productKeys.detail(id)),
  });
}

/** Adds a product. The key makes a resend return the product the first try made. */
export async function postProduct(body: ProductBody, key: string): Promise<Product> {
  const product = normalizeOneProduct(unwrapData((await api.post('/products', body, { headers: idempotencyHeaders(key) })).data));
  // It can be scanned without a signal from now on.
  if (product.id && product.isActive) void workCopy.change('products', (rows) => withRow(rows, keptProduct(product), ({ id }) => id));
  return product;
}

/** Changes what is named and nothing else. The server asks "Confirm it’s you" before a price, and the request client sees to that. */
export async function patchProduct(id: string, changes: ProductChanges): Promise<void> {
  try {
    await api.patch(`/products/${id}`, changes);
  } finally {
    // Also after a lost answer: a scan would go on with the price of before.
    void workCopy.markOld('products');
  }
}

/** Sets the stock levels of a product in one shop. `hasRoute` false: an older server, which takes them as a row of a list. */
export async function saveLevels({ id, productCode }: Product, shop: { id: string; shopNumber: string }, changes: LevelChanges, hasRoute: boolean): Promise<void> {
  try {
    if (hasRoute) {
      await api.patch(`/products/${id}/shops/${shop.id}/levels`, changes);
      return;
    }
    const answer = await api.post('/products/bulk-inventory', { rows: [levelsRow(productCode, shop.shopNumber, changes)] });
    const problem = refusedRow(unwrapData(answer.data));
    // Nothing of it was saved, as if it had not been sent.
    if (problem) throw new NotSentError(problem);
  } finally {
    void workCopy.markOld('products');
  }
}

/** After a product was made or has changed: the lists, its page, the figures of Home and what is low. Answers once what is on the screen was read again. */
export async function refreshProducts(): Promise<void> {
  for (const queryKey of [dashboardKeys.all, reportKeys.all]) void queryClient.invalidateQueries({ queryKey });
  await queryClient.invalidateQueries({ queryKey: productKeys.all });
}
