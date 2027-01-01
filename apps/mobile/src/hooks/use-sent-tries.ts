import { useRef, useState } from 'react';
import { lostAfter, withoutTry } from '@/lib/hr/lost-tries';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';
import { newSaveKey } from '@/lib/save-key';

/**
 * Sends something that the server adds each time, such as money that is written down, with one key for each content: the same once more after a lost
 * answer is taken once, and something else is another one, about which the person is asked first while `hasLost` (`ANOTHER_ONE`, lib/hr/lost-tries).
 * Where a window can be opened again before the page knows what became of the last try, it stands in the page and not in the window.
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
