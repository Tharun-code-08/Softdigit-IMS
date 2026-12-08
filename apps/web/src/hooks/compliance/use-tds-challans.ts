import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from '../accounting/use-accounting-status';

/** TDS challans and Form 26Q (accounting roadmap 2, slice 9.5). */

type Money = string | number;
type Ref = { id: string; code: string; name: string };

export type TdsChallanStatus = 'POSTED' | 'VOID';

export type TdsChallan = {
  id: string;
  shopId: string;
  sectionId: string;
  minorHead: string;
  assessmentYear: string;
  bsrCode: string;
  challanSerial: string;
  depositDate: string;
  tds: Money;
  surcharge: Money;
  cess: Money;
  interest: Money;
  fee: Money;
  other: Money;
  total: Money;
  /** The quarter whose return it is for, while it pays no deduction (interest or a late fee alone). */
  quarter?: number | null;
  status: TdsChallanStatus;
  voidReason: string | null;
  remarks: string | null;
  section: { id: string; code: string; name: string };
  shop?: { id: string; shopName: string };
  /** The TDS matched to deductions, and what is not. */
  allocated: string;
  unallocated: string;
  deductions?: number;
};

/** A deduction (a bill's or an advance's TDS) a challan paid, or can pay. */
export type TdsDeduction = {
  documentType: 'BILL' | 'ADVANCE';
  documentId: string;
  documentNumber: string;
  reference: string | null;
  date: string;
  supplierId: string;
  supplierName: string;
  amount: string;
  tds: string;
  dueDate: string;
};

export type TdsChallanDetail = TdsChallan & {
  bankAccount: Ref | null;
  payableAccount: Ref | null;
  expenseAccount: Ref | null;
  allocations: (TdsDeduction & { id: string; late: boolean })[];
  /** Interest for late deposit on the deductions it paid (1.5% a month), as worked out here. */
  interestDue: string;
  vouchers: { id: string; reference: string | null; sourceEvent: string; postingDate: string }[];
};

export type CreateTdsChallanInput = {
  shopId: string;
  sectionId: string;
  minorHead?: string;
  assessmentYear: string;
  bsrCode: string;
  challanSerial: string;
  depositDate: string;
  tds: number;
  surcharge?: number;
  cess?: number;
  interest?: number;
  fee?: number;
  other?: number;
  bankAccountId?: string;
  expenseAccountId?: string;
  remarks?: string;
  /** Needed when it pays no TDS: the quarter of the assessment year's financial year whose return it is for. */
  quarter?: number;
  supplierBillIds?: string[];
  paymentEntryIds?: string[];
};

export type Form26qDeductee = {
  documentType: 'BILL' | 'ADVANCE';
  documentId: string;
  documentNumber: string;
  supplierId: string;
  supplierName: string;
  pan: string | null;
  sectionCode: string;
  date: string;
  amount: string;
  rate: string;
  tds: string;
  deposited: string;
  reason: 'A' | 'C' | null;
  certificateNumber: string | null;
  challan: { id: string; bsrCode: string; challanSerial: string; depositDate: string } | null;
};

export type Form26qChallan = {
  id: string;
  bsrCode: string;
  challanSerial: string;
  depositDate: string;
  assessmentYear?: string;
  quarter?: number | null;
  sectionCode: string;
  minorHead: string;
  tds: string;
  surcharge: string;
  cess: string;
  interest: string;
  fee: string;
  other: string;
  total: string;
  allocated: string;
  unallocated: string;
  deductions: number;
  interestDue: string;
};

export type Form16aRow = {
  supplierId: string;
  supplierName: string;
  pan: string | null;
  tds: string;
  certificate: { id: string; certificateNumber: string; issuedOn: string; sentOn: string | null; remarks: string | null } | null;
};

export type Form26q = {
  fiscalYear: string;
  quarter: number;
  assessmentYear: string;
  period: { from: string; to: string };
  dueDate: string;
  form16aDueDate: string;
  deductor: { name: string; address: string | null; tan: string | null; pan: string | null };
  challans: Form26qChallan[];
  deductees: Form26qDeductee[];
  totals: { deductions: number; amount: string; tds: string; deposited: string };
  form16a: Form16aRow[];
  warnings: string[];
};

export type Form16aInput = { supplierId: string; fiscalYear: string; quarter: number; certificateNumber: string; issuedOn: string; sentOn?: string | null; remarks?: string };

function useKeys() {
  const tenant = useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
  // Under the TDS keys, so the computation report refreshes with them.
  const all = [...accountingKeys.all, 'tds', tenant] as const;
  return { all, challans: [...all, 'challans'] as const };
}

export function useTdsChallans(query: { status?: TdsChallanStatus } = {}) {
  const { challans } = useKeys();
  return useQuery({ queryKey: [...challans, 'list', query], queryFn: async () => apiData<TdsChallan[]>(await api.get('/accounting/tds/challans', { params: query })) });
}

export function useTdsChallan(id: string | null) {
  const { challans } = useKeys();
  return useQuery({ queryKey: [...challans, 'detail', id], queryFn: async () => apiData<TdsChallanDetail>(await api.get(`/accounting/tds/challans/${id}`)), enabled: Boolean(id) });
}

/**
 * The deductions under a section no challan has paid, up to a day (the challan's date), and in the financial year of an
 * assessment year (the challan's: it pays only that year's TDS).
 */
export function useUnpaidTdsDeductions(sectionId: string | null, to?: string, assessmentYear?: string) {
  const { challans } = useKeys();
  return useQuery({
    queryKey: [...challans, 'deductions', sectionId, to ?? null, assessmentYear ?? null],
    queryFn: async () => apiData<TdsDeduction[]>(await api.get('/accounting/tds/challans/deductions', { params: { sectionId, ...(to ? { to } : {}), ...(assessmentYear ? { assessmentYear } : {}) } })),
    enabled: Boolean(sectionId),
  });
}

function useTdsMutation<I, O>(fn: (input: I) => Promise<O>) {
  const qc = useQueryClient();
  // A challan posts to the ledger and guards the bills it paid: the books (TDS's keys among them) and supplier bills
  // refresh.
  return useMutation({
    mutationFn: fn,
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: accountingKeys.all }), qc.invalidateQueries({ queryKey: ['supplier-bills'] })]),
  });
}

export const useCreateTdsChallan = () => useTdsMutation(async (input: CreateTdsChallanInput) => apiData<TdsChallanDetail>(await api.post('/accounting/tds/challans', input)));
export const useVoidTdsChallan = () =>
  useTdsMutation(async ({ id, reason }: { id: string; reason: string }) => apiData<TdsChallanDetail>(await api.post(`/accounting/tds/challans/${id}/void`, { reason })));
export const useAllocateTdsChallan = () =>
  useTdsMutation(async ({ id, supplierBillIds, paymentEntryIds }: { id: string; supplierBillIds: string[]; paymentEntryIds: string[] }) =>
    apiData<TdsChallanDetail>(await api.post(`/accounting/tds/challans/${id}/allocations`, { supplierBillIds, paymentEntryIds })),
  );
export const useDeallocateTdsChallan = () =>
  useTdsMutation(async ({ id, allocationId }: { id: string; allocationId: string }) => apiData<TdsChallanDetail>(await api.delete(`/accounting/tds/challans/${id}/allocations/${allocationId}`)));

export function useForm26q(fiscalYear: string, quarter: number) {
  const { all } = useKeys();
  return useQuery({ queryKey: [...all, '26q', fiscalYear, quarter], queryFn: async () => apiData<Form26q>(await api.get('/accounting/tds/26q', { params: { fiscalYear, quarter } })) });
}

export const useRecordForm16a = () => useTdsMutation(async (input: Form16aInput) => apiData<unknown>(await api.put('/accounting/tds/16a', input)));
export const useRemoveForm16a = () => useTdsMutation(async (id: string) => apiData<unknown>(await api.delete(`/accounting/tds/16a/${id}`)));

/** Downloads a quarter's Form 26Q deductions as CSV. */
export async function downloadForm26qCsv(fiscalYear: string, quarter: number) {
  const res = await api.get('/accounting/tds/26q/csv', { params: { fiscalYear, quarter }, responseType: 'blob' });
  const url = URL.createObjectURL(res.data as Blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `form-26q-${fiscalYear}-q${quarter}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

// ------------------------------------------------------------------------------------------------- years and quarters

/** The financial year (April to March) a day is in, as 2026-27. */
export function fiscalYearOf(date: string): string {
  const [y, m] = date.split('-').map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** The assessment year of a financial year's TDS: the next one. */
export function assessmentYearOf(fiscalYear: string): string {
  const start = Number(fiscalYear.slice(0, 4)) + 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** An assessment year as challans write it: 2027-28, the second year the first's next. */
export function isAssessmentYear(value: string): boolean {
  const match = /^(\d{4})-(\d{2})$/.exec(value);
  return Boolean(match) && (Number(match![1]) + 1) % 100 === Number(match![2]);
}

/** The financial year an assessment year is for: the one before it (2026-27 for 2027-28). */
export function fiscalYearOfAssessmentYear(assessmentYear: string): string {
  const start = Number(assessmentYear.slice(0, 4)) - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** The quarter of the financial year a day is in: 1 April to June … 4 January to March. */
export function quarterOf(date: string): 1 | 2 | 3 | 4 {
  return ([4, 4, 4, 1, 1, 1, 2, 2, 2, 3, 3, 3] as const)[Number(date.slice(5, 7)) - 1];
}

export const QUARTER_LABEL: Record<number, string> = { 1: 'Q1 · April to June', 2: 'Q2 · July to September', 3: 'Q3 · October to December', 4: 'Q4 · January to March' };
