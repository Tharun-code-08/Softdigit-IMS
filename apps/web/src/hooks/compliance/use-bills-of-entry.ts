import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from '../accounting/use-accounting-status';

/** Bills of entry (accounting roadmap 9.4): customs documents for imported goods, with the duty, IGST and cess paid. */

export type BillOfEntryStatus = 'POSTED' | 'VOID';

export type BillOfEntryLine = {
  id: string;
  lineNo: number;
  description: string;
  hsnCode: string | null;
  quantity: string | null;
  uom: string | null;
  assessableValue: string;
  customsDuty: string;
  gstRate: string;
  igst: string;
  cess: string;
  itcEligible: boolean;
};

export type BillOfEntry = {
  id: string;
  shopId: string;
  gstin: string;
  number: string;
  date: string;
  portCode: string;
  supplierId: string | null;
  supplierBillId: string | null;
  sezGstin: string | null;
  assessableValue: string;
  customsDuty: string;
  igst: string;
  cess: string;
  totalAmount: string;
  status: BillOfEntryStatus;
  voidReason: string | null;
  voidedAt: string | null;
  remarks: string | null;
  shop?: { id: string; shopName: string };
  supplier?: { id: string; supplierName: string } | null;
  supplierBill?: { id: string; billNumber: string; supplierInvoiceNumber?: string | null; billDate?: string; currency?: string | null; totalValue?: string } | null;
};

export type BillOfEntryDetail = BillOfEntry & {
  lines: BillOfEntryLine[];
  dutyAccount: { id: string; code: string; name: string } | null;
  payableAccount: { id: string; code: string; name: string } | null;
  vouchers: { id: string; reference: string | null; sourceEvent: string; postingDate: string }[];
};

/** What a bill of entry for an import bill's goods starts from (values in rupees, rates from HSN codes). */
export type BillOfEntryDraft = {
  shopId: string;
  supplierBill: { id: string; billNumber: string; supplierInvoiceNumber: string | null; billDate: string; currency: string | null };
  supplier: { id: string; supplierName: string };
  billsOfEntry: { id: string; number: string; date: string }[];
  lines: { description: string | null; hsnCode: string | null; quantity: string; uom: string; assessableValue: string; customsDuty: string; gstRate: string }[];
};

export type BillOfEntryLineInput = {
  description: string;
  hsnCode?: string;
  quantity?: number;
  uom?: string;
  assessableValue: number;
  customsDuty: number;
  gstRate: number;
  igst?: number;
  cess?: number;
  itcEligible?: boolean;
};

export type CreateBillOfEntryInput = {
  shopId: string;
  number: string;
  date: string;
  portCode: string;
  supplierBillId?: string;
  supplierId?: string;
  sezGstin?: string;
  dutyAccountId?: string;
  payableAccountId?: string;
  remarks?: string;
  lines: BillOfEntryLineInput[];
};

const boeKey = (tenant: string) => [...accountingKeys.all, 'bills-of-entry', tenant] as const;

function useTenant() {
  return useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
}

/** IGST on an imported line as the server works it out: its rate on the assessable value plus the duty, to the paisa. */
export function importIgst(assessableValue: number, customsDuty: number, gstRate: number): number {
  return Math.round((assessableValue + customsDuty) * gstRate) / 100;
}

export function useBillsOfEntry(query: { from?: string; to?: string; status?: BillOfEntryStatus } = {}) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...boeKey(tenant), 'list', query],
    queryFn: async () => apiData<BillOfEntry[]>(await api.get('/accounting/bills-of-entry', { params: query })),
  });
}

export function useBillOfEntry(id: string | null | undefined) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...boeKey(tenant), 'one', id],
    queryFn: async () => apiData<BillOfEntryDetail>(await api.get(`/accounting/bills-of-entry/${id}`)),
    enabled: Boolean(id),
  });
}

export function useBillOfEntryDraft(billId: string | null | undefined) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...boeKey(tenant), 'draft', billId],
    queryFn: async () => apiData<BillOfEntryDraft>(await api.get(`/accounting/bills-of-entry/from-bill/${billId}`)),
    enabled: Boolean(billId),
    retry: false,
  });
}

function useBoeMutation<I, O>(fn: (input: I) => Promise<O>) {
  const qc = useQueryClient();
  // The books, GST returns and supplier bills all show bills of entry: an import bill's page lists those recorded on it.
  return useMutation({
    mutationFn: fn,
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: accountingKeys.all }), qc.invalidateQueries({ queryKey: ['supplier-bills'] })]),
  });
}

export const useCreateBillOfEntry = () => useBoeMutation(async (input: CreateBillOfEntryInput) => apiData<BillOfEntryDetail>(await api.post('/accounting/bills-of-entry', input)));
export const useVoidBillOfEntry = () =>
  useBoeMutation(async ({ id, reason }: { id: string; reason: string }) => apiData<BillOfEntryDetail>(await api.post(`/accounting/bills-of-entry/${id}/void`, { reason })));
