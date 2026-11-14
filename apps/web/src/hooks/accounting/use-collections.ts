import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from './use-accounting-status';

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

const unwrap = <T,>(res: { data?: unknown }) => ((res.data as { data?: T })?.data ?? res.data) as T;
const keys = {
  runs: (tenant: string) => [...accountingKeys.all, 'statement-runs', tenant] as const,
  run: (tenant: string, id: string) => [...accountingKeys.all, 'statement-runs', tenant, id] as const,
  requests: (tenant: string) => [...accountingKeys.all, 'payment-requests', tenant] as const,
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
  return useMutation({
    mutationFn: async (id: string) => unwrap<PaymentRequest>(await api.post(`/accounting/payment-requests/${id}/cancel`, {})),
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
