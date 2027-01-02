import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { customerList, customerOne, type CustomerAnswer } from '@/contracts/party';
import { useInFront } from '@/hooks/use-in-front';
import { usePagedList } from '@/hooks/use-paged-list';
import { answerOf } from '@/lib/answer-check';
import type { StoredFields } from '@/lib/company-fields';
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

function toCustomer(raw: unknown): Customer {
  const r = raw as CustomerAnswer;
  return {
    id: String(r.id ?? ''),
    customerCode: String(r.customerCode ?? ''),
    customerName: String(r.customerName ?? ''),
    email: r.email ?? null,
    phone: r.phone ?? null,
    street: r.street ?? null,
    city: r.city ?? null,
    state: r.state ?? null,
    postalCode: r.postalCode ?? null,
    country: r.country ?? null,
    taxId: r.taxId ?? null,
    pan: r.pan ?? null,
    isActive: Boolean(r.isActive ?? true),
    shop: r.shop ?? null,
  };
}

/** The list of customers, page by page. */
export function useCustomerList({ shopId, search }: { shopId?: string; search?: string }) {
  const params = { shop_id: shopId, search };
  return usePagedList<Customer>({ queryKey: [...customerKeys.list(params), 'pages'], path: '/customers', params, sizeParam: 'take', map: toCustomer, contract: customerList, rowId: (customer) => customer.id });
}

/** One customer as they are now. */
export async function readCustomer(id: string): Promise<Customer> {
  const raw = answerOf(customerOne, (await api.get(`/customers/${id}`)).data);
  return { ...toCustomer(raw), customFields: raw.customFields ?? null, updatedAt: raw.updatedAt ?? undefined };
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
