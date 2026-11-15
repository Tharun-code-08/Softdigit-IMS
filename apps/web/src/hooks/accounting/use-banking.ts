import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from './use-accounting-status';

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

export type StatementImportResult = { import: StatementImport; imported: number; duplicates: number; skipped: number };

const unwrap = <T,>(res: { data?: unknown }) => ((res.data as { data?: T })?.data ?? res.data) as T;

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

function useBankMutation<I, O = unknown>(fn: (input: I) => Promise<O>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }) });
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
  useBankMutation(async ({ id, ...input }: { id: string } & Partial<BankAccountInput> & { isActive?: boolean }) => unwrap<BankAccount>(await api.patch(`/accounting/bank-accounts/${id}`, input)));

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
