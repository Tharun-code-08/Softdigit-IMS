import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { fetchPage } from '@/lib/fetch-page';
import { customerKeys } from '@/lib/query-keys';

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

export function useCustomer(id: string) {
  return useQuery({
    queryKey: customerKeys.detail(id),
    queryFn: async () => toCustomer(unwrapData<Record<string, unknown>>((await api.get(`/customers/${id}`)).data)),
    enabled: !!id,
  });
}
