import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';

export type PriceUpdate = {
  id: string;
  changedOn: string;
  oldPrice: number;
  newPrice: number;
  /** Ordered at the new price, in the product's stock unit; null (with the values) when the order no longer has that line. */
  quantity: number | null;
  oldValue: number | null;
  newValue: number | null;
  valueChange: number | null;
  product: { id: string; productCode: string; description: string; uom: string };
  shop: { id: string; shopName: string };
  purchaseOrder: { id: string; poNumber: string; supplier: string; status: string };
};

export type PriceUpdateFilters = { from: string; to: string; direction: '' | 'up' | 'down'; sort: 'newest' | 'change'; search: string; page: number; limit: number };

export type PriceUpdateList = { data: PriceUpdate[]; meta: { page: number; limit: number; total: number; totalPages: number; increased: number; decreased: number } };

export function usePriceUpdates(filters: PriceUpdateFilters, enabled = true) {
  const tenant = useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
  return useQuery({
    queryKey: ['price-updates', tenant, filters],
    queryFn: async () => {
      const { data } = await api.get<PriceUpdateList>('/price-updates', {
        params: {
          from: filters.from || undefined,
          to: filters.to || undefined,
          direction: filters.direction || undefined,
          sort: filters.sort,
          search: filters.search.trim() || undefined,
          page: filters.page,
          limit: filters.limit,
        },
      });
      return { data: data.data, meta: data.meta };
    },
    placeholderData: keepPreviousData,
    // Orders confirmed elsewhere add rows, so opening the page always asks again.
    refetchOnMount: 'always',
    enabled,
  });
}
