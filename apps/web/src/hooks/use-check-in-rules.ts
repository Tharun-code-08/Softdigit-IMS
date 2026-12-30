import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';

/** HR_MARKS: HR enters the days. NOT_NEEDED: present on every working day. */
export type CheckInWay = 'PHONE' | 'HR_MARKS' | 'NOT_NEEDED';

/** How one person checks in from a day on, until the next line. */
export type PersonCheckInRule = {
  id: string;
  way: CheckInWay;
  /** Allowed besides the home shop. Only for PHONE, like `outside`. */
  shops: { id: string; name: string }[];
  /** A check-in outside every shop counts too. */
  outside: boolean;
  /** YYYY-MM-DD */
  from: string;
  /** Null also for people who may not change it. */
  reason: string | null;
};
export type PersonCheckInRules = {
  /** The one that holds today. Null: nobody has set one, and PHONE counts. */
  now: PersonCheckInRule | null;
  /** Later ones, soonest first. */
  coming: PersonCheckInRule[];
  /** Before `now`, but in the days that can still be changed, oldest first. */
  earlier: PersonCheckInRule[];
  /** Then HR_MARKS counts, whatever the lines say. */
  under18: boolean;
  birthDateKnown: boolean;
  homeShop: { id: string; name: string } | null;
};
export type CheckInRuleInput = { way: CheckInWay; shopIds: string[]; outside: boolean; from: string; reason: string };

const keyOf = (employeeId: string) => ['check-in-rules', employeeId] as const;

export function useCheckInRules(employeeId: string) {
  return useQuery({ queryKey: keyOf(employeeId), queryFn: async () => apiData(await api.get(`/check-in-rules/${employeeId}`)) as PersonCheckInRules });
}

/** Saves, then reads the rules of this person and the history again. */
function useRuleMutation<Input, Result>(employeeId: string, mutationFn: (input: Input) => Promise<Result>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keyOf(employeeId) });
      void qc.invalidateQueries({ queryKey: ['attendance'] });
      void qc.invalidateQueries({ queryKey: ['hr-faces'] });
      void qc.invalidateQueries({ queryKey: ['hr-history'] });
    },
  });
}

export const useSetCheckInRule = (employeeId: string) =>
  useRuleMutation(employeeId, async (input: CheckInRuleInput) => apiData(await api.post(`/check-in-rules/${employeeId}`, input)) as PersonCheckInRule);

export const useTakeBackCheckInRule = (employeeId: string) =>
  useRuleMutation(employeeId, async (id: string) => apiData(await api.delete(`/check-in-rules/${employeeId}/${id}`)) as { ok: true });
