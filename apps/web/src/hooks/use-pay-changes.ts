import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { getApiErrorCode } from '@/lib/api-error';
import { isOff } from './use-employee-job';

/** `until`: its last day after the yes, and of pay that is taken out or whose end is lost the one before it. Null: none. CHANGES: another last day, or none. An account only stays. */
export type OtherPay = { pay: string; from: string; until: string | null; effect: 'TAKEN_OUT' | 'STAYS' | 'CHANGES' | 'COMES_BACK' | 'END_LOST' };

/** Changes of pay and of accounts that count only once the Owner has said yes. Days are YYYY-MM-DD, in the company's time zone. */
export type PayChange = {
  id: string;
  kind: 'PAY_SET' | 'PAY_END' | 'BANK' | 'UPI';
  /** `left`: null for somebody who works here; `on`: the last working day, when it is known. */
  employee: { id: string; name: string; employeeCode: string; left: { on: string | null } | null };
  /** The part of the pay. Null for an account. */
  part: string | null;
  /** What holds on that day without the change, in words. For PAY_END the pay that ends. Null once it is refused, but for PAY_END. */
  now: string | null;
  /** What was asked for, in words. Without the account number once it is refused. */
  next: string;
  /** The first day, and for PAY_END the last one. Of a mistake the first day of the pay that is taken out. */
  day: string;
  /** The last day of new pay or of an account, when another one is planned after it. */
  until: string | null;
  /** Other pay of the same part: what a yes today does to it, and what of it stays after that day. */
  others: OtherPay[];
  /** Goes back with the yes. Null for an account. */
  seen: string | null;
  reason: string | null;
  by: string;
  /** A moment, not a day. */
  at: string;
  /** Null: it still waits. */
  refused: { by: string; at: string; reason: string } | null;
};
/** In place of what was saved: it waits for the Owner, and nothing has changed yet. */
export type Waits = { waits: true };
export const isWaiting = (answer: object | null | undefined): answer is Waits => !!answer && 'waits' in answer && answer.waits === true;

/** Under "payroll", so the lock of the HR pages takes it away too. */
const KEY = ['payroll', 'changes'] as const;
type Waiting = { waiting: PayChange[] };

/** Everything that waits in the company, oldest first. Only for the Owner. Null without the new payroll, and while the server does not know the address. */
export function usePayChanges(enabled = true) {
  const query = useQuery({
    queryKey: KEY,
    queryFn: async () => {
      try {
        return (apiData(await api.get('/payroll/changes')) as Waiting).waiting;
      } catch (error: unknown) {
        if (getApiErrorCode(error) === 'PAYROLL_OFF' || isOff(error)) return null;
        throw error;
      }
    },
    enabled,
    staleTime: 2_000,
  });
  // A failed refresh keeps the list, with the window that is open on it.
  return { ...query, isError: query.isLoadingError };
}

/** Loads again also after a refusal: somebody else may have decided, or a newer change took its place. The window waits for it. */
function useDecision<Input>(send: (input: Input) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSettled: () => Promise.all(['payroll', 'employees', 'hr-history', 'hr-home'].map((root) => qc.invalidateQueries({ queryKey: [root] }))),
  });
}

export const useConfirmPayChange = () => useDecision(({ id, seen }: Pick<PayChange, 'id' | 'seen'>) => api.post(`/payroll/changes/${id}/confirm`, { seen }));
export const useRefusePayChange = () => useDecision(({ id, reason }: { id: string; reason: string }) => api.post(`/payroll/changes/${id}/refuse`, { reason }));
