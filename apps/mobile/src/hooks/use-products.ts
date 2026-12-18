import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { queryClient } from '@/lib/query-client';
import { dashboardKeys } from '@/lib/query-keys';
import { isNetworkError, savedProductList } from '@/lib/saved-products';

export type Product = {
  id: string;
  productCode: string;
  description: string;
  uom: string;
  category: string;
  purchasePrice: number;
  sellingPrice: number;
  imageUrl?: string | null;
  thumbnailUrl?: string | null;
  /** Mobile 3.4: stock moves one serial number per unit (with the serials module on). */
  isSerialised?: boolean;
  isActive: boolean;
  stockByShop?: Record<string, number>;
  totalStock?: number;
  currentStock?: number;
  plants?: Array<{ shopId: string; minStockLevel: number }>;
  /** GST: the product's own rate, and the effective one (its HSN code's rate first). */
  gstRate?: number;
  effectiveGstRate?: number;
  /** NON_TAXABLE products charge no GST. */
  taxPreference?: string | null;
};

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

export const productKeys = {
  all: ['products'] as const,
  lists: () => [...productKeys.all, 'list'] as const,
  list: (filters: ProductFilters) => [...productKeys.lists(), filters] as const,
  details: () => [...productKeys.all, 'detail'] as const,
  detail: (id: string) => [...productKeys.details(), id] as const,
};

function normalizeNumber(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function normalizeProduct(raw: unknown): Product {
  const p = raw as Record<string, unknown>;
  return {
    id: String(p.id ?? ''),
    productCode: String(p.productCode ?? ''),
    description: String(p.description ?? ''),
    uom: String(p.uom ?? ''),
    category: String(p.category ?? ''),
    purchasePrice: normalizeNumber(p.purchasePrice),
    sellingPrice: normalizeNumber(p.sellingPrice),
    imageUrl: (p.imageUrl as string) ?? null,
    thumbnailUrl: (p.thumbnailUrl as string) ?? null,
    isActive: Boolean(p.isActive ?? true),
    isSerialised: Boolean(p.isSerialised),
    stockByShop: p.stockByShop as Record<string, number> | undefined,
    totalStock: p.totalStock != null ? normalizeNumber(p.totalStock) :
        p.availableQty != null ? normalizeNumber(p.availableQty) :
        p.availableQuantity != null ? normalizeNumber(p.availableQuantity) : undefined,
    currentStock: p.currentStock != null ? normalizeNumber(p.currentStock) : undefined,
    plants: Array.isArray(p.plants) ? (p.plants as Product['plants']) : [],
    gstRate: p.gstRate != null ? normalizeNumber(p.gstRate) : undefined,
    effectiveGstRate: p.effectiveGstRate != null ? normalizeNumber(p.effectiveGstRate) : undefined,
    taxPreference: (p.taxPreference as string) ?? null,
  };
}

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
        return normalizeProductList(res.data, filters);
      } catch (err) {
        // Offline: search the products already on the device instead.
        if (filters.search && isNetworkError(err)) {
          return savedProductList(queryClient, filters.search, { activeOnly: filters.isActive, limit: filters.limit });
        }
        throw err;
      }
    },
    staleTime: productListStaleTime,
  });
}

/** Paged product list: each page asks for the next page number until the last one. */
export function useProductsInfinite(filters: Omit<ProductFilters, 'page'> = {}) {
  return useInfiniteQuery({
    queryKey: [...productKeys.list(filters), 'infinite'],
    initialPageParam: 1,
    queryFn: async ({ pageParam }) => {
      const params: Record<string, string | number | boolean> = { page: pageParam, limit: filters.limit ?? 30 };
      if (filters.search) params.search = filters.search;
      if (filters.shopId) params.shop_id = filters.shopId;
      if (filters.isActive !== undefined) params.is_active = filters.isActive;
      if (filters.category) params.category = filters.category;
      if (filters.stockStatus) params.stock_status = filters.stockStatus;
      try {
        const res = await api.get('/products', { params });
        return normalizeProductList(res.data, { ...filters, page: pageParam });
      } catch (err) {
        if (filters.search && pageParam === 1 && isNetworkError(err)) {
          return savedProductList(queryClient, filters.search, { activeOnly: filters.isActive, limit: 100 });
        }
        throw err;
      }
    },
    getNextPageParam: (last) => (last.meta.page < last.meta.totalPages ? last.meta.page + 1 : undefined),
    staleTime: productListStaleTime,
  });
}

export function useProduct(id: string) {
  return useQuery({
    queryKey: productKeys.detail(id),
    queryFn: async () => {
      const res = await api.get(`/products/${id}`);
      return normalizeProduct(unwrapData(res.data));
    },
    enabled: !!id,
  });
}

/** Stock status against the minimum level (the shop's, or all shops' together). */
export function stockStatus(product: Product, shopId?: string): 'in' | 'low' | 'out' {
  const stock = resolveProductStock(product, shopId);
  if (stock <= 0) return 'out';
  const plants = product.plants ?? [];
  const min = shopId
    ? (plants.find((p) => p.shopId === shopId)?.minStockLevel ?? 0)
    : plants.reduce((sum, p) => sum + (Number(p.minStockLevel) || 0), 0);
  return min > 0 && stock <= min ? 'low' : 'in';
}

export function resolveProductStock(product: Product, shopId?: string): number {
  if (shopId && product.stockByShop) return product.stockByShop[shopId] ?? 0;
  return product.totalStock ?? product.currentStock ?? 0;
}

/**
 * Adds a product (mobile audit: products could only be added on the website). The product code is unique in
 * the company, so a retry after a lost answer is refused as a duplicate code; the screen then opens the product
 * that the first try made (`findByCode`).
 */
export function useCreateProduct() {
  return useMutation({
    mutationFn: async (body: import('@/lib/product-form').ProductBody) => unwrapData<{ id: string; productCode: string }>((await api.post('/products', body)).data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: productKeys.all });
      void queryClient.invalidateQueries({ queryKey: dashboardKeys.all });
    },
  });
}

/** The product with exactly this code, if any. */
export async function findByCode(code: string): Promise<{ id: string } | null> {
  const res = await api.get('/products', { params: { search: code, limit: 10 } });
  const payload = unwrapData<{ data?: { id: string; productCode: string }[] } | { id: string; productCode: string }[]>(res.data);
  const rows = Array.isArray(payload) ? payload : (payload.data ?? []);
  return rows.find((p) => p.productCode.toUpperCase() === code.toUpperCase()) ?? null;
}
