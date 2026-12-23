import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { apiData } from '@/lib/api-data';
import { mergeIn, patchIn, patchRow, useOptimisticMutation, within } from '@/lib/optimistic';

export type BooksStatus = 'NOT_SET_UP' | 'SETTING_UP' | 'ACTIVE';

/** Where a company's books stand (GET /accounting/status). */
export type AccountingStatus = {
  books: BooksStatus;
  baseCurrency: string;
  timeZone: string;
  fiscalYearStartMonth: number;
  currentFiscalYear: { label: string; start: string; end: string };
  chartTemplate: string | null;
  /** Journal entries totalling at least this need someone else's approval; null means none do. */
  journalApprovalThreshold: string | null;
  /** Payment entries of at least this need approval by someone else; null means none do. */
  paymentApprovalThreshold: string | null;
  defaultCustomerTermsId: string | null;
  defaultSupplierTermsId: string | null;
  /** A bill from a goods receipt may come to at most this % more than the receipt. */
  overBillingPercent: string;
  agingBuckets?: number[];
  /** Late fee: fixed charge, yearly interest %, grace days after the due date, GST %. */
  lateFee?: { fixed: string; annualPercent: string; graceDays: number; gstRate: string };
  /** The first day the books cover, once they are active. */
  booksStartDate: string | null;
  pan: string | null;
  /** The company's TAN, for TDS challans and Form 26Q (slice 9.5). */
  tan?: string | null;
  counts: { accounts: number; fiscalYears: number; costCenters: number };
};

export type GlAccount = {
  id: string;
  code: string;
  name: string;
  parentId: string | null;
  rootType: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'INCOME' | 'EXPENSE';
  accountType: string | null;
  isGroup: boolean;
  isFrozen: boolean;
  isActive: boolean;
  templateKey: string | null;
  /** Merged into this account (8.2c). */
  mergedIntoId?: string | null;
};

export type AccountingPeriod = { id: string; periodNumber: number; name: string; startDate: string; endDate: string; status: 'OPEN' | 'LOCKED' | 'CLOSED' };
/** A fiscal year's latest closing (6.3): netProfit is positive for a profit. */
export type FiscalYearClosing = {
  id: string;
  sequence: number;
  status: 'POSTED' | 'REVERSED';
  netProfit: string;
  closedAt: string;
  reopenedAt: string | null;
  reopenReason: string | null;
  closingAccount: { code: string; name: string };
};
export type FiscalYear = { id: string; label: string; startDate: string; endDate: string; isClosed: boolean; periods: AccountingPeriod[]; closings?: FiscalYearClosing[] };

export const accountingKeys = {
  all: ['accounting'] as const,
  status: (tenant: string) => [...accountingKeys.all, 'status', tenant] as const,
  accounts: (tenant: string) => [...accountingKeys.all, 'accounts', tenant] as const,
  fiscalYears: (tenant: string) => [...accountingKeys.all, 'fiscal-years', tenant] as const,
  readiness: (tenant: string) => [...accountingKeys.all, 'readiness', tenant] as const,
};

export type OpeningGap = { key: 'STOCK' | 'RECEIVABLES' | 'PAYABLES' | 'RECEIVED_NOT_BILLED' | 'CASH_AND_BANK'; expected: string | null; inBooks: string | null };
export type ReadinessCheck = { key: string; severity: 'BLOCKER' | 'WARNING'; ok: boolean; title: string; detail: string; gaps?: OpeningGap[] };
export type Readiness = { books: 'SETTING_UP' | 'ACTIVE'; canActivate: boolean; checks: ReadinessCheck[] };

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);

function useTenant() {
  return useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
}

export function useAccountingStatus(enabled = true) {
  const tenant = useTenant();
  return useQuery({
    queryKey: accountingKeys.status(tenant),
    enabled,
    queryFn: async () => unwrap<AccountingStatus>(await api.get('/accounting/status')),
  });
}

export function useGlAccounts(enabled = true) {
  const tenant = useTenant();
  return useQuery({
    queryKey: accountingKeys.accounts(tenant),
    queryFn: async () => unwrap<GlAccount[]>(await api.get('/accounting/accounts')),
    enabled,
  });
}

export function useFiscalYears(enabled = true) {
  const tenant = useTenant();
  return useQuery({
    queryKey: accountingKeys.fiscalYears(tenant),
    queryFn: async () => unwrap<FiscalYear[]>(await api.get('/accounting/fiscal-years')),
    enabled,
  });
}

export function useSetUpBooks() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => unwrap<{ accounts: number; fiscalYear: string; costCenters: number }>(await api.post('/accounting/setup', {})),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: accountingKeys.all }),
  });
}

export function useCreateFiscalYear() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => unwrap<FiscalYear>(await api.post('/accounting/fiscal-years', {})),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: accountingKeys.all }),
  });
}

export function useSetPeriodStatus() {
  const queryClient = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (args: { periodId: string; status: 'OPEN' | 'LOCKED' }) =>
      unwrap<AccountingPeriod>(await api.patch(`/accounting/periods/${args.periodId}`, { status: args.status })),
    optimistic: ({ periodId, status }) => [{ key: [...accountingKeys.all, 'fiscal-years'], update: within('periods', patchRow(periodId, { status })) }],
    onSuccess: () => queryClient.invalidateQueries({ queryKey: accountingKeys.all }),
  });
}

/** What the books must pass before activation (GET /accounting/readiness). */
export function useBooksReadiness(enabled = true) {
  const tenant = useTenant();
  return useQuery({
    queryKey: accountingKeys.readiness(tenant),
    queryFn: async () => unwrap<Readiness>(await api.get('/accounting/readiness')),
    enabled,
  });
}

export function useActivateBooks() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => unwrap<{ status: 'ACTIVE'; booksStartDate: string }>(await api.post('/accounting/activate', {})),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: accountingKeys.all }),
  });
}

export function useUpdateBooksSettings() {
  const queryClient = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (input: {
      pan?: string | null;
      tan?: string | null;
      journalApprovalThreshold?: number | null;
      paymentApprovalThreshold?: number | null;
      defaultCustomerTermsId?: string | null;
      defaultSupplierTermsId?: string | null;
      overBillingPercent?: number;
      lateFeeFixed?: number;
      lateFeeAnnualPercent?: number;
      lateFeeGraceDays?: number;
      lateFeeGstRate?: number;
      staleRateDays?: number;
      allowStaleRates?: boolean;
    }) =>
      unwrap<unknown>(await api.patch('/accounting/settings', input)),
    optimistic: (input) => mergeIn([...accountingKeys.all, 'status'], input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: accountingKeys.all }),
  });
}

export function useCreateGlAccount() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { parentId: string; code: string; name: string; accountType?: string }) => unwrap<GlAccount>(await api.post('/accounting/accounts', input)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: accountingKeys.all }),
  });
}

/** Rename, recode, freeze or deactivate an account (PATCH /accounting/accounts/:id). */
export function useUpdateGlAccount() {
  const queryClient = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async ({ id, ...input }: { id: string; code?: string; name?: string; accountType?: string; isFrozen?: boolean; isActive?: boolean }) =>
      unwrap<GlAccount>(await api.patch(`/accounting/accounts/${id}`, input)),
    optimistic: ({ id, ...input }) => patchIn(accountingKeys.all, id, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: accountingKeys.all }),
  });
}

export type LedgerHealthCheck = {
  key: string;
  title: string;
  ok: boolean;
  detail: string;
  differences: { label: string; ledger: string; documents: string; difference: string }[];
};
export type LedgerHealthRun = { id: string; status: 'OK' | 'ISSUES'; trigger: 'SCHEDULED' | 'MANUAL'; ranAt: string; checks: LedgerHealthCheck[] };

/** Recent ledger health runs, newest first (GET /accounting/health). */
export function useLedgerHealth(enabled = true) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'health', tenant],
    queryFn: async () => unwrap<LedgerHealthRun[]>(await api.get('/accounting/health')),
    enabled,
  });
}

export function useRunLedgerHealth() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => unwrap<LedgerHealthRun>(await api.post('/accounting/health/run', {})),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: accountingKeys.all }),
  });
}

/** The next free numeric code under a group: one more than its highest child's, or the group's code + 1. */
export function nextChildCode(accounts: GlAccount[], parent: GlAccount): string {
  const codes = accounts.filter((a) => a.parentId === parent.id).map((a) => Number(a.code)).filter(Number.isFinite);
  const taken = new Set(accounts.map((a) => a.code));
  let next = (codes.length ? Math.max(...codes) : Number(parent.code)) + 1;
  while (taken.has(String(next))) next++;
  return String(next);
}

/** The chart as a depth-first list (each account followed by its children, in code order) with its depth. */
export function chartTree(accounts: GlAccount[]): { account: GlAccount; depth: number }[] {
  const children = new Map<string | null, GlAccount[]>();
  for (const account of accounts) {
    const list = children.get(account.parentId) ?? [];
    list.push(account);
    children.set(account.parentId, list);
  }
  for (const list of children.values()) list.sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  const out: { account: GlAccount; depth: number }[] = [];
  const visit = (parentId: string | null, depth: number) => {
    for (const account of children.get(parentId) ?? []) {
      out.push({ account, depth });
      visit(account.id, depth + 1);
    }
  };
  visit(null, 0);
  return out;
}
