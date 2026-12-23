import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from './use-accounting-status';
import { apiData } from '@/lib/api-data';
import { patchIn, useOptimisticMutation } from '@/lib/optimistic';

export type StatementRun = { id: string; periodFrom: string; periodTo: string; sent: number; skipped: number; failed: number; createdAt: string };
export type StatementRunDetail = StatementRun & {
  items: { id: string; customerId: string; customerName: string; closingBalance: string; recipient: string | null; status: 'SENT' | 'SKIPPED' | 'FAILED'; detail: string | null }[];
};
export type PaymentRequest = {
  id: string;
  invoiceId: string;
  invoiceNumber: string;
  customerName: string;
  amount: string;
  invoiceOpen: string;
  recipient: string;
  message: string | null;
  status: 'OPEN' | 'PAID' | 'CANCELLED';
  sentAt: string;
};

export type LateFeePreviewRow = {
  invoiceId: string;
  invoiceNumber: string;
  customerName: string;
  dueDate: string | null;
  open: string;
  daysOverdue: number;
  lastChargedOn: string | null;
  eligible: boolean;
  reason: string | null;
  fee: string;
};
export type LateFeePreview = { today: string; settings: { fixed: string; annualPercent: string; graceDays: number; gstRate: string }; rows: LateFeePreviewRow[] };
export type LateFeeCharge = {
  id: string;
  invoiceId: string;
  invoiceNumber: string;
  customerName: string;
  debitNoteId: string;
  debitNoteNumber: string;
  debitNoteStatus: string;
  chargedOn: string;
  daysOverdue: number;
  openAmount: string;
  fee: string;
  total: string;
};
export type LateFeeOutcome = {
  charged: number;
  skipped: number;
  failed: number;
  results: { invoiceId: string; invoiceNumber: string | null; status: 'CHARGED' | 'SKIPPED' | 'FAILED'; detail: string | null; debitNoteNumber?: string; fee?: string; total?: string }[];
};

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);
const keys = {
  runs: (tenant: string) => [...accountingKeys.all, 'statement-runs', tenant] as const,
  run: (tenant: string, id: string) => [...accountingKeys.all, 'statement-runs', tenant, id] as const,
  requests: (tenant: string) => [...accountingKeys.all, 'payment-requests', tenant] as const,
  lateFeePreview: (tenant: string) => [...accountingKeys.all, 'late-fees', 'preview', tenant] as const,
  lateFees: (tenant: string) => [...accountingKeys.all, 'late-fees', tenant] as const,
};

function useTenant() {
  return useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
}

export function useStatementRuns() {
  const tenant = useTenant();
  return useQuery({ queryKey: keys.runs(tenant), queryFn: async () => unwrap<StatementRun[]>(await api.get('/accounting/statement-runs')) });
}

export function useStatementRun(id: string | null) {
  const tenant = useTenant();
  return useQuery({ queryKey: keys.run(tenant, id ?? ''), queryFn: async () => unwrap<StatementRunDetail>(await api.get(`/accounting/statement-runs/${id}`)), enabled: Boolean(id) });
}

export function useRunStatements() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { from?: string; to?: string; includeZero?: boolean }) => unwrap<StatementRunDetail>(await api.post('/accounting/statement-runs', input)),
    onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }),
  });
}

export function usePaymentRequests() {
  const tenant = useTenant();
  return useQuery({ queryKey: keys.requests(tenant), queryFn: async () => unwrap<PaymentRequest[]>(await api.get('/accounting/payment-requests')) });
}

export function useRequestPayment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { invoiceId: string; amount?: number; recipient?: string; message?: string }) => unwrap<PaymentRequest>(await api.post('/accounting/payment-requests', input)),
    onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }),
  });
}

export function useCancelPaymentRequest() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (id: string) => unwrap<PaymentRequest>(await api.post(`/accounting/payment-requests/${id}/cancel`, {})),
    optimistic: (id) => patchIn(accountingKeys.all, id, { status: 'CANCELLED' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }),
  });
}

/** Download a customer's statement PDF through the API client (it carries the session). */
export async function downloadStatementPdf(customerId: string, from?: string, to?: string) {
  const res = await api.get(`/accounting/statements/${customerId}/pdf`, { params: { from: from || undefined, to: to || undefined }, responseType: 'blob' });
  const url = URL.createObjectURL(res.data as Blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `statement-${to || 'today'}.pdf`;
  a.click();
  URL.revokeObjectURL(url);
}

export function useLateFeePreview() {
  const tenant = useTenant();
  return useQuery({ queryKey: keys.lateFeePreview(tenant), queryFn: async () => unwrap<LateFeePreview>(await api.get('/accounting/late-fees/preview')) });
}

export function useLateFees() {
  const tenant = useTenant();
  return useQuery({ queryKey: keys.lateFees(tenant), queryFn: async () => unwrap<LateFeeCharge[]>(await api.get('/accounting/late-fees')) });
}

export function useChargeLateFees() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (invoiceIds: string[]) => unwrap<LateFeeOutcome>(await api.post('/accounting/late-fees', { invoiceIds })),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: accountingKeys.all });
      void qc.invalidateQueries({ queryKey: ['invoices'] });
    },
  });
}
