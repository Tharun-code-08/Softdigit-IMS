import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { fetchPage, num } from '@/lib/fetch-page';
import { supplierKeys } from '@/lib/query-keys';

export type Supplier = {
  id: string;
  supplierCode: string;
  supplierName: string;
  contactPerson?: string | null;
  email?: string | null;
  phone?: string | null;
  street?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
  country?: string | null;
  taxId?: string | null;
  vatNumber?: string | null;
  paymentTerms?: string | null;
  rating?: number | null;
  categories?: string[];
  isActive: boolean;
};

/**
 * Bank details (account number, IBAN, routing number) come back from the API
 * but are deliberately not carried into the app: nothing on a handset needs
 * them, and they should not sit in the device's cache.
 */
function toSupplier(r: Record<string, unknown>): Supplier {
  return {
    id: String(r.id ?? ''),
    supplierCode: String(r.supplierCode ?? ''),
    supplierName: String(r.supplierName ?? ''),
    contactPerson: (r.contactPerson as string) ?? null,
    email: (r.email as string) ?? null,
    phone: (r.phone as string) ?? null,
    street: (r.street as string) ?? null,
    city: (r.city as string) ?? null,
    state: (r.state as string) ?? null,
    postalCode: (r.postalCode as string) ?? null,
    country: (r.country as string) ?? null,
    taxId: (r.taxId as string) ?? null,
    vatNumber: (r.vatNumber as string) ?? null,
    paymentTerms: (r.paymentTerms as string) ?? null,
    rating: r.rating != null ? num(r.rating) : null,
    categories: Array.isArray(r.categories) ? (r.categories as string[]) : [],
    isActive: Boolean(r.isActive ?? true),
  };
}

export function useSuppliersInfinite(search?: string) {
  const term = search?.trim() || undefined;
  return useInfiniteQuery({
    queryKey: [...supplierKeys.list({ search: term }), 'infinite'],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => fetchPage('/suppliers', { search: term }, pageParam, toSupplier),
    getNextPageParam: (last) => last.nextCursor,
  });
}

export const readSupplier = async (id: string): Promise<Supplier> => toSupplier(unwrapData<Record<string, unknown>>((await api.get(`/suppliers/${id}`)).data));

export function useSupplier(id: string) {
  return useQuery({
    queryKey: supplierKeys.detail(id),
    queryFn: () => readSupplier(id),
    enabled: !!id,
  });
}
