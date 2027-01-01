import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useInFront } from '@/hooks/use-in-front';
import { unwrapData } from '@/lib/envelope';
import { idempotencyHeaders } from '@/lib/save-once';
import { returnableStatus, toReturnableBill, type CustomerReturnBody, type HandBackBody, type ReturnCondition } from '@/lib/bill-return';
import { dashboardKeys, invoiceKeys, productKeys } from '@/lib/query-keys';
import { creditNoteKeys } from '@/hooks/use-credit-notes';
import { useSectionLinks } from '@/hooks/use-apps';
import { usePagedList, type PagedList } from '@/hooks/use-paged-list';
import { useServerCan } from '@/hooks/use-server-can';
import { posKeys } from '@/hooks/use-pos';
import { closingKeys } from '@/hooks/use-store-closing';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

export type CustomerReturnItem = {
  id: string;
  productId: string;
  quantity: number;
  uom: string;
  unitPrice: number;
  lineValue: number;
  condition: ReturnCondition;
  productCode: string;
  description: string;
};

export type CustomerReturn = {
  id: string;
  returnNumber: string;
  returnDate: string;
  status: string;
  shopId: string;
  customerId: string;
  reason: string | null;
  remarks: string | null;
  totalValue: number;
  postedAt: string | null;
  noGstReversed: boolean;
  customer: { id: string; customerName: string; customerCode?: string } | null;
  invoice: { id: string; invoiceNumber: string } | null;
  /** The list leaves out what follows; one return has it. */
  items: CustomerReturnItem[];
  creditNote: { id: string; creditNumber: string; amount: number; appliedAmt: number; status: string } | null;
  refunds: { id: string; amount: number; method: string; refundDate: string }[];
  handedBack: number;
  /** Of the credit used, what paid off bills. */
  setAgainstBills: number;
  /** What the server says can still be handed back in money. */
  canHandBack: number;
};

export const customerReturnKeys = {
  all: ['customer-returns'] as const,
  lists: () => [...customerReturnKeys.all, 'list'] as const,
  list: (filters: Record<string, unknown>) => [...customerReturnKeys.lists(), filters] as const,
  detail: (id: string) => [...customerReturnKeys.all, 'detail', id] as const,
  returnable: (invoiceId: string) => [...customerReturnKeys.all, 'returnable', invoiceId] as const,
};

const num = (value: unknown): number => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
};
const rows = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? (value as Record<string, unknown>[]) : []);

function toReturn(r: Record<string, unknown>): CustomerReturn {
  const note = r.creditNote as Record<string, unknown> | null | undefined;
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
    noGstReversed: r.noGstReversed === true,
    customer: (r.customer as CustomerReturn['customer']) ?? null,
    invoice: (r.invoice as CustomerReturn['invoice']) ?? null,
    items: rows(r.items).map((item) => {
      const product = item.product as { productCode?: string | null; description?: string | null } | null | undefined;
      return {
        id: String(item.id ?? ''),
        productId: String(item.productId ?? ''),
        quantity: num(item.quantity),
        uom: String(item.uom ?? ''),
        unitPrice: num(item.unitPrice),
        lineValue: num(item.lineValue),
        condition: (item.condition as ReturnCondition) ?? 'SELLABLE',
        productCode: product?.productCode ?? '',
        description: product?.description ?? '',
      };
    }),
    creditNote: note
      ? { id: String(note.id ?? ''), creditNumber: String(note.creditNumber ?? ''), amount: num(note.amount), appliedAmt: num(note.appliedAmt), status: String(note.status ?? '') }
      : null,
    refunds: rows(r.refunds).map((refund) => ({
      id: String(refund.id ?? ''),
      amount: num(refund.amount),
      method: String(refund.method ?? ''),
      refundDate: String(refund.refundDate ?? ''),
    })),
    handedBack: num(r.handedBack),
    setAgainstBills: num(r.setAgainstBills),
    canHandBack: num(r.canHandBack),
  };
}

/** The list of customer returns. An older server sends the newest 200 at once, and knows neither a search nor a shop in them. */
export function useCustomerReturnList({ shopId, search }: { shopId?: string; search?: string }) {
  const paged = useServerCan('document-search');
  const pagedParams = { shop_id: shopId, search };
  return usePagedList<CustomerReturn>({
    queryKey: [...customerReturnKeys.list(pagedParams), 'pages'],
    path: '/returns/customer',
    pagedParams,
    paged,
    sizeParam: 'take',
    map: (raw) => toReturn(raw as Record<string, unknown>),
    rowId: (one) => one.id,
  });
}

/** One return as it is now. */
export const readCustomerReturn = async (id: string): Promise<CustomerReturn> => toReturn(unwrapData<Record<string, unknown>>((await api.get(`/returns/customer/${id}`)).data));

export function useCustomerReturn(id: string) {
  return useQuery({ queryKey: customerReturnKeys.detail(id), queryFn: () => readCustomerReturn(id), enabled: !!id, subscribed: useInFront(customerReturnKeys.detail(id)) });
}

export type SoldBill = { id: string; number: string; date: string; buyer: string; total: number; currency: string | null; status: string; shopId: string | null };

function toSoldBill(raw: unknown): SoldBill {
  const r = raw as { id?: string; invoiceNumber?: string; invoiceDate?: string; walkInName?: string | null; customer?: { customerName?: string } | null; totalValue?: unknown; currency?: string | null; status?: string; shopId?: string };
  return { id: r.id ?? '', number: r.invoiceNumber ?? '', date: r.invoiceDate ?? '', buyer: r.walkInName ?? r.customer?.customerName ?? 'Customer', total: num(r.totalValue), currency: r.currency ?? null, status: r.status ?? '', shopId: r.shopId ?? null };
}

/** The bills that goods can come back on. Drafts and voided ones are left out of what the server sends. */
export function useSoldBills({ shopId, search }: { shopId?: string; search?: string }): PagedList<SoldBill> {
  const params = { shop_id: shopId, search };
  const list = usePagedList<SoldBill>({ queryKey: [...invoiceKeys.list(params), 'sold'], path: '/invoices', params, sizeParam: 'take', map: toSoldBill, rowId: (bill) => bill.id });
  const sold = list.rows.filter(({ status }) => returnableStatus(status));
  return { ...list, rows: sold, view: list.view === 'rows' && sold.length === 0 && !list.hasMore ? 'empty' : list.view };
}

/** What of a bill can still come back, as the server counts it (draft returns included). */
export function useReturnableBill(invoiceId: string) {
  return useQuery({
    queryKey: customerReturnKeys.returnable(invoiceId),
    queryFn: async () => toReturnableBill(unwrapData((await api.get('/returns/customer/returnable', { params: { invoiceId } })).data)),
    enabled: !!invoiceId,
    // Another return may have been saved since: asked afresh each time the form opens.
    staleTime: 0,
  });
}

/** Saves a draft return; the key makes a retry return the one it already made. Its answer has no names of products: the page of the return reads it again. */
export const postCustomerReturnDraft = async (body: CustomerReturnBody, key: string): Promise<CustomerReturn> =>
  toReturn(unwrapData<Record<string, unknown>>((await api.post('/returns/customer', body, { headers: idempotencyHeaders(key) })).data));

type Headers = Record<string, string>;
/** The steps on a return, for hooks/use-step. */
export const postCustomerReturn = (id: string, headers: Headers) => api.post(`/returns/customer/${id}/post`, undefined, { headers });
export const cancelCustomerReturn = (id: string, headers: Headers) => api.post(`/returns/customer/${id}/cancel`, undefined, { headers });

/**
 * After a return was made or has changed, or money was handed back for one: the lists and what can still come back, the stock, the
 * credit and its bill, the till and the day's count. The page of the return reads itself.
 */
export function useRefreshCustomerReturns(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => {
    const shown = [customerReturnKeys.lists(), [...customerReturnKeys.all, 'returnable'], productKeys.all, dashboardKeys.all, invoiceKeys.all, creditNoteKeys.all, posKeys.all, closingKeys.all, ['finance-overview'], ['party-finance'], ['statement']];
    for (const queryKey of shown) void queryClient.invalidateQueries({ queryKey });
  }, [queryClient]);
}

/** Records money handed back for a posted return; the key makes a retry answer with the one already recorded. */
export async function handBack(returnId: string, body: HandBackBody, key: string): Promise<{ id: string }> {
  return unwrapData<{ id: string }>((await api.post(`/returns/customer/${returnId}/refund`, body, { headers: idempotencyHeaders(key) })).data);
}

/** Whether to offer a return from a bill: the returns page is open to this person and they may save one. */
export function useCanReturnGoods(): boolean {
  const user = useAuthStore((s) => s.user);
  const on = useSectionLinks('inventory', 'sales').some((l) => l.id === 'returns');
  const readOnly = useReadOnlyPlan();
  return !readOnly && on && hasPermission(user, 'shop:write');
}
