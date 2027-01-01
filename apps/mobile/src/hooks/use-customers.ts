import { useCallback } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useInFront } from '@/hooks/use-in-front';
import { usePagedList } from '@/hooks/use-paged-list';
import type { StoredFields } from '@/lib/company-fields';
import { unwrapData } from '@/lib/envelope';
import { fetchPage } from '@/lib/fetch-page';
import { customerKeys, invoiceKeys, quoteKeys } from '@/lib/query-keys';

export type Customer = {
  id: string;
  customerCode: string;
  customerName: string;
  email?: string | null;
  phone?: string | null;
  street?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
  country?: string | null;
  taxId?: string | null;
  pan?: string | null;
  isActive: boolean;
  shop?: { id: string; shopName: string } | null;
  /** On the page of one customer only. */
  customFields?: StoredFields;
  updatedAt?: string;
};

function toCustomer(r: Record<string, unknown>): Customer {
  return {
    id: String(r.id ?? ''),
    customerCode: String(r.customerCode ?? ''),
    customerName: String(r.customerName ?? ''),
    email: (r.email as string) ?? null,
    phone: (r.phone as string) ?? null,
    street: (r.street as string) ?? null,
    city: (r.city as string) ?? null,
    state: (r.state as string) ?? null,
    postalCode: (r.postalCode as string) ?? null,
    country: (r.country as string) ?? null,
    taxId: (r.taxId as string) ?? null,
    pan: (r.pan as string) ?? null,
    isActive: Boolean(r.isActive ?? true),
    shop: (r.shop as Customer['shop']) ?? null,
  };
}

export function useCustomersInfinite(search?: string) {
  const term = search?.trim() || undefined;
  return useInfiniteQuery({
    queryKey: [...customerKeys.list({ search: term }), 'infinite'],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => fetchPage('/customers', { search: term }, pageParam, toCustomer),
    getNextPageParam: (last) => last.nextCursor,
  });
}

/** The list of customers, page by page. */
export function useCustomerList({ shopId, search }: { shopId?: string; search?: string }) {
  const params = { shop_id: shopId, search };
  return usePagedList<Customer>({ queryKey: [...customerKeys.list(params), 'pages'], path: '/customers', params, sizeParam: 'take', map: (raw) => toCustomer(raw as Record<string, unknown>), rowId: (customer) => customer.id });
}

/** One customer as they are now. */
export async function readCustomer(id: string): Promise<Customer> {
  const raw = unwrapData<Record<string, unknown>>((await api.get(`/customers/${id}`)).data);
  return { ...toCustomer(raw), customFields: (raw.customFields as StoredFields) ?? null, updatedAt: (raw.updatedAt as string) ?? undefined };
}

export function useCustomer(id: string) {
  return useQuery({ queryKey: customerKeys.detail(id), queryFn: () => readCustomer(id), enabled: !!id, subscribed: useInFront(customerKeys.detail(id)) });
}

/** After a customer was added or changed: the lists, the pickers, their own page, and the bills and quotes, which can be emailed once there is an address. */
export function useRefreshCustomers(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => {
    for (const queryKey of [customerKeys.all, invoiceKeys.all, quoteKeys.all]) void queryClient.invalidateQueries({ queryKey });
  }, [queryClient]);
}
