import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { idempotencyHeaders } from '@/lib/save-once';
import { toReturnableBill, type HandBackBody, type ReturnCondition, type ReturnItem } from '@/lib/bill-return';
import { dashboardKeys, invoiceKeys, productKeys } from '@/lib/query-keys';
import { creditNoteKeys } from '@/hooks/use-credit-notes';
import { useSectionLinks } from '@/hooks/use-apps';
import { posKeys } from '@/hooks/use-pos';
import { closingKeys } from '@/hooks/use-store-closing';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

export type { ReturnCondition };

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
  list: () => [...customerReturnKeys.all, 'list'] as const,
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

export function useCustomerReturns() {
  return useQuery({
    queryKey: customerReturnKeys.list(),
    queryFn: async () => {
      const data = unwrapData<unknown>((await api.get('/returns/customer')).data);
      return rows(data).map(toReturn);
    },
  });
}

export function useCustomerReturn(id: string) {
  return useQuery({
    queryKey: customerReturnKeys.detail(id),
    queryFn: async () => toReturn(unwrapData<Record<string, unknown>>((await api.get(`/returns/customer/${id}`)).data)),
    enabled: !!id,
  });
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

export type CreateCustomerReturnPayload = {
  customerId: string;
  shopId: string;
  invoiceId?: string;
  returnDate: string;
  reason?: string;
  items: Array<ReturnItem | { productId: string; quantity: number; unitPrice: number; uom: string; condition: ReturnCondition; serialNumbers?: string[] }>;
};

/** Saves a draft return; the key makes a retry return the one it already made. */
export function useCreateCustomerReturn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ key, payload }: { key: string; payload: CreateCustomerReturnPayload }) =>
      toReturn(unwrapData<Record<string, unknown>>((await api.post('/returns/customer', payload, { headers: idempotencyHeaders(key) })).data)),
    // The create answer has no product names: the return's page reads it again.
    onSuccess: () => void qc.invalidateQueries({ queryKey: customerReturnKeys.all }),
  });
}

/** Everything that shows a return, its credit, its bill or the stock, after posting or cancelling. */
function refreshAfterReturn(qc: QueryClient) {
  for (const queryKey of [customerReturnKeys.all, productKeys.all, dashboardKeys.all, invoiceKeys.all, creditNoteKeys.all, ['finance-overview'], ['party-finance'], ['statement']]) {
    void qc.invalidateQueries({ queryKey });
  }
}

export function usePostCustomerReturn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.post(`/returns/customer/${id}/post`);
    },
    // Also after a failure: a lost answer does not mean nothing was posted.
    onSettled: () => refreshAfterReturn(qc),
  });
}

/** Gives up a draft. The server answers the same for one already cancelled, so trying again is safe. */
export function useCancelCustomerReturn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.post(`/returns/customer/${id}/cancel`);
    },
    onSettled: () => refreshAfterReturn(qc),
  });
}

/** After money was handed back: the return, its credit, the till and the day's count. */
export function useRefreshAfterHandBack() {
  const qc = useQueryClient();
  return () => {
    refreshAfterReturn(qc);
    void qc.invalidateQueries({ queryKey: posKeys.all });
    void qc.invalidateQueries({ queryKey: closingKeys.all });
  };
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
