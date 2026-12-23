import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from './use-accounting-status';
import { apiData } from '@/lib/api-data';
import { patchIn, removeIn, useOptimisticMutation, type OptimisticPatch } from '@/lib/optimistic';

export type BankAccountKind = 'CURRENT' | 'SAVINGS' | 'OVERDRAFT' | 'CASH_CREDIT';
export const BANK_ACCOUNT_KINDS: { value: BankAccountKind; label: string }[] = [
  { value: 'CURRENT', label: 'Current' },
  { value: 'SAVINGS', label: 'Savings' },
  { value: 'OVERDRAFT', label: 'Overdraft' },
  { value: 'CASH_CREDIT', label: 'Cash credit' },
];

/** A company bank account: the bank's details for a bank ledger, its book balance and its statements' standing. */
export type BankAccount = {
  id: string;
  glAccountId: string;
  shopId: string | null;
  bankName: string;
  branch: string | null;
  accountHolder: string | null;
  accountNumber: string;
  ifsc: string | null;
  swift: string | null;
  kind: BankAccountKind;
  isDefault: boolean;
  isActive: boolean;
  glAccount: { id: string; code: string; name: string };
  shop: { id: string; shopName: string } | null;
  bookBalance?: string;
  statement?: { lastDate: string | null; lastBalance: string | null; transactions: number; unreconciled: number };
};

export type BankTransaction = {
  id: string;
  txnDate: string;
  valueDate: string | null;
  description: string;
  reference: string | null;
  deposit: string;
  withdrawal: string;
  balance: string | null;
  status: 'UNRECONCILED' | 'RECONCILED' | 'IGNORED';
};

export type StatementImport = {
  id: string;
  fileName: string;
  format: string;
  fromDate: string | null;
  toDate: string | null;
  rowCount: number;
  importedCount: number;
  duplicateCount: number;
  skippedCount: number;
  closingBalance: string | null;
  createdAt: string;
};

/** The statement columns: each field maps to a column of the file (0-based). */
export const STATEMENT_FIELDS = [
  { key: 'date', label: 'Date', required: true },
  { key: 'valueDate', label: 'Value date' },
  { key: 'description', label: 'Description' },
  { key: 'reference', label: 'Reference / cheque' },
  { key: 'deposit', label: 'Deposit (money in)' },
  { key: 'withdrawal', label: 'Withdrawal (money out)' },
  { key: 'amount', label: 'Amount (one column)' },
  { key: 'drCr', label: 'Dr/Cr' },
  { key: 'balance', label: 'Balance' },
] as const;
export type StatementField = (typeof STATEMENT_FIELDS)[number]['key'];
export type StatementMapping = Partial<Record<StatementField, number>>;
export type DateOrder = 'DMY' | 'MDY' | 'YMD';

export type StatementPreview = {
  fileName: string;
  format: string;
  sheets: string[];
  sheet: string;
  headerRow: number;
  headers: string[];
  sample: string[][];
  rowCount: number;
  suggestedMapping: StatementMapping;
  dateOrder: DateOrder;
  trial: { transactions: number; skipped: number; problems: string[]; from: string | null; to: string | null } | null;
};

/** What the bank rules did on a run (5.2b). */
export type RulesOutcome = { journals: number; ignored: number; needsApproval: number; skipped: number; failed: number };

export type StatementImportResult = { import: StatementImport; imported: number; duplicates: number; skipped: number; autoMatched: number; rules: RulesOutcome | null };

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);

function useTenant() {
  return useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
}
const bankKey = (tenant: string) => [...accountingKeys.all, 'banking', tenant] as const;

export function useBankAccounts() {
  const tenant = useTenant();
  return useQuery({ queryKey: bankKey(tenant), queryFn: async () => unwrap<BankAccount[]>(await api.get('/accounting/bank-accounts')) });
}

export function useBankTransactions(accountId: string | null) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...bankKey(tenant), 'transactions', accountId],
    queryFn: async () => unwrap<{ rows: BankTransaction[]; totals: { count: number; deposits: string; withdrawals: string } }>(await api.get(`/accounting/bank-accounts/${accountId}/transactions`)),
    enabled: Boolean(accountId),
  });
}

export function useStatementImports(accountId: string | null) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...bankKey(tenant), 'imports', accountId],
    queryFn: async () => unwrap<StatementImport[]>(await api.get(`/accounting/bank-accounts/${accountId}/statements`)),
    enabled: Boolean(accountId),
  });
}

function useBankMutation<I, O = unknown>(fn: (input: I) => Promise<O>, optimistic?: (input: I) => OptimisticPatch[]) {
  const qc = useQueryClient();
  return useOptimisticMutation({ mutationFn: fn, optimistic, onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }) });
}

export type BankAccountInput = {
  glAccountId?: string;
  bankName: string;
  accountNumber: string;
  ifsc?: string;
  branch?: string;
  accountHolder?: string;
  kind?: BankAccountKind;
  isDefault?: boolean;
};

export const useCreateBankAccount = () => useBankMutation(async (input: BankAccountInput) => unwrap<BankAccount>(await api.post('/accounting/bank-accounts', input)));
export const useUpdateBankAccount = () =>
  useBankMutation(async ({ id, ...input }: { id: string } & Partial<BankAccountInput> & { isActive?: boolean }) => unwrap<BankAccount>(await api.patch(`/accounting/bank-accounts/${id}`, input)), ({ id, ...input }) => patchIn(accountingKeys.all, id, { ...input, isDefault: undefined }));

/** Reads a statement file: its header, the suggested columns, a sample and what importing it would take. */
export function usePreviewStatement() {
  return useMutation({
    mutationFn: async ({ accountId, file, sheet }: { accountId: string; file: File; sheet?: string }) => {
      const form = new FormData();
      form.append('file', file);
      if (sheet) form.append('sheet', sheet);
      return unwrap<StatementPreview>(await api.post(`/accounting/bank-accounts/${accountId}/statements/preview`, form));
    },
  });
}

export const useImportStatement = () =>
  useBankMutation(async ({ accountId, file, sheet, headerRow, mapping, dateOrder }: { accountId: string; file: File; sheet?: string; headerRow: number; mapping: StatementMapping; dateOrder: DateOrder }) => {
    const form = new FormData();
    form.append('file', file);
    if (sheet) form.append('sheet', sheet);
    form.append('headerRow', String(headerRow));
    form.append('mapping', JSON.stringify(mapping));
    form.append('dateOrder', dateOrder);
    return unwrap<StatementImportResult>(await api.post(`/accounting/bank-accounts/${accountId}/statements`, form));
  });

export const useUndoStatementImport = () =>
  useBankMutation(async ({ accountId, importId }: { accountId: string; importId: string }) => unwrap<{ removed: number }>(await api.delete(`/accounting/bank-accounts/${accountId}/statements/${importId}`)));

// ------------------------------------------------------------------ reconciliation (5.2a)

export type BankLineStatus = BankTransaction['status'];
export type BankMatchMethod = 'MANUAL' | 'AUTO' | 'RULE' | 'CLEARED';

/**
 * A posting on the bank ledger: money in (a debit) or out (a credit). `reference` is its voucher's number (receipt,
 * payment or journal); `outsideReference` the cheque or UTR number its document was given.
 */
export type ReconPosting = {
  id: string;
  side: 'IN' | 'OUT';
  amount: string;
  postingDate: string;
  reference: string | null;
  outsideReference: string | null;
  description: string | null;
  sourceType: string;
  sourceId: string;
};

export type ReconMatch = { id: string; method: BankMatchMethod; amount: string; clearedOn: string; posting: ReconPosting };

/** A statement line with what it is matched to and what is left of it. */
export type ReconLine = {
  id: string;
  bankAccountId: string;
  txnDate: string;
  valueDate: string | null;
  description: string;
  reference: string | null;
  side: 'IN' | 'OUT';
  amount: string;
  balance: string | null;
  status: BankLineStatus;
  matched: string;
  remaining: string;
  /** The bank rule that recorded it as a journal or set it aside. */
  rule: { id: string; name: string } | null;
  matches: ReconMatch[];
};

export type ReconSuggestion = ReconPosting & { exact: boolean; referenceHit: boolean };

type StatementLineSummary = { id: string; txnDate: string; description: string; reference: string | null; side: 'IN' | 'OUT'; amount: string };

/** The bank reconciliation statement on a date. */
export type ReconStatement = {
  asOf: string;
  bankAccount: { id: string; bankName: string; accountNumber: string };
  bookBalance: string;
  unclearedDeposits: { total: string; count: number; entries: ReconPosting[] };
  unclearedPayments: { total: string; count: number; entries: ReconPosting[] };
  calculatedBankBalance: string;
  statementBalance: string | null;
  statementDate: string | null;
  bankOnly: { net: string; count: number; lines: StatementLineSummary[] };
  ignored: { net: string; count: number; lines: StatementLineSummary[] };
  difference: string | null;
  unexplained: string | null;
};

export type ClearedPosting = { id: string; clearedOn: string; amount: string; posting: ReconPosting };

const RECON = '/accounting/bank-reconciliation';
const reconKey = (tenant: string) => [...bankKey(tenant), 'reconciliation'] as const;

export function useReconciliationLines(accountId: string | null, status?: BankLineStatus) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...reconKey(tenant), 'lines', accountId, status ?? 'ALL'],
    queryFn: async () => unwrap<ReconLine[]>(await api.get(`${RECON}/accounts/${accountId}/lines`, { params: status ? { status } : {} })),
    enabled: Boolean(accountId),
  });
}

export function useLineSuggestions(lineId: string | null) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...reconKey(tenant), 'suggestions', lineId],
    queryFn: async () => unwrap<ReconSuggestion[]>(await api.get(`${RECON}/lines/${lineId}/suggestions`)),
    enabled: Boolean(lineId),
  });
}

export function useReconciliationStatement(accountId: string | null, asOf?: string) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...reconKey(tenant), 'statement', accountId, asOf ?? 'today'],
    queryFn: async () => unwrap<ReconStatement>(await api.get(`${RECON}/accounts/${accountId}/statement`, { params: asOf ? { asOf } : {} })),
    enabled: Boolean(accountId),
  });
}

export function useClearedPostings(accountId: string | null) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...reconKey(tenant), 'cleared', accountId],
    queryFn: async () => unwrap<ClearedPosting[]>(await api.get(`${RECON}/accounts/${accountId}/cleared`)),
    enabled: Boolean(accountId),
  });
}

export const useAutoMatch = () =>
  useBankMutation(async ({ accountId }: { accountId: string }) => unwrap<{ matched: number; rules: RulesOutcome }>(await api.post(`${RECON}/accounts/${accountId}/auto-match`, {})));
export const useMatchLine = () =>
  useBankMutation(async ({ lineId, glEntryIds }: { lineId: string; glEntryIds: string[] }) => unwrap<ReconLine>(await api.post(`${RECON}/lines/${lineId}/match`, { glEntryIds })));
export const useUnmatchLine = () => useBankMutation(async ({ lineId }: { lineId: string }) => unwrap<ReconLine>(await api.post(`${RECON}/lines/${lineId}/unmatch`, {})));
export const useIgnoreLine = () =>
  useBankMutation(async ({ lineId, ignored }: { lineId: string; ignored: boolean }) => unwrap<ReconLine>(await api.post(`${RECON}/lines/${lineId}/ignore`, { ignored })), ({ lineId, ignored }) => patchIn(accountingKeys.all, lineId, { status: ignored ? 'IGNORED' : 'UNRECONCILED' }));

export type RecordLineJournalResult = { journal: { id: string; entryNumber: string | null; status: string }; matched: boolean; line: ReconLine };
export const useRecordLineJournal = () =>
  useBankMutation(async ({ lineId, ...input }: { lineId: string; accountId: string; shopId?: string; remarks?: string; approverId?: string }) =>
    unwrap<RecordLineJournalResult>(await api.post(`${RECON}/lines/${lineId}/journal`, input)),
  );
export const useClearPostings = () =>
  useBankMutation(async ({ accountId, glEntryIds, clearedOn }: { accountId: string; glEntryIds: string[]; clearedOn: string }) =>
    unwrap<{ cleared: number }>(await api.post(`${RECON}/accounts/${accountId}/clear`, { glEntryIds, clearedOn })),
  );
export const useUnclearPostings = () =>
  useBankMutation(async ({ accountId, glEntryIds }: { accountId: string; glEntryIds: string[] }) => unwrap<{ uncleared: number }>(await api.post(`${RECON}/accounts/${accountId}/unclear`, { glEntryIds })));

/** What the bank rules did, in words ("2 recorded as journals, 1 set aside"); empty when they did nothing. */
export function describeRules(rules: RulesOutcome | null | undefined): string {
  if (!rules) return '';
  const parts = [
    rules.journals ? `${rules.journals} recorded as journal${rules.journals === 1 ? '' : 's'} by rules` : '',
    rules.ignored ? `${rules.ignored} set aside by rules` : '',
    rules.needsApproval ? `${rules.needsApproval} left for you (the journal would need approval)` : '',
    rules.skipped ? `${rules.skipped} left for you (the books may already hold ${rules.skipped === 1 ? 'it' : 'them'})` : '',
    rules.failed ? `${rules.failed} a rule could not record` : '',
  ].filter(Boolean);
  return parts.join('; ');
}

// ------------------------------------------------------------------ bank rules and clearance summary (5.2b)

export type BankRuleSide = 'ANY' | 'IN' | 'OUT';
export type BankRuleAction = 'JOURNAL' | 'IGNORE';

export type BankRule = {
  id: string;
  name: string;
  bankAccountId: string | null;
  bankAccount: { id: string; bankName: string; accountNumber: string } | null;
  priority: number;
  isActive: boolean;
  side: BankRuleSide;
  matchText: string;
  amountMin: string | null;
  amountMax: string | null;
  action: BankRuleAction;
  accountId: string | null;
  account: { id: string; code: string; name: string } | null;
  shopId: string | null;
  shop: { id: string; shopName: string } | null;
  remarks: string | null;
  timesApplied: number;
  lastAppliedAt: string | null;
  createdAt: string;
};

export type BankRuleConditionsInput = { bankAccountId?: string | null; side?: BankRuleSide; matchText: string; amountMin?: number | null; amountMax?: number | null };
export type BankRuleInput = BankRuleConditionsInput & {
  name: string;
  priority?: number;
  isActive?: boolean;
  action: BankRuleAction;
  accountId?: string | null;
  shopId?: string | null;
  remarks?: string | null;
};
export type BankRulePreview = { count: number; lines: { id: string; bankAccountId: string; txnDate: string; description: string; reference: string | null; side: 'IN' | 'OUT'; amount: string }[] };

const RULES = '/accounting/bank-rules';

export function useBankRules() {
  const tenant = useTenant();
  return useQuery({ queryKey: [...bankKey(tenant), 'rules'], queryFn: async () => unwrap<BankRule[]>(await api.get(RULES)) });
}

export const useCreateBankRule = () => useBankMutation(async (input: BankRuleInput) => unwrap<BankRule>(await api.post(RULES, input)));
export const useUpdateBankRule = () => useBankMutation(async ({ id, ...input }: { id: string } & Partial<BankRuleInput>) => unwrap<BankRule>(await api.patch(`${RULES}/${id}`, input)), ({ id, ...input }) => patchIn(accountingKeys.all, id, input));
export const useDeleteBankRule = () => useBankMutation(async ({ id }: { id: string }) => unwrap<{ deleted: boolean }>(await api.delete(`${RULES}/${id}`)), ({ id }) => removeIn(accountingKeys.all, id));

/** The statement lines still to reconcile that a rule would handle now. */
export function usePreviewBankRule() {
  return useMutation({ mutationFn: async (input: BankRuleConditionsInput) => unwrap<BankRulePreview>(await api.post(`${RULES}/preview`, input)) });
}

export type ClearanceStatus = 'ALL' | 'CLEARED' | 'UNCLEARED';
export type ClearanceFilters = { from?: string; to?: string; status?: ClearanceStatus };
export type ClearanceRow = ReconPosting & { against: string | null; clearedOn: string | null; method: BankMatchMethod | null; daysToClear: number | null };
type ClearanceTotal = { count: number; amount: string };
export type BankClearance = {
  bankAccount: { id: string; bankName: string; accountNumber: string };
  period: { from: string; to: string };
  status: ClearanceStatus;
  rows: ClearanceRow[];
  totals: { count: number; clearedIn: ClearanceTotal; clearedOut: ClearanceTotal; unclearedIn: ClearanceTotal; unclearedOut: ClearanceTotal };
  truncated: boolean;
};

const clearanceParams = (filters: ClearanceFilters) => ({
  ...(filters.from ? { from: filters.from } : {}),
  ...(filters.to ? { to: filters.to } : {}),
  ...(filters.status && filters.status !== 'ALL' ? { status: filters.status } : {}),
});

export function useBankClearance(accountId: string | null, filters: ClearanceFilters) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...reconKey(tenant), 'clearance', accountId, filters],
    queryFn: async () => unwrap<BankClearance>(await api.get(`${RECON}/accounts/${accountId}/clearance`, { params: clearanceParams(filters) })),
    enabled: Boolean(accountId),
  });
}

/** Downloads the clearance summary as CSV. */
export async function downloadBankClearanceCsv(accountId: string, filters: ClearanceFilters, period: { from: string; to: string }) {
  const res = await api.get(`${RECON}/accounts/${accountId}/clearance/csv`, { params: clearanceParams(filters), responseType: 'blob' });
  const url = URL.createObjectURL(res.data as Blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `bank-clearance-${period.from}-to-${period.to}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
