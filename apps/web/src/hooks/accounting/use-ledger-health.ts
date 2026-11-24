import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys, type LedgerHealthRun } from './use-accounting-status';
import { apiData } from '@/lib/api-data';

/** The ledger health monitor (accounting roadmap 8.2a). */
export type MissingVoucher = { documentType: string; documentId: string; number: string; date: string; amount: string };

export const DOCUMENT_LABEL: Record<string, string> = {
  INVOICE: 'Invoice',
  PAYMENT_RECEIPT: 'Receipt',
  SUPPLIER_BILL: 'Supplier bill',
  SUPPLIER_PAYMENT: 'Supplier payment',
  CREDIT_NOTE: 'Credit note',
  GOODS_RECEIPT: 'Goods receipt',
};

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);
const useTenant = () => useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');

/** Up to `take` runs, newest first. */
export function useLedgerHealthHistory(take: number) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'health-history', tenant, take],
    queryFn: async () => unwrap<(LedgerHealthRun & { ranBy: string | null })[]>(await api.get('/accounting/health', { params: { take } })),
  });
}

/** Posted documents dated in the books that have no voucher, as of now. */
export function useMissingVouchers() {
  const tenant = useTenant();
  return useQuery({ queryKey: [...accountingKeys.all, 'missing-vouchers', tenant], queryFn: async () => unwrap<MissingVoucher[]>(await api.get('/accounting/health/missing-vouchers')) });
}

export async function downloadHealthCsv(runId: string, filename: string) {
  const res = await api.get(`/accounting/health/${runId}/csv`, { responseType: 'blob' });
  const url = URL.createObjectURL(res.data as Blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Reposting (8.2b). */
export type RepostType = 'INVOICE' | 'PAYMENT_RECEIPT' | 'SUPPLIER_BILL' | 'SUPPLIER_PAYMENT' | 'CREDIT_NOTE';
export const REPOST_TYPES = Object.keys(DOCUMENT_LABEL).filter((t) => t !== 'GOODS_RECEIPT') as RepostType[];
export type RepostLine = { account: { id: string; code: string; name: string }; shop: string | null; party: string | null; debit: string; credit: string };
export type RepostPreview = {
  document: { type: RepostType; id: string; number: string; date: string; description: string };
  kind: 'POSTED_MISSING' | 'REPOSTED';
  current: RepostLine[];
  proposed: RepostLine[];
  canRepost: boolean;
  problem: string | null;
};
export type RepostRecord = { id: string; kind: 'POSTED_MISSING' | 'REPOSTED'; documentType: RepostType; documentId: string; documentNumber: string; documentDate: string; reason: string; at: string };
export type RepostTarget = { documentType: RepostType; documentId?: string; number?: string };

export function useRepostPreview(target: RepostTarget | null) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'repost-preview', tenant, target?.documentType ?? '', target?.documentId ?? '', target?.number ?? ''],
    queryFn: async () => unwrap<RepostPreview>(await api.get('/accounting/reposts/preview', { params: target })),
    enabled: Boolean(target),
    retry: false,
  });
}

export function useRepostHistory() {
  const tenant = useTenant();
  return useQuery({ queryKey: [...accountingKeys.all, 'reposts', tenant], queryFn: async () => unwrap<RepostRecord[]>(await api.get('/accounting/reposts')) });
}

export function useRepost() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: RepostTarget & { reason: string }) => unwrap<RepostRecord & { voucherId: string }>(await api.post('/accounting/reposts', input)),
    onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }),
  });
}

/** How many checks of a run found differences. */
export const issuesOf = (run: Pick<LedgerHealthRun, 'checks'>) => run.checks.filter((c) => !c.ok).length;

/** B3.6: stock revalued after an earlier-dated movement. */
export type StockRepost = {
  id: string;
  shop: { id: string; shopName: string };
  product: { id: string; productCode: string; description: string };
  fromDate: string;
  status: 'PENDING' | 'DONE' | 'FAILED';
  difference: string | null;
  error: string | null;
  processedAt: string | null;
  createdAt: string;
};

export function useStockReposts() {
  const tenant = useTenant();
  return useQuery({ queryKey: [...accountingKeys.all, 'stock-reposts', tenant], queryFn: async () => unwrap<StockRepost[]>(await api.get('/stock-reposts')) });
}

export function useRunStockReposts() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => unwrap<{ done: number; failed: number; revalued: number }>(await api.post('/stock-reposts/run')),
    onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }),
  });
}

export function useRetryStockRepost() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => unwrap<{ id: string; retried: boolean }>(await api.post(`/stock-reposts/${id}/retry`)),
    onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }),
  });
}
