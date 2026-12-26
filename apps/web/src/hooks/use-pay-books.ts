import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { getApiErrorCode } from '@/lib/api-error';
import { isOff } from './use-employee-job';

/** Where the new payroll stands in the books of the company. Days are YYYY-MM-DD. */

export type RowGroup = 'COST' | 'OWED' | 'DEDUCTION' | 'ADVANCE';
export type BooksAccount = { id: string; name: string };
/** A kind of line of the payslips, or a pay part, with the account that its amounts go to. */
export type AccountRow = {
  row: string;
  name: string;
  group: RowGroup;
  /** Null: none that takes an entry. Without an id it is only made when the new payroll starts. */
  account: { id: string | null; name: string } | null;
  /** Nobody has chosen another one. */
  isStart: boolean;
  canPost: boolean;
  mayChange: boolean;
};
/** `inUse`: the books are active. Without them there are no rows and no choices. */
export type BookAccounts = { inUse: boolean; startsOn: string | null; version: number; rows: AccountRow[]; choices: Record<RowGroup, BooksAccount[]> };
export type MoneyKind = 'BANK' | 'CASH';
export type MoneyAccounts = { inUse: boolean; startsOn: string | null; accounts: (BooksAccount & { kind: MoneyKind })[]; suggested: Partial<Record<'BANK' | 'UPI' | 'CHEQUE' | 'CASH', string>> };

/** Null while the new payroll is off, or the server does not know the books yet. */
async function orNull<T>(url: string): Promise<T | null> {
  try {
    return apiData(await api.get(url)) as T;
  } catch (error: unknown) {
    if (getApiErrorCode(error) === 'PAYROLL_OFF' || isOff(error)) return null;
    throw error;
  }
}

export function useBookAccounts() {
  const query = useQuery({ queryKey: ['payroll', 'setup', 'accounts'], queryFn: () => orNull<BookAccounts>('/payroll/setup/accounts'), staleTime: 2_000 });
  return { ...query, isError: query.isLoadingError };
}

/** The accounts that money can leave and come back to. */
export function useMoneyAccounts(enabled: boolean) {
  const query = useQuery({ queryKey: ['payroll', 'money-accounts'], queryFn: () => orNull<MoneyAccounts>('/payroll/money-accounts'), enabled, staleTime: 2_000 });
  return { ...query, isError: query.isLoadingError };
}

/** `accountId` null: the start account again. */
export function useSetBookAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ row, ...sent }: { row: string; accountId: string | null; version: number }) => api.put(`/payroll/setup/accounts/${row}`, sent),
    onSettled: () => Promise.all([['payroll'], ['hr-history']].map((queryKey) => qc.invalidateQueries({ queryKey }))),
  });
}
