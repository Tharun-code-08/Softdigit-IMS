import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from './use-accounting-status';
import { apiData } from '@/lib/api-data';
import { removeIn, useOptimisticMutation, type OptimisticPatch } from '@/lib/optimistic';

/** Invoice discounting (accounting roadmap 7.4): open invoices pledged to a financier for an advance, with recourse. */
export type DiscountingStatus = 'DRAFT' | 'DISBURSED' | 'SETTLED' | 'CANCELLED';
export const DISCOUNTING_STATUS_LABEL: Record<DiscountingStatus, string> = { DRAFT: 'Draft', DISBURSED: 'Disbursed', SETTLED: 'Repaid', CANCELLED: 'Cancelled' };

type AccountRef = { id: string; code: string; name: string };

export type DiscountableInvoice = {
  id: string;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate: string | null;
  status: string;
  customer: { id: string; name: string };
  total: string;
  /** What it has outstanding now. */
  outstanding: string;
};

export type InvoiceDiscounting = {
  id: string;
  discountingNumber: string;
  shop: { id: string; name: string };
  financier: string;
  reference: string | null;
  status: DiscountingStatus;
  discountDate: string;
  dueDate: string;
  invoiceTotal: string;
  loanAmount: string;
  charges: string;
  /** What reaches the bank: the advance less the charges. */
  net: string;
  advancePercent: string;
  bankAccount: AccountRef;
  loanAccount: AccountRef;
  chargesAccount: AccountRef | null;
  settledDate: string | null;
  settlementAccount: AccountRef | null;
  interest: string | null;
  interestAccount: AccountRef | null;
  remarks: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  /** Disbursed and not repaid by its due date. */
  overdue: boolean;
  /** While a draft or disbursed: what the customers have paid since pledging, still owe, and owe past due. */
  coverage: { collected: string; open: string; overdue: string; paidUp: number; covered: boolean } | null;
  invoices: (DiscountableInvoice & { pledged: string })[];
};

export type InvoiceDiscountingInput = {
  shopId: string;
  financier: string;
  reference?: string;
  discountDate: string;
  dueDate: string;
  invoiceIds: string[];
  loanAmount: number;
  charges: number;
  bankAccountId: string;
  loanAccountId: string;
  chargesAccountId?: string;
  remarks?: string;
};
export type SettleInput = { settledDate: string; accountId: string; interest?: number; interestAccountId?: string };

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);
const useTenant = () => useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
const BASE = '/accounting/invoice-discountings';

export function useInvoiceDiscountings() {
  const tenant = useTenant();
  return useQuery({ queryKey: [...accountingKeys.all, 'invoice-discountings', tenant], queryFn: async () => unwrap<InvoiceDiscounting[]>(await api.get(BASE)) });
}

/** A shop's invoices that can be pledged (open, base currency, not pledged elsewhere). */
export function useDiscountableInvoices(shopId: string | null) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'discountable-invoices', tenant, shopId ?? ''],
    queryFn: async () => unwrap<DiscountableInvoice[]>(await api.get(`${BASE}/open-invoices`, { params: { shopId } })),
    enabled: Boolean(shopId),
  });
}

function useDiscountingMutation<I, O>(fn: (input: I) => Promise<O>, optimistic?: (input: I) => OptimisticPatch[]) {
  const qc = useQueryClient();
  return useOptimisticMutation({ mutationFn: fn, optimistic, onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }) });
}

export const useSaveInvoiceDiscounting = () =>
  useDiscountingMutation(async ({ id, input }: { id?: string; input: InvoiceDiscountingInput }) => unwrap<InvoiceDiscounting>(id ? await api.patch(`${BASE}/${id}`, input) : await api.post(BASE, input)));
export const useDeleteInvoiceDiscounting = () => useDiscountingMutation(async (id: string) => unwrap<{ deleted: true }>(await api.delete(`${BASE}/${id}`)), (id) => removeIn(accountingKeys.all, id));
export const useDisburseInvoiceDiscounting = () => useDiscountingMutation(async (id: string) => unwrap<InvoiceDiscounting>(await api.post(`${BASE}/${id}/disburse`, {})));
export const useSettleInvoiceDiscounting = () => useDiscountingMutation(async ({ id, input }: { id: string; input: SettleInput }) => unwrap<InvoiceDiscounting>(await api.post(`${BASE}/${id}/settle`, input)));
export const useCancelInvoiceDiscounting = () => useDiscountingMutation(async ({ id, reason }: { id: string; reason: string }) => unwrap<InvoiceDiscounting>(await api.post(`${BASE}/${id}/cancel`, { reason })));
