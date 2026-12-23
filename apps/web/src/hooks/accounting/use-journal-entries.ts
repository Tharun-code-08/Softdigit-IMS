import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys, type GlAccount } from './use-accounting-status';
import { apiData } from '@/lib/api-data';
import { formatAmountRegional } from '@/lib/format-money';
import { type AppliedDimension, type DimensionFilter, dimensionParams } from './use-dimensions';
import { removeIn, useOptimisticMutation } from '@/lib/optimistic';

export type JournalEntryStatus = 'DRAFT' | 'PENDING_APPROVAL' | 'POSTED' | 'CANCELLED';
export type JournalEntryType = 'JOURNAL' | 'CONTRA' | 'OPENING' | 'BANK' | 'CASH' | 'CREDIT_NOTE' | 'DEBIT_NOTE' | 'DEPRECIATION' | 'WRITE_OFF';
export type PartyType = 'CUSTOMER' | 'SUPPLIER';

export type JournalEntryItem = {
  id: string;
  lineNo: number;
  accountId: string;
  shopId: string | null;
  costCenterId: string | null;
  partyType: PartyType | null;
  partyId: string | null;
  debit: string;
  credit: string;
  remarks: string | null;
  /** Accounting dimensions: { dimensionId: valueId }. */
  dimensions?: Record<string, string>;
};

export type JournalEntry = {
  id: string;
  entryNumber: string;
  entryType: JournalEntryType;
  postingDate: string;
  reference: string | null;
  remarks: string | null;
  status: JournalEntryStatus;
  totalDebit: string;
  totalCredit: string;
  voucherId: string | null;
  reversalVoucherId: string | null;
  approvalId: string | null;
  approverId: string | null;
  rejectionReason: string | null;
  cancelReason: string | null;
  createdAt: string;
  items?: JournalEntryItem[];
};

export type JournalLineInput = {
  accountId: string;
  debit?: number;
  credit?: number;
  shopId?: string;
  costCenterId?: string;
  partyType?: PartyType;
  partyId?: string;
  remarks?: string;
  dimensions?: Record<string, string>;
};

export type SaveJournalEntryInput = {
  entryType?: JournalEntryType;
  postingDate?: string;
  reference?: string;
  remarks?: string;
  lines: JournalLineInput[];
};

export type Approver = { id: string; name: string; email: string; role: string };

export type TrialBalanceRow = {
  accountId: string;
  code: string;
  name: string;
  rootType: string;
  accountType: string | null;
  parentId: string | null;
  opening: { debit: string; credit: string };
  period: { debit: string; credit: string };
  closing: { debit: string; credit: string };
};
export type TrialBalance = {
  from: string;
  to: string;
  /** Only lines with this dimension value; such a trial balance need not balance. */
  dimension?: AppliedDimension | null;
  rows: TrialBalanceRow[];
  totals: { opening: { debit: string; credit: string }; period: { debit: string; credit: string }; closing: { debit: string; credit: string } };
  balanced: boolean;
};

export type GeneralLedgerLine = {
  entryId: string;
  voucherId: string;
  /** The document that posted the line, opened with documentPath(sourceType, sourceId). */
  sourceId: string;
  postingDate: string;
  reference: string | null;
  sourceType: string;
  voucherType: string;
  description: string | null;
  remarks: string | null;
  debit: string;
  credit: string;
  balance: string;
  dimensions?: { dimensionId: string; valueId: string; code: string; name: string }[];
};
export type GeneralLedger = {
  account: { id: string; code: string; name: string; rootType: string };
  from: string;
  to: string;
  dimension?: AppliedDimension | null;
  openingBalance: string;
  lines: GeneralLedgerLine[];
  totals: { debit: string; credit: string };
  closingBalance: string;
  truncated: boolean;
};

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);
const useTenant = () => useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');

export const journalKeys = {
  all: [...accountingKeys.all, 'journals'] as const,
  detail: (tenant: string, id: string) => [...journalKeys.all, 'detail', tenant, id] as const,
  approvers: (tenant: string) => [...journalKeys.all, 'approvers', tenant] as const,
  trialBalance: (tenant: string, from: string, to: string, filter?: DimensionFilter) =>
    [...accountingKeys.all, 'trial-balance', tenant, from, to, filter?.dimensionId ?? '', filter?.dimensionValue ?? ''] as const,
  generalLedger: (tenant: string, accountId: string, from: string, to: string, filter?: DimensionFilter) =>
    [...accountingKeys.all, 'general-ledger', tenant, accountId, from, to, filter?.dimensionId ?? '', filter?.dimensionValue ?? ''] as const,
};

export type ListPage<T> = { rows: T[]; pagination: { page: number; limit: number; totalCount: number } };

/** One page of journal entries, newest first, searchable by number, remarks and reference. */
export function useJournalEntriesPage(filters: { status?: JournalEntryStatus; page: number; limit: number; q?: string }) {
  const tenant = useTenant();
  const params = { status: filters.status, page: filters.page, limit: filters.limit, q: filters.q || undefined };
  return useQuery({
    queryKey: [...journalKeys.all, 'list', tenant, 'paged', params] as const,
    queryFn: async () => unwrap<ListPage<JournalEntry>>(await api.get('/accounting/journal-entries', { params })),
    placeholderData: keepPreviousData,
  });
}

export function useJournalEntry(id: string | undefined) {
  const tenant = useTenant();
  return useQuery({
    queryKey: journalKeys.detail(tenant, id ?? 'new'),
    queryFn: async () => unwrap<JournalEntry>(await api.get(`/accounting/journal-entries/${id}`)),
    enabled: Boolean(id),
  });
}

export function useJournalApprovers(enabled: boolean) {
  const tenant = useTenant();
  return useQuery({
    queryKey: journalKeys.approvers(tenant),
    queryFn: async () => unwrap<Approver[]>(await api.get('/accounting/journal-entries/approvers')),
    enabled,
  });
}

function useInvalidate() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: accountingKeys.all });
}

export function useSaveJournalEntry() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (args: { id?: string; input: SaveJournalEntryInput }) =>
      unwrap<JournalEntry>(args.id ? await api.put(`/accounting/journal-entries/${args.id}`, args.input) : await api.post('/accounting/journal-entries', args.input)),
    onSuccess: invalidate,
  });
}

export function useSubmitJournalEntry() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (args: { id: string; approverId?: string }) =>
      unwrap<JournalEntry>(await api.post(`/accounting/journal-entries/${args.id}/submit`, args.approverId ? { approverId: args.approverId } : {})),
    onSuccess: invalidate,
  });
}

export function useCancelJournalEntry() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (args: { id: string; reason: string }) => unwrap<JournalEntry>(await api.post(`/accounting/journal-entries/${args.id}/cancel`, { reason: args.reason })),
    onSuccess: invalidate,
  });
}

export function useDeleteJournalEntry() {
  const queryClient = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (id: string) => unwrap<{ deleted: true }>(await api.delete(`/accounting/journal-entries/${id}`)),
    optimistic: (id) => removeIn(journalKeys.all, id),
    // The deleted entry's own page is still open: asking for it again would only get a 404.
    onSuccess: (_, id) => queryClient.invalidateQueries({ queryKey: accountingKeys.all, predicate: (query) => !query.queryKey.includes(id) }),
  });
}

export function useTrialBalance(from: string, to: string, filter?: DimensionFilter) {
  const tenant = useTenant();
  return useQuery({
    queryKey: journalKeys.trialBalance(tenant, from, to, filter),
    queryFn: async () =>
      unwrap<TrialBalance>(await api.get('/accounting/reports/trial-balance', { params: { from: from || undefined, to: to || undefined, ...dimensionParams(filter) } })),
  });
}

export function useGeneralLedger(accountId: string, from: string, to: string, filter?: DimensionFilter) {
  const tenant = useTenant();
  return useQuery({
    queryKey: journalKeys.generalLedger(tenant, accountId, from, to, filter),
    queryFn: async () =>
      unwrap<GeneralLedger>(
        await api.get('/accounting/reports/general-ledger', { params: { accountId, from: from || undefined, to: to || undefined, ...dimensionParams(filter) } }),
      ),
    enabled: Boolean(accountId),
  });
}

/** Indian-grouped money with paisa: 1,23,456.00. Blank for zero when `blankZero`. */
export function formatAmount(value: string | number, blankZero = false): string {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n) || (blankZero && n === 0)) return blankZero ? '' : '0.00';
  return formatAmountRegional(n, { currency: false });
}

/** Mirrors the ledger's rule: income, expense, stock, receivable, payable and tax lines say which shop. */
export function accountNeedsShop(account: Pick<GlAccount, 'rootType' | 'accountType'> | undefined): boolean {
  if (!account) return false;
  return account.rootType === 'INCOME' || account.rootType === 'EXPENSE' || ['STOCK', 'RECEIVABLE', 'PAYABLE', 'TAX'].includes(account.accountType ?? '');
}

/** Receivable lines name a customer, payable lines a supplier. */
export function accountParty(account: Pick<GlAccount, 'accountType'> | undefined): PartyType | null {
  if (account?.accountType === 'RECEIVABLE') return 'CUSTOMER';
  if (account?.accountType === 'PAYABLE') return 'SUPPLIER';
  return null;
}

/** Totals of draft lines in paise (integers), so 0.1 + 0.2 never shows as unbalanced. */
export function lineTotals(lines: { debit?: number | string; credit?: number | string }[]) {
  const paise = (v: number | string | undefined) => Math.round(Number(v || 0) * 100);
  const debit = lines.reduce((sum, line) => sum + paise(line.debit), 0);
  const credit = lines.reduce((sum, line) => sum + paise(line.credit), 0);
  return { debit: debit / 100, credit: credit / 100, difference: (debit - credit) / 100, balanced: debit === credit && debit > 0 };
}
