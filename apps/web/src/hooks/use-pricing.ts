import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useAuthStore } from '@/store/authStore';
import { addIn, draftRow, patchIn, removeIn, useOptimisticMutation, type OptimisticPatch } from '@/lib/optimistic';

/** B2.1 pricing: price lists, item prices, pricing rules and the resolver (`/pricing`). */

export type PriceListKind = 'SELLING' | 'BUYING';
export type PricingRuleScope = 'ALL' | 'PRODUCT' | 'CATEGORY' | 'BRAND';

export type PriceList = {
  id: string;
  name: string;
  kind: PriceListKind;
  currency: string | null;
  isDefault: boolean;
  shopId: string | null;
  customerId: string | null;
  /** B2.2: a customer group's list (it and the groups inside it). */
  customerGroupId?: string | null;
  isActive: boolean;
  shop?: { id: string; shopName: string } | null;
  customer?: { id: string; customerName: string } | null;
  customerGroup?: { id: string; name: string } | null;
  _count?: { items: number };
};
export type PriceListInput = {
  name: string;
  kind?: PriceListKind;
  currency?: string | null;
  isDefault?: boolean;
  shopId?: string | null;
  customerId?: string | null;
  customerGroupId?: string | null;
  isActive?: boolean;
};

/** Decimals arrive as strings; the screens read them through `Number`. */
type Dec = number | string;

export type ItemPrice = {
  id: string;
  priceListId: string;
  productId: string;
  uom: string | null;
  rate: Dec;
  validFrom: string | null;
  validUpto: string | null;
  product?: { id: string; productCode: string; description: string; uom: string; sellingPrice: Dec };
};
export type ItemPriceInput = { productId: string; uom?: string | null; rate: number; validFrom?: string | null; validUpto?: string | null };

export type PricingRule = {
  id: string;
  name: string;
  kind: PriceListKind;
  isActive: boolean;
  priority: number;
  stackable: boolean;
  stopFurther: boolean;
  scope: PricingRuleScope;
  productId: string | null;
  category: string | null;
  brand: string | null;
  customerId: string | null;
  customerGroupId?: string | null;
  shopId: string | null;
  minQty: Dec | null;
  maxQty: Dec | null;
  minAmount: Dec | null;
  maxAmount: Dec | null;
  discountPercent: Dec | null;
  rate: Dec | null;
  freeQty: Dec | null;
  validFrom: string | null;
  validUpto: string | null;
  product?: { id: string; productCode: string; description: string } | null;
  customer?: { id: string; customerName: string } | null;
  customerGroup?: { id: string; name: string } | null;
  shop?: { id: string; shopName: string } | null;
};
export type PricingRuleInput = {
  name: string;
  kind?: PriceListKind;
  isActive?: boolean;
  priority?: number;
  stackable?: boolean;
  stopFurther?: boolean;
  scope?: PricingRuleScope;
  productId?: string | null;
  category?: string | null;
  brand?: string | null;
  customerId?: string | null;
  customerGroupId?: string | null;
  shopId?: string | null;
  minQty?: number | null;
  maxQty?: number | null;
  minAmount?: number | null;
  maxAmount?: number | null;
  discountPercent?: number | null;
  rate?: number | null;
  freeQty?: number | null;
  validFrom?: string | null;
  validUpto?: string | null;
};

export type ResolveInput = {
  kind?: PriceListKind;
  customerId?: string;
  shopId?: string;
  date?: string;
  lines: { key?: string; productId: string; quantity: number; uom?: string }[];
};
export type PricedLine = {
  key: string;
  productId: string;
  quantity: number;
  baseRate: number;
  baseSource: { type: 'PRICE_LIST'; priceListId: string } | { type: 'PRODUCT' };
  rate: number;
  /** B3.1c-3: for a line asked about in another unit, the rate for one of that unit, rounded once. */
  entryRate?: number;
  appliedRuleIds: string[];
  freeQty: number;
};

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);

function useTenant() {
  return useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
}
export const pricingKeys = {
  all: ['pricing'] as const,
  lists: (tenant: string) => ['pricing', tenant, 'price-lists'] as const,
  items: (tenant: string, listId: string) => ['pricing', tenant, 'price-lists', listId, 'items'] as const,
  rules: (tenant: string) => ['pricing', tenant, 'rules'] as const,
};

function usePricingMutation<I, O = unknown>(fn: (input: I) => Promise<O>, optimistic?: (input: I) => OptimisticPatch[]) {
  const qc = useQueryClient();
  return useOptimisticMutation({ mutationFn: fn, optimistic, onSuccess: () => qc.invalidateQueries({ queryKey: pricingKeys.all }) });
}

export function usePriceLists() {
  const tenant = useTenant();
  return useQuery({ queryKey: pricingKeys.lists(tenant), queryFn: async () => unwrap<PriceList[]>(await api.get('/pricing/price-lists')) });
}
export const useCreatePriceList = () => usePricingMutation(async (input: PriceListInput) => unwrap<PriceList>(await api.post('/pricing/price-lists', input)), (input) => addIn(pricingKeys.lists(useAuthStore.getState().user?.companyId ?? useAuthStore.getState().user?.id ?? 'anon'), draftRow({ currency: null, shopId: null, customerId: null, isActive: true, ...input, isDefault: false }), 'end', true));
export const useUpdatePriceList = () =>
  usePricingMutation(async ({ id, ...input }: { id: string } & Partial<PriceListInput>) => unwrap<PriceList>(await api.patch(`/pricing/price-lists/${id}`, input)), ({ id, ...input }) => patchIn(pricingKeys.all, id, { ...input, isDefault: undefined }));
export const useDeletePriceList = () => usePricingMutation(async ({ id }: { id: string }) => unwrap<{ deleted: boolean }>(await api.delete(`/pricing/price-lists/${id}`)), ({ id }) => removeIn(pricingKeys.all, id));

export function useItemPrices(listId: string | null) {
  const tenant = useTenant();
  return useQuery({
    queryKey: pricingKeys.items(tenant, listId ?? ''),
    queryFn: async () => unwrap<ItemPrice[]>(await api.get(`/pricing/price-lists/${listId}/items`)),
    enabled: Boolean(listId),
  });
}
export const useCreateItemPrice = () =>
  usePricingMutation(async ({ listId, ...input }: { listId: string } & ItemPriceInput) => unwrap<ItemPrice>(await api.post(`/pricing/price-lists/${listId}/items`, input)));
export const useUpdateItemPrice = () =>
  usePricingMutation(async ({ id, ...input }: { id: string } & Partial<ItemPriceInput>) => unwrap<ItemPrice>(await api.patch(`/pricing/items/${id}`, input)), ({ id, ...input }) => patchIn(pricingKeys.all, id, input));
export const useDeleteItemPrice = () => usePricingMutation(async ({ id }: { id: string }) => unwrap<{ deleted: boolean }>(await api.delete(`/pricing/items/${id}`)), ({ id }) => removeIn(pricingKeys.all, id));
/** Replaces every item price of a list (an import). */
export const useReplaceItemPrices = () =>
  usePricingMutation(async ({ listId, items }: { listId: string; items: ItemPriceInput[] }) => unwrap<{ items: number }>(await api.put(`/pricing/price-lists/${listId}/items`, { items })));

export function usePricingRules() {
  const tenant = useTenant();
  return useQuery({ queryKey: pricingKeys.rules(tenant), queryFn: async () => unwrap<PricingRule[]>(await api.get('/pricing/rules')) });
}
export const useCreatePricingRule = () => usePricingMutation(async (input: PricingRuleInput) => unwrap<PricingRule>(await api.post('/pricing/rules', input)));
export const useUpdatePricingRule = () =>
  usePricingMutation(async ({ id, ...input }: { id: string } & Partial<PricingRuleInput>) => unwrap<PricingRule>(await api.patch(`/pricing/rules/${id}`, input)), ({ id, ...input }) => patchIn(pricingKeys.all, id, input));
export const useDeletePricingRule = () => usePricingMutation(async ({ id }: { id: string }) => unwrap<{ deleted: boolean }>(await api.delete(`/pricing/rules/${id}`)), ({ id }) => removeIn(pricingKeys.all, id));

/** Suggested rates for lines: price lists, then pricing rules. */
export function useResolvePrices() {
  return useMutation({ mutationFn: async (input: ResolveInput) => unwrap<{ date: string; lines: PricedLine[] }>(await api.post('/pricing/resolve', input)) });
}
