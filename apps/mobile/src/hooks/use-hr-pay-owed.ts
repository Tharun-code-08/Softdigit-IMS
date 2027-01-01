import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { hrKeys } from '@/lib/hr/hr-keys';
import type { AdvanceLimits, OwedEntry } from '@/lib/hr/owed-types';
import { orPayHidden } from '@/lib/hr/pay-hidden';
import { orPayrollOff } from '@/lib/hr/switched-off';

/** Advances and what else people owe the company. A change is sent with useHrSender(PAYROLL_CHANGES), and with a key where money is written down (hooks/use-sent-tries). */

/** A run or somebody else can take some of it at any time, so a page asks again whenever it comes to the front. */
const FRESH_FOR = 5_000;

/** Open ones first, by name. Null without the new payroll, and while it is switched off. */
export const useAdvances = (show: 'open' | 'all') =>
  useQuery({ queryKey: hrKeys.payAdvances(show), staleTime: FRESH_FOR, queryFn: () => orPayrollOff(async () => unwrapData<OwedEntry[]>((await api.get('/payroll/advances', { params: { show } })).data)) });

/**
 * One of them, by its id. The server has no address for one, so it is found among all, where it stays once it is closed. `isGone`: it is
 * not there any more, and `entry` is what it was before. `isMissing` alone: the list from before does not have it, such as an advance
 * that was just given, and nobody knows more until it was read again.
 */
export function useOwedEntry(id: string) {
  const query = useAdvances('all');
  const found = query.data?.find((one) => one.id === id);
  const [kept, setKept] = useState(found);
  if (found && found !== kept) setKept(found);
  const isMissing = !!query.data && !found;
  return { query, entry: found ?? kept, isMissing, isGone: isMissing && (kept !== undefined || (!query.isFetching && !query.isRefetchError)) };
}

/** How much an advance of a person can be, or null once their pay is hidden. Always of now: another advance or a raise changes it. The months go by the day on which it was given. */
export function useAdvanceLimits(employeeId: string, givenOn: string) {
  return useQuery({
    queryKey: hrKeys.payAdvanceLimits(employeeId, givenOn),
    enabled: employeeId !== '' && givenOn !== '',
    queryFn: () => orPayHidden(async () => unwrapData<AdvanceLimits>((await api.get('/payroll/advances/limits', { params: { employeeId, givenOn } })).data)),
    // Those of the same person stay until the ones for another day are there.
    placeholderData: (before: AdvanceLimits | null | undefined, earlier) => (earlier?.queryKey.includes(employeeId) ? before : undefined),
    staleTime: 0,
    // A refusal says why there are none, and asking again changes nothing.
    retry: false,
  });
}
