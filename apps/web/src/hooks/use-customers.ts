import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { fetchAllCursorPages } from '@/lib/fetch-cursor-pages';
import { apiData } from '@/lib/api-data';
import { addIn, draftRow, patchIn, useOptimisticMutation } from '@/lib/optimistic';

export type Customer = {
  customFields?: Record<string, unknown> | null;
  id: string;
  customerCode: string;
  customerName: string;
  email?: string | null;
  phone?: string | null;
  taxId?: string | null;
  pan?: string | null;
  street?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
  country?: string | null;
  shopId?: string;
  /** B2.2: the customer's group, territory and sales person. */
  customerGroupId?: string | null;
  territoryId?: string | null;
  salesPersonId?: string | null;
  isActive: boolean;
};

type CustomerListMeta = {
  nextCursor?: string | null;
  hasMore?: boolean;
};

const keys = {
  all: ['customers'] as const,
  list: (search?: string) => [...keys.all, 'list', search ?? ''] as const,
  detail: (id: string) => [...keys.all, 'detail', id] as const,
  search: (search?: string) => [...keys.all, 'search', search ?? ''] as const,
};

export function useCustomers(search?: string, options?: { fetchAll?: boolean; customFieldFilter?: string; enabled?: boolean }) {
  const cf = options?.customFieldFilter;
  const infinite = useInfiniteQuery({
    queryKey: [...keys.list(search), cf ?? ''],
    queryFn: async ({ pageParam }) => {
      const res = await api.get('/customers', {
        params: {
          search: search || undefined,
          take: 100,
          cursor: pageParam || undefined,
          cf,
        },
      });
      return {
        data: (res.data.data ?? []) as Customer[],
        meta: (res.data.meta ?? {}) as CustomerListMeta,
      };
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.meta?.nextCursor ?? undefined,
    enabled: options?.fetchAll !== true && options?.enabled !== false,
  });

  const allPages = useQuery({
    queryKey: [...keys.list(search), cf ?? '', 'all-pages'],
    queryFn: () =>
      fetchAllCursorPages<Customer>('/customers', {
        search: search || undefined,
        take: 100,
        cf,
      }),
    enabled: options?.fetchAll === true && options?.enabled !== false,
  });

  if (options?.fetchAll) {
    return {
      data: allPages.data ?? [],
      meta: { hasMore: false, nextCursor: null },
      isLoading: allPages.isLoading,
      isFetching: allPages.isFetching,
      fetchNextPage: async () => undefined,
      hasNextPage: false,
      isFetchingNextPage: false,
    };
  }

  const flat = infinite.data?.pages.flatMap((p) => p.data) ?? [];
  const lastMeta = infinite.data?.pages[infinite.data.pages.length - 1]?.meta;

  return {
    data: flat,
    meta: lastMeta ?? { hasMore: false, nextCursor: null },
    isLoading: infinite.isLoading,
    isFetching: infinite.isFetching,
    fetchNextPage: infinite.fetchNextPage,
    hasNextPage: infinite.hasNextPage,
    isFetchingNextPage: infinite.isFetchingNextPage,
  };
}

/** Debounced server search for comboboxes (single page, fast). */
export function useCustomerSearch(search?: string) {
  return useQuery({
    queryKey: keys.search(search),
    queryFn: async () => {
      const res = await api.get('/customers', {
        params: { search: search?.trim() || undefined, take: 50 },
      });
      return (res.data.data ?? []) as Customer[];
    },
    staleTime: 30_000,
  });
}

export function useCustomer(id: string, enabled = true) {
  return useQuery({
    queryKey: keys.detail(id),
    queryFn: async () => {
      const res = await api.get(`/customers/${id}`);
      return apiData(res) as Customer;
    },
    enabled: enabled && !!id,
  });
}

export function useCreateCustomer() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (payload: Partial<Customer> & { shopId?: string }) => {
      const res = await api.post('/customers', payload);
      return res.data.data as Customer;
    },
    optimistic: (payload) => addIn(keys.list(), draftRow({ customerName: '', isActive: true, ...payload, customerCode: payload.customerCode || '…' }), 'start'),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

export function useUpdateCustomer() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async ({
      id,
      payload,
    }: {
      id: string;
      payload: Partial<Customer> & { shopId?: string };
    }) => {
      const res = await api.patch(`/customers/${id}`, payload);
      return res.data.data as Customer;
    },
    optimistic: ({ id, payload }) => patchIn(keys.all, id, payload),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}
