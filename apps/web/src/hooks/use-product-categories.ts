import { useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useAuthStore } from '@/store/authStore';
import { addIn, draftRow, editIn, removeIn, useOptimisticMutation } from '@/lib/optimistic';

export type ProductCategoryConfig = {
  /** Set once the category is saved on the server. */
  id?: string;
  name: string;
  code: string;
  skuPrefix: string;
  description?: string;
  /** Default HSN for products in this category (4, 6, or 8 digits). */
  defaultHsnCode?: string;
  /** The chart account the category's stock posts to (accounting); unset: Stock In Hand takes it. */
  stockAccountId?: string | null;
};

export type NewProductCategory = Omit<ProductCategoryConfig, 'id'>;

export type StockAccountChoice = { id: string; code: string; name: string };

/** Where categories lived before they moved to the server: one list per browser. */
const STORAGE_KEY_PREFIX = 'ims.productCategories';

export function legacyStorageKey(userId: string | null | undefined, companyId: string | null | undefined) {
  return `${STORAGE_KEY_PREFIX}.${companyId ?? userId ?? 'anonymous'}`;
}

export const productCategoryKeys = {
  list: (companyId: string | null | undefined) => ['product-categories', companyId ?? 'none'] as const,
  stockAccounts: ['accounting', 'stock-accounts'] as const,
};

function slugCategoryCode(name: string): string {
  const cleaned = name.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  return (cleaned.slice(0, 4) || 'CAT').padEnd(4, 'X');
}

function uniqueSkuPrefix(name: string, existing: ProductCategoryConfig[]): string {
  const letters = name.trim().toUpperCase().replace(/[^A-Z]/g, '');
  const base = (letters.slice(0, 3) || 'PRD').padEnd(3, 'X');
  const taken = new Set(existing.map((c) => c.skuPrefix.toUpperCase()));
  if (!taken.has(base)) return base;
  for (let i = 2; i <= 99; i += 1) {
    const candidate = `${base.slice(0, 2)}${i}`.slice(0, 3);
    if (!taken.has(candidate)) return candidate;
  }
  return `C${Date.now().toString().slice(-2)}`;
}

export function buildProductCategoryEntry(
  name: string,
  existing: ProductCategoryConfig[],
  description?: string,
  defaultHsnCode?: string,
): NewProductCategory {
  const trimmed = name.trim();
  const hsn = defaultHsnCode?.trim();
  return {
    name: trimmed,
    code: slugCategoryCode(trimmed),
    skuPrefix: uniqueSkuPrefix(trimmed, existing),
    description: description?.trim() || undefined,
    defaultHsnCode: hsn && /^\d{4}(\d{2}){0,2}$/.test(hsn) ? hsn : undefined,
  };
}

/** The list this browser kept before categories moved to the server, if it still has one. */
type LegacyEntry = Partial<NewProductCategory> & { name: string };

function readLegacyList(key: string): LegacyEntry[] | null {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((c): c is LegacyEntry => !!c && typeof c === 'object' && typeof (c as LegacyEntry).name === 'string' && (c as LegacyEntry).name.trim() !== '')
      .slice(0, 500)
      .map((c) => ({
        name: c.name.trim().slice(0, 80),
        // Anything the server would refuse is left out, so one odd entry cannot block the rest;
        // the server works out a missing code or prefix from the name.
        ...(typeof c.code === 'string' && /^[A-Za-z0-9-]{1,12}$/.test(c.code) ? { code: c.code } : {}),
        ...(typeof c.skuPrefix === 'string' && /^[A-Za-z0-9]{1,8}$/.test(c.skuPrefix) ? { skuPrefix: c.skuPrefix } : {}),
        ...(typeof c.description === 'string' && c.description.trim() ? { description: c.description.trim().slice(0, 200) } : {}),
        ...(typeof c.defaultHsnCode === 'string' && /^(\d{4}|\d{6}|\d{8})$/.test(c.defaultHsnCode) ? { defaultHsnCode: c.defaultHsnCode } : {}),
      }));
  } catch {
    return [];
  }
}

/** One import per key per page load, even when several screens mount the hook at once. */
const imports = new Map<string, Promise<void>>();

async function importLegacyList(key: string) {
  const list = readLegacyList(key);
  if (list === null) return;
  if (list.length > 0) {
    // The server skips names it already has, so a repeat after a lost reply adds nothing.
    await api.post('/product-categories/import', { categories: list });
  }
  localStorage.removeItem(key);
}

function importOnce(key: string): Promise<void> {
  let running = imports.get(key);
  if (!running) {
    running = importLegacyList(key).catch(() => {
      // Keep the browser list to try again next time; the server list still shows.
      imports.delete(key);
    });
    imports.set(key, running);
  }
  return running;
}

/** For tests: forget which browser lists were already brought over. */
export function resetCategoryImportsForTests() {
  imports.clear();
}

/**
 * The company's product categories, kept on the server so every admin and device sees one list.
 * A browser that still holds its old local list sends it over first (names the server already has
 * are skipped), then forgets it.
 */
export function useProductCategories() {
  const user = useAuthStore((s) => s.user);
  const companyId = user?.companyId ?? null;
  const queryClient = useQueryClient();
  const key = productCategoryKeys.list(companyId);

  const query = useQuery({
    queryKey: key,
    enabled: !!user,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      await importOnce(legacyStorageKey(user?.id, companyId));
      return apiData<ProductCategoryConfig[]>(await api.get('/product-categories'));
    },
  });

  const categories = useMemo(() => query.data ?? [], [query.data]);
  const categoryNames = useMemo(() => categories.map((c) => c.name), [categories]);

  const create = useOptimisticMutation({
    mutationFn: async (entry: NewProductCategory) =>
      apiData<ProductCategoryConfig>(await api.post('/product-categories', entry)),
    optimistic: (entry) => addIn(key, draftRow(entry)),
    onSuccess: (created) => {
      queryClient.setQueryData<ProductCategoryConfig[]>(key, (old) => [...(old ?? []), created]);
      void queryClient.invalidateQueries({ queryKey: key });
    },
  });

  const remove = useOptimisticMutation({
    mutationFn: async (id: string) => {
      await api.delete(`/product-categories/${id}`);
      return id;
    },
    optimistic: (id) => removeIn(key, id),
    onSuccess: (id) => {
      queryClient.setQueryData<ProductCategoryConfig[]>(key, (old) => (old ?? []).filter((c) => c.id !== id));
      void queryClient.invalidateQueries({ queryKey: key });
    },
  });

  /** The only field that changes on an existing category: which chart account its stock posts to (null clears it). */
  const updateStockAccount = useOptimisticMutation({
    mutationFn: async ({ id, stockAccountId }: { id: string; stockAccountId: string | null }) =>
      apiData<ProductCategoryConfig>(await api.patch(`/product-categories/${id}`, { stockAccountId })),
    optimistic: ({ id, stockAccountId }) =>
      editIn<ProductCategoryConfig[]>(key, (rows) => rows.map((c) => (c.id === id ? { ...c, stockAccountId } : c))),
    onSuccess: (updated) => {
      queryClient.setQueryData<ProductCategoryConfig[]>(key, (old) => (old ?? []).map((c) => (c.id === updated.id ? updated : c)));
      void queryClient.invalidateQueries({ queryKey: key });
    },
  });

  return {
    categories,
    categoryNames,
    isLoading: query.isLoading,
    isError: query.isError,
    refetch: query.refetch,
    /** Saves a new category; resolves to it as the server stored it. */
    addCategory: (entry: NewProductCategory) => create.mutateAsync(entry),
    removeCategory: (id: string) => remove.mutateAsync(id),
    /** Points a category's stock at a chart account; with null it falls back to Stock In Hand. */
    setCategoryStockAccount: ({ id, stockAccountId }: { id: string; stockAccountId: string | null }) => updateStockAccount.mutateAsync({ id, stockAccountId }),
    isSaving: create.isPending || remove.isPending || updateStockAccount.isPending,
  };
}

/**
 * The chart accounts a category's stock may post to: active, postable Stock accounts of the books
 * (Stock In Hand among them). Empty while accounting is not set up, so the picker can be shown either way.
 */
export function useStockAccounts() {
  return useQuery({
    queryKey: productCategoryKeys.stockAccounts,
    queryFn: async () => {
      try {
        const rows = apiData<(StockAccountChoice & { isGroup: boolean; isActive: boolean; isFrozen: boolean; accountType: string | null })[]>(await api.get('/accounting/accounts')) ?? [];
        return rows
          .filter((a) => a.accountType === 'STOCK' && !a.isGroup && a.isActive && !a.isFrozen)
          .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
      } catch {
        return [] as StockAccountChoice[];
      }
    },
    staleTime: 60_000,
  });
}
