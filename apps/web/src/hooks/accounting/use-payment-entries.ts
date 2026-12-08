import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from './use-accounting-status';
import { apiData } from '@/lib/api-data';
import type { ListPage } from './use-journal-entries';

export type PaymentEntryType = 'RECEIVE' | 'PAY';
export type PaymentEntryStatus = 'PENDING_APPROVAL' | 'SUBMITTED' | 'REJECTED' | 'CANCELLED';
export type AllocationDocType = 'INVOICE' | 'SUPPLIER_BILL';

export type PaymentAllocation = {
  id: string;
  documentType: AllocationDocType;
  documentId: string;
  documentNumber: string;
  amount: string;
  reversesAllocationId: string | null;
  reversed: boolean;
  reason: string | null;
  createdAt: string;
};

export type PaymentEntry = {
  id: string;
  entryNumber: string;
  paymentType: PaymentEntryType;
  partyId: string;
  partyName: string;
  shopId: string;
  postingDate: string;
  method: string;
  accountId: string;
  accountName: string;
  amount: string;
  /** What went through the cash or bank account: the amount less any TDS deducted on an advance. */
  paidOut: string;
  tdsSectionId: string | null;
  tdsSectionCode: string | null;
  tdsBase: string;
  tdsRate: string;
  tdsAmount: string;
  allocated: string;
  unallocated: string;
  reference: string | null;
  remarks: string | null;
  status: PaymentEntryStatus;
  approverId: string | null;
  rejectionReason: string | null;
  cancelReason: string | null;
  voucherId: string | null;
  allocations: PaymentAllocation[];
};

export type OutstandingDocument = {
  documentType: AllocationDocType;
  documentId: string;
  documentNumber: string;
  date: string;
  dueDate: string | null;
  shopId: string;
  total: string;
  open: string;
};

export type Outstanding = { documents: OutstandingDocument[]; advances: PaymentEntry[] };

export type AllocationInput = { documentType: AllocationDocType; documentId: string; amount: number };

export type CreatePaymentEntryInput = {
  paymentType: PaymentEntryType;
  partyId: string;
  shopId?: string;
  postingDate?: string;
  method: string;
  accountId?: string;
  amount: number;
  reference?: string;
  remarks?: string;
  allocations?: AllocationInput[];
  approverId?: string;
  /** PAY: the TDS section an advance deducts under (else the supplier's), or none at all. */
  tdsSectionId?: string;
  skipTds?: boolean;
};

export const PAYMENT_METHODS = ['Cash', 'Bank transfer', 'Cheque', 'UPI', 'Card'] as const;

export const paymentKeys = {
  all: [...accountingKeys.all, 'payment-entries'] as const,
  list: (tenant: string, filters: object) => [...paymentKeys.all, 'list', tenant, filters] as const,
  detail: (tenant: string, id: string) => [...paymentKeys.all, 'detail', tenant, id] as const,
  outstanding: (tenant: string, type: PaymentEntryType, partyId: string) => [...paymentKeys.all, 'outstanding', tenant, type, partyId] as const,
};

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);

function useTenant() {
  return useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
}

export function usePaymentEntries(filters: { paymentType?: PaymentEntryType; status?: PaymentEntryStatus }) {
  const tenant = useTenant();
  return useQuery({
    queryKey: paymentKeys.list(tenant, filters),
    queryFn: async () => unwrap<PaymentEntry[]>(await api.get('/accounting/payment-entries', { params: filters })),
  });
}

/** One page of payment entries, newest first, searchable by number, reference, remarks and party. */
export function usePaymentEntriesPage(filters: { paymentType?: PaymentEntryType; unallocated?: boolean; page: number; limit: number; q?: string }) {
  const tenant = useTenant();
  const params = {
    paymentType: filters.paymentType,
    unallocated: filters.unallocated ? 'true' : undefined,
    page: filters.page,
    limit: filters.limit,
    q: filters.q || undefined,
  };
  return useQuery({
    queryKey: paymentKeys.list(tenant, { paged: true, ...params }),
    queryFn: async () => unwrap<ListPage<PaymentEntry>>(await api.get('/accounting/payment-entries', { params })),
    placeholderData: keepPreviousData,
  });
}

export function usePaymentEntry(id: string | undefined) {
  const tenant = useTenant();
  return useQuery({
    queryKey: paymentKeys.detail(tenant, id ?? ''),
    queryFn: async () => unwrap<PaymentEntry>(await api.get(`/accounting/payment-entries/${id}`)),
    enabled: Boolean(id),
  });
}

export function useOutstanding(paymentType: PaymentEntryType, partyId: string) {
  const tenant = useTenant();
  return useQuery({
    queryKey: paymentKeys.outstanding(tenant, paymentType, partyId),
    queryFn: async () => unwrap<Outstanding>(await api.get('/accounting/payment-entries/outstanding', { params: { paymentType, partyId } })),
    enabled: Boolean(partyId),
  });
}

/** Payments change invoices, bills, statements and the ledger: refresh everything accounting. */
function useInvalidate() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: accountingKeys.all });
}

export function useCreatePaymentEntry() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (input: CreatePaymentEntryInput) => unwrap<PaymentEntry>(await api.post('/accounting/payment-entries', input)),
    onSuccess: invalidate,
  });
}

export function useAllocatePaymentEntry(id: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (allocations: AllocationInput[]) => unwrap<PaymentEntry>(await api.post(`/accounting/payment-entries/${id}/allocations`, { allocations })),
    onSuccess: invalidate,
  });
}

export function useUnreconcileAllocation(id: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (args: { allocationId: string; reason: string }) =>
      unwrap<PaymentEntry>(await api.post(`/accounting/payment-entries/${id}/allocations/${args.allocationId}/unreconcile`, { reason: args.reason })),
    onSuccess: invalidate,
  });
}

export function useCancelPaymentEntry(id: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (reason: string) => unwrap<PaymentEntry>(await api.post(`/accounting/payment-entries/${id}/cancel`, { reason })),
    onSuccess: invalidate,
  });
}

/**
 * Spreads `amount` over open documents oldest first (the order the API lists
 * them), returning amounts in paise-safe strings keyed by document id.
 */
export function allocateOldestFirst(documents: OutstandingDocument[], amount: number): Record<string, string> {
  let left = Math.round(amount * 100);
  const out: Record<string, string> = {};
  for (const doc of documents) {
    if (left <= 0) break;
    const take = Math.min(left, Math.round(Number(doc.open) * 100));
    if (take > 0) out[doc.documentId] = (take / 100).toFixed(2);
    left -= take;
  }
  return out;
}

/** Allocation inputs from a map of typed amounts, dropping blanks and zeros. */
export function allocationsFrom(documents: OutstandingDocument[], amounts: Record<string, string>): AllocationInput[] {
  return documents
    .map((d) => ({ documentType: d.documentType, documentId: d.documentId, amount: Number(amounts[d.documentId] ?? 0) }))
    .filter((a) => Number.isFinite(a.amount) && a.amount > 0)
    .map((a) => ({ ...a, amount: Math.round(a.amount * 100) / 100 }));
}

export const sumAmounts = (values: number[]) => Math.round(values.reduce((s, v) => s + Math.round(v * 100), 0)) / 100;
