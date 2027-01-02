import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { expenseApprovers, expenseCreate, expenseList, type ExpenseAnswer } from '@/contracts/books';
import { useInFront } from '@/hooks/use-in-front';
import { usePagedList } from '@/hooks/use-paged-list';
import { answerOf, checked } from '@/lib/answer-check';
import { toCashExpense, type CashExpense, type ExpenseBody } from '@/lib/cash-expense';
import { unwrapData } from '@/lib/envelope';
import { approvalKeys, closingKeys, MONEY_FIGURES } from '@/lib/query-keys';
import { idempotencyHeaders } from '@/lib/save-once';

/** Cash expenses, for whoever may write a supplier bill (`shop:write` or `billing:write`). The server knows them as `cash-expense`. */
export const expenseKeys = {
  all: ['cash-expenses'] as const,
  list: (filters: Record<string, unknown>) => [...expenseKeys.all, 'list', filters] as const,
  entry: (id: string) => [...expenseKeys.all, 'entry', id] as const,
  approvers: () => [...expenseKeys.all, 'approvers'] as const,
};
const PATH = '/accounting/cash-expenses';

export function useCashExpenses({ shopId, from, to }: { shopId: string; from?: string; to?: string }) {
  const params = { shop_id: shopId, from, to };
  return usePagedList<CashExpense>({
    queryKey: [...expenseKeys.list(params), 'pages'],
    path: PATH,
    params,
    sizeParam: 'take',
    map: (raw) => toCashExpense(raw as ExpenseAnswer),
    contract: expenseList,
    rowId: ({ id }) => id,
  });
}

export type Approver = { id: string; name: string };
/** Who can approve one that reaches the limit of the company. Asked for only once the server has said so. */
export function useExpenseApprovers(enabled: boolean) {
  return useQuery({
    queryKey: expenseKeys.approvers(),
    enabled,
    subscribed: useInFront(expenseKeys.approvers()),
    queryFn: async (): Promise<Approver[]> => {
      const { data } = await api.get(`${PATH}/approvers`);
      checked(expenseApprovers, data);
      const rows = unwrapData<Partial<Approver>[]>(data);
      return Array.isArray(rows) ? rows.map(({ id = '', name = '' }) => ({ id, name })) : [];
    },
  });
}

/** Saves and posts it in one step, or sends it to its approver. The key makes a retry return the one that it has made. The server asks "Confirm it’s you". */
export const postCashExpense = async (body: ExpenseBody, key: string): Promise<CashExpense> => toCashExpense(answerOf(expenseCreate, (await api.post(PATH, body, { headers: idempotencyHeaders(key) })).data));

const entryPath = (id: string) => `/accounting/journal-entries/${id}`;
/** One as its entry in the books says it now: only there stands why and by whom it was taken back. */
export async function readCashExpense(expense: CashExpense): Promise<CashExpense> {
  const { status, cancelReason, cancelledById } = unwrapData<{ status?: string; cancelReason?: string | null; cancelledById?: string | null }>((await api.get(entryPath(expense.id))).data);
  return { ...expense, status: status ?? expense.status, cancelReason, cancelledById };
}
/** For hooks/use-step. The books take it back with the day of today, and refuse it once the cash of its own day is counted. */
export const undoCashExpense = (id: string, reason: string, headers: Record<string, string>) => api.post(`${entryPath(id)}/cancel`, { reason }, { headers });

/** After one was saved or taken back: the list, the cash of the day, the money from the books, and what waits for an answer. */
export function useRefreshExpenses(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => {
    for (const queryKey of [expenseKeys.all, closingKeys.all, approvalKeys.all, ['accounting-entry'], ...MONEY_FIGURES]) void queryClient.invalidateQueries({ queryKey });
  }, [queryClient]);
}
