import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from './use-accounting-status';
import { apiData } from '@/lib/api-data';
import { patchIn, useOptimisticMutation, type OptimisticPatch } from '@/lib/optimistic';

export type PayableBill = {
  supplierBillId: string;
  billNumber: string;
  supplierInvoiceNumber: string | null;
  billDate: string;
  dueDate: string | null;
  supplierId: string;
  supplierName: string;
  open: string;
  inDraftOrder: string | null;
};
export type PaymentOrderStatus = 'DRAFT' | 'SUBMITTED' | 'CANCELLED';
export type PaymentOrderSummary = {
  id: string;
  orderNumber: string;
  postingDate: string;
  method: string;
  status: PaymentOrderStatus;
  total: string;
  bills: number;
  suppliers: number;
  createdAt: string;
};
export type PaymentOrder = {
  id: string;
  orderNumber: string;
  postingDate: string;
  method: string;
  accountName: string | null;
  remarks: string | null;
  status: PaymentOrderStatus;
  total: string;
  suppliers: {
    supplierId: string;
    supplierName: string;
    bank: { accountName: string | null; bankName: string | null; accountNumber: string | null; ifsc: string | null };
    total: string;
    paymentEntryId: string | null;
    paymentEntryNumber: string | null;
    paymentEntryStatus: string | null;
    bills: { lineId: string; supplierBillId: string; billNumber: string; supplierInvoiceNumber: string | null; dueDate: string | null; amount: string }[];
  }[];
};
export type CreatePaymentOrderInput = { postingDate?: string; method: string; remarks?: string; lines: { supplierBillId: string; amount?: number }[] };

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);
const keys = {
  orders: (tenant: string) => [...accountingKeys.all, 'payment-orders', tenant] as const,
  order: (tenant: string, id: string) => [...accountingKeys.all, 'payment-orders', tenant, id] as const,
  payable: (tenant: string) => [...accountingKeys.all, 'payment-orders', 'payable', tenant] as const,
};

function useTenant() {
  return useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
}

export function usePaymentOrders() {
  const tenant = useTenant();
  return useQuery({ queryKey: keys.orders(tenant), queryFn: async () => unwrap<PaymentOrderSummary[]>(await api.get('/accounting/payment-orders')) });
}

export function usePaymentOrder(id: string | null) {
  const tenant = useTenant();
  return useQuery({ queryKey: keys.order(tenant, id ?? ''), queryFn: async () => unwrap<PaymentOrder>(await api.get(`/accounting/payment-orders/${id}`)), enabled: Boolean(id) });
}

export function usePayableBills() {
  const tenant = useTenant();
  return useQuery({ queryKey: keys.payable(tenant), queryFn: async () => unwrap<PayableBill[]>(await api.get('/accounting/payment-orders/payable')) });
}

function useOrderMutation<I>(fn: (input: I) => Promise<PaymentOrder>, optimistic?: (input: I) => OptimisticPatch[]) {
  const qc = useQueryClient();
  return useOptimisticMutation({ mutationFn: fn, optimistic, onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }) });
}

export function useCreatePaymentOrder() {
  return useOrderMutation(async (input: CreatePaymentOrderInput) => unwrap<PaymentOrder>(await api.post('/accounting/payment-orders', input)));
}

export function useSubmitPaymentOrder() {
  return useOrderMutation(async (input: { id: string; approverId?: string }) => unwrap<PaymentOrder>(await api.post(`/accounting/payment-orders/${input.id}/submit`, { approverId: input.approverId })));
}

export function useCancelPaymentOrder() {
  return useOrderMutation(async (id: string) => unwrap<PaymentOrder>(await api.post(`/accounting/payment-orders/${id}/cancel`, {})), (id) => patchIn(accountingKeys.all, id, { status: 'CANCELLED' }));
}

/** The order's bank upload file (CSV). */
export async function downloadPaymentOrderCsv(id: string, orderNumber: string) {
  const res = await api.get(`/accounting/payment-orders/${id}/csv`, { responseType: 'blob' });
  const url = URL.createObjectURL(res.data as Blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${orderNumber}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
