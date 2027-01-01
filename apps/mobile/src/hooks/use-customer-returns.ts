import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { idempotencyHeaders } from '@/lib/save-once';
import { dashboardKeys, productKeys } from '@/lib/query-keys';

export type ReturnCondition = 'SELLABLE' | 'DAMAGED';

export type CustomerReturnItem = {
  id: string;
  productId: string;
  quantity: number;
  uom: string;
  unitPrice: number;
  lineValue: number;
  condition: ReturnCondition;
};

export type CustomerReturn = {
  id: string;
  returnNumber: string;
  returnDate: string;
  status: string;
  shopId: string;
  customerId: string;
  reason?: string | null;
  remarks?: string | null;
  totalValue: number;
  postedAt?: string | null;
  customer?: { id: string; customerName: string; customerCode?: string } | null;
  /** Only present on the response to create/post; the list endpoint omits lines. */
  items?: CustomerReturnItem[];
};

export const customerReturnKeys = {
  all: ['customer-returns'] as const,
  list: () => [...customerReturnKeys.all, 'list'] as const,
  /** Holds the full create/post response (with lines) for returns handled on this device. */
  detail: (id: string) => [...customerReturnKeys.all, 'detail', id] as const,
};

const num = (value: unknown): number => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
};

function toReturn(r: Record<string, unknown>): CustomerReturn {
  return {
    id: String(r.id ?? ''),
    returnNumber: String(r.returnNumber ?? ''),
    returnDate: String(r.returnDate ?? ''),
    status: String(r.status ?? 'DRAFT'),
    shopId: String(r.shopId ?? ''),
    customerId: String(r.customerId ?? ''),
    reason: (r.reason as string) ?? null,
    remarks: (r.remarks as string) ?? null,
    totalValue: num(r.totalValue),
    postedAt: (r.postedAt as string) ?? null,
    customer: (r.customer as CustomerReturn['customer']) ?? null,
    items: Array.isArray(r.items)
      ? (r.items as Record<string, unknown>[]).map((item) => ({
          id: String(item.id ?? ''),
          productId: String(item.productId ?? ''),
          quantity: num(item.quantity),
          uom: String(item.uom ?? ''),
          unitPrice: num(item.unitPrice),
          lineValue: num(item.lineValue),
          condition: (item.condition as ReturnCondition) ?? 'SELLABLE',
        }))
      : undefined,
  };
}

export function useCustomerReturns() {
  return useQuery({
    queryKey: customerReturnKeys.list(),
    queryFn: async () => {
      const rows = unwrapData<unknown>((await api.get('/returns/customer')).data);
      return Array.isArray(rows) ? rows.map((row) => toReturn(row as Record<string, unknown>)) : [];
    },
  });
}

/** One return: the list row, enriched with lines when this device created or posted it. */
export function useCustomerReturn(id: string) {
  const qc = useQueryClient();
  const list = useCustomerReturns();
  const cached = qc.getQueryData<CustomerReturn>(customerReturnKeys.detail(id));
  const row = list.data?.find((r) => r.id === id);
  const data: CustomerReturn | undefined = row ? { ...row, items: cached?.items } : cached;
  return { data, isLoading: list.isLoading && !cached, isError: list.isError && !cached, refetch: list.refetch, isRefetching: list.isRefetching };
}

export type CreateCustomerReturnPayload = {
  customerId: string;
  shopId: string;
  returnDate: string;
  reason?: string;
  remarks?: string;
  items: Array<{ productId: string; quantity: number; unitPrice: number; uom: string; condition: ReturnCondition; serialNumbers?: string[] }>;
};

/** Saves a draft return; the key makes a retry return the one it already made. */
export function useCreateCustomerReturn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ key, payload }: { key: string; payload: CreateCustomerReturnPayload }) =>
      toReturn(unwrapData<Record<string, unknown>>((await api.post('/returns/customer', payload, { headers: idempotencyHeaders(key) })).data)),
    onSuccess: (created) => {
      qc.setQueryData(customerReturnKeys.detail(created.id), created);
      void qc.invalidateQueries({ queryKey: customerReturnKeys.list() });
    },
  });
}

export function usePostCustomerReturn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) =>
      toReturn(unwrapData<Record<string, unknown>>((await api.post(`/returns/customer/${id}/post`)).data)),
    onSuccess: (posted) => {
      const previous = qc.getQueryData<CustomerReturn>(customerReturnKeys.detail(posted.id));
      qc.setQueryData(customerReturnKeys.detail(posted.id), { ...posted, items: posted.items ?? previous?.items });
    },
    // Also after a failure: a lost answer does not mean nothing was posted.
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: customerReturnKeys.list() });
      // Sellable returns go back into stock.
      void qc.invalidateQueries({ queryKey: productKeys.all });
      void qc.invalidateQueries({ queryKey: dashboardKeys.all });
    },
  });
}
