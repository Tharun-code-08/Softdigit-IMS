import { useCallback } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { supplierList, supplierOne, type SupplierAnswer } from '@/contracts/party';
import { useInFront } from '@/hooks/use-in-front';
import { usePagedList } from '@/hooks/use-paged-list';
import { answerOf } from '@/lib/answer-check';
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
  /** On the page of one supplier only. */
  customFields?: Record<string, unknown> | null;
  updatedAt?: string;
};

/**
 * Bank details (account number, IBAN, routing number) come back from the API
 * but are deliberately not carried into the app: nothing on a handset needs
 * them, and they should not sit in the device's cache.
 */
function toSupplier(raw: unknown): Supplier {
  const r = raw as SupplierAnswer;
  return {
    id: String(r.id ?? ''),
    supplierCode: String(r.supplierCode ?? ''),
    supplierName: String(r.supplierName ?? ''),
    contactPerson: r.contactPerson ?? null,
    email: r.email ?? null,
    phone: r.phone ?? null,
    street: r.street ?? null,
    city: r.city ?? null,
    state: r.state ?? null,
    postalCode: r.postalCode ?? null,
    country: r.country ?? null,
    taxId: r.taxId ?? null,
    vatNumber: r.vatNumber ?? null,
    paymentTerms: r.paymentTerms ?? null,
    rating: r.rating != null ? num(r.rating) : null,
    categories: Array.isArray(r.categories) ? r.categories : [],
    isActive: Boolean(r.isActive ?? true),
  };
}

/** `inUse`: only those that are offered on new documents. */
export function useSuppliersInfinite(search?: string, { inUse = false }: { inUse?: boolean } = {}) {
  const term = search?.trim() || undefined;
  const filters = { search: term, ...(inUse ? { is_active: 'true' } : {}) };
  return useInfiniteQuery({
    queryKey: [...supplierKeys.list(filters), 'infinite'],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => fetchPage('/suppliers', filters, pageParam, toSupplier, supplierList),
    getNextPageParam: (last) => last.nextCursor,
  });
}

/** The list of suppliers, page by page. */
export function useSupplierList({ search }: { search?: string }) {
  const params = { search };
  return usePagedList<Supplier>({ queryKey: [...supplierKeys.list(params), 'pages'], path: '/suppliers', params, sizeParam: 'take', map: toSupplier, contract: supplierList, rowId: (supplier) => supplier.id });
}

/** One supplier as it is now. */
export async function readSupplier(id: string): Promise<Supplier> {
  const raw = answerOf(supplierOne, (await api.get(`/suppliers/${id}`)).data);
  return { ...toSupplier(raw), customFields: raw.customFields ?? null, updatedAt: raw.updatedAt ?? undefined };
}

/** After a supplier was added or changed: the lists and the pickers. */
export function useRefreshSuppliers(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => void queryClient.invalidateQueries({ queryKey: supplierKeys.all }), [queryClient]);
}

export function useSupplier(id: string) {
  return useQuery({
    queryKey: supplierKeys.detail(id),
    queryFn: () => readSupplier(id),
    enabled: !!id,
    subscribed: useInFront(supplierKeys.detail(id)),
  });
}
