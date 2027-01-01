import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from './use-accounting-status';
import { apiData } from '@/lib/api-data';

export type AgingSide = 'RECEIVABLE' | 'PAYABLE';
export type AgingBasis = 'DUE_DATE' | 'POSTING_DATE';
export type AgingDocument = { id: string; number: string; kind: string; documentDate: string; dueDate: string | null; days: number; bucket: number; total: string; open: string };
export type AgingRow = { partyId: string; partyName: string; buckets: string[]; total: string; unallocated: string; net: string; documents?: AgingDocument[] };
export type Aging = { side: AgingSide; basis: AgingBasis; asOf: string; columns: string[]; rows: AgingRow[]; totals: { buckets: string[]; total: string; unallocated: string; net: string } };
export type PartySummary = {
  side: AgingSide;
  from: string;
  to: string;
  rows: { partyId: string; partyName: string; opening: string; charged: string; settled: string; closing: string }[];
  totals: { opening: string; charged: string; settled: string; closing: string };
};
export type PartyLedger = {
  partyType: 'CUSTOMER' | 'SUPPLIER';
  partyId: string;
  partyName: string;
  from: string;
  to: string;
  openingBalance: string;
  lines: { entryId: string; voucherId?: string; sourceId: string; postingDate: string; reference: string | null; sourceType: string; description: string | null; debit: string; credit: string; balance: string }[];
  totals: { debit: string; credit: string };
  closingBalance: string;
  truncated: boolean;
};

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);
const clean = (params: Record<string, string | boolean | undefined>) => Object.fromEntries(Object.entries(params).filter(([, v]) => v !== '' && v !== undefined));

function useTenant() {
  return useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
}

export function useAging(filters: { side: AgingSide; basis: AgingBasis; buckets?: string; detail?: boolean }) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'aging', tenant, filters],
    queryFn: async () => unwrap<Aging>(await api.get('/accounting/reports/aging', { params: clean({ ...filters, detail: filters.detail ? 'true' : undefined }) })),
  });
}

export function usePartySummary(filters: { side: AgingSide; from: string; to: string }) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'party-summary', tenant, filters],
    queryFn: async () => unwrap<PartySummary>(await api.get('/accounting/reports/party-summary', { params: clean(filters) })),
  });
}

export function usePartyLedger(filters: { partyType: 'CUSTOMER' | 'SUPPLIER'; partyId: string; from: string; to: string }) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'party-ledger', tenant, filters],
    queryFn: async () => unwrap<PartyLedger>(await api.get('/accounting/reports/party-ledger', { params: clean(filters) })),
    enabled: Boolean(filters.partyId),
  });
}

/** Where a ledger line came from, in words. */
export const SOURCE_LABEL: Record<string, string> = {
  INVOICE: 'Invoice',
  PAYMENT_RECEIPT: 'Receipt',
  CREDIT_NOTE: 'Credit note',
  CUSTOMER_REFUND: 'Money back to customer',
  POS_SALE: 'POS sale',
  SUPPLIER_BILL: 'Supplier bill',
  SUPPLIER_PAYMENT: 'Supplier payment',
  SUPPLIER_RETURN: 'Supplier return',
  PAYMENT_ENTRY: 'Payment entry',
  JOURNAL_ENTRY: 'Journal entry',
};
