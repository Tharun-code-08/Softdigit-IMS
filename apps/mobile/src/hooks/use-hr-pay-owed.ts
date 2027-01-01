import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { hrKeys } from '@/lib/hr/hr-keys';
import { lostAfter, withoutTry } from '@/lib/hr/lost-tries';
import type { AdvanceLimits, OwedEntry } from '@/lib/hr/owed-types';
import { orPayrollOff } from '@/lib/hr/switched-off';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';
import { newSaveKey } from '@/lib/save-key';

/** Advances and what else people owe the company. A change is sent with useHrSender(PAYROLL_CHANGES), and with a key where money is written down (`useSentTries`). */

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

/** How much an advance of a person can be. Always of now: another advance or a raise changes it. The months go by the day on which it was given. */
export function useAdvanceLimits(employeeId: string, givenOn: string) {
  return useQuery({
    queryKey: hrKeys.payAdvanceLimits(employeeId, givenOn),
    enabled: employeeId !== '' && givenOn !== '',
    queryFn: async () => unwrapData<AdvanceLimits>((await api.get('/payroll/advances/limits', { params: { employeeId, givenOn } })).data),
    // Those of the same person stay until the ones for another day are there.
    placeholderData: (before: AdvanceLimits | undefined, earlier) => (earlier?.queryKey.includes(employeeId) ? before : undefined),
    staleTime: 0,
    // A refusal says why there are none, and asking again changes nothing.
    retry: false,
  });
}

/**
 * Sends money that is written down with one key for each content: the same once more after a lost answer is taken once, and something else
 * is another one. It stands in the page and not in its window, so that a window that is closed and opened again still knows the last try.
 */
export function useSentTries() {
  const last = useRef<RequestKey | null>(null);
  /** By its content what stood on the page when it was sent first. */
  const before = useRef<Record<string, readonly string[]>>({});
  const [lost, setLost] = useState<readonly string[]>([]);
  const isLost = (content: object): boolean => lost.includes(JSON.stringify(content));
  return {
    /** Something may be stored of which this page knows nothing. */
    hasLost: lost.length > 0,
    /** Exactly this got no answer. */
    isLost,
    /** The ids of what stood there before exactly this was sent: what has come since can be it. */
    knownOf: (content: object): readonly string[] => before.current[JSON.stringify(content)] ?? [],
    /** Exactly this is stored, as the page shows by now: the same once more is another one then. */
    settle: (content: object): void => {
      const payload = JSON.stringify(content);
      last.current = last.current && withoutTry(last.current, payload);
      delete before.current[payload];
      setLost((now) => now.filter((one) => one !== payload));
    },
    /** After something was taken back: the same once more is another one then, also when it got no answer before. */
    forget: (): void => {
      last.current = null;
      before.current = {};
      setLost([]);
    },
    /** `work` answers null when it has sent nothing. `known`: the ids of what stands on the page now. */
    send: async <T>(content: object, work: (key: string) => Promise<T | null>, known: readonly string[] = []): Promise<T | null> => {
      const request = requestKeyFor(last.current, content, newSaveKey);
      last.current = request;
      // Sent again after a lost answer, what has come meanwhile can be the first try.
      if (!isLost(content) || !before.current[request.payload]) before.current[request.payload] = known;
      try {
        const answer = await work(request.key);
        if (answer !== null) {
          last.current = withoutTry(request, request.payload);
          setLost((now) => now.filter((one) => one !== request.payload));
        }
        return answer;
      } catch (error) {
        setLost((now) => lostAfter(now, request.payload, error));
        throw error;
      }
    },
  };
}
export type SentTries = ReturnType<typeof useSentTries>;
