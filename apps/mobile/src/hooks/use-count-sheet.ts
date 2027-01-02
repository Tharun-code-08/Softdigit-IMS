import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { useIsFocused } from 'expo-router';
import { useStocktake } from '@/hooks/use-stock-count';
import { useNoAnswer } from '@/hooks/use-work-copy';
import { ownerOf } from '@/lib/auth/session-rules';
import { laidOver, NOT_HERE_WORDS, type CountEntry } from '@/lib/count-sheet';
import { countSheets, type Sheet } from '@/lib/count-store';
import { countGoesOn, countNumbers, entryOf, watchCount } from '@/lib/send-counts';
import { isCountable } from '@/lib/stock-count';
import { useAuthStore } from '@/store/authStore';

/** What others have counted meanwhile. The numbers of this phone stand in the count at once. */
const READ_AGAIN_MS = 60_000;

/** The numbers of a count that wait on this phone, drawn anew when something in them changes. `isReady` false: they have not been read from the phone yet, and nothing can be counted before. `isBroken`: they cannot be. */
export function useCountNumbers(id: string): { entry: CountEntry | undefined; isReady: boolean; isBroken: boolean; isStuck: boolean } {
  const owner = useAuthStore((s) => ownerOf(s.user));
  useEffect(() => void countNumbers.open().catch(() => undefined), [owner]);
  useSyncExternalStore(countNumbers.subscribe, () => countNumbers.version);
  return { entry: entryOf(id), isReady: countNumbers.isReady, isBroken: countNumbers.isBroken, isStuck: countNumbers.isStuck };
}

/** The counts that are on this phone, for when there is no answer. */
export function useKeptCounts(): Sheet[] {
  const owner = useAuthStore((s) => ownerOf(s.user));
  useEffect(() => void countSheets.open(), [owner]);
  useSyncExternalStore(countSheets.subscribe, () => countSheets.version);
  return countSheets.all();
}

/**
 * A count with the numbers of this phone in it. Without an answer it is the one on the phone (`savedAt`: when it was read). `known`: the same without those numbers, as the
 * server has it. `reading`: for the list of its lines (hooks/use-whole-list).
 */
export function useCountSheet(id: string) {
  const me = useAuthStore((s) => s.user?.id);
  const numbers = useCountNumbers(id);
  const { entry } = numbers;
  const query = useStocktake(id, READ_AGAIN_MS);
  const hasNoAnswer = useNoAnswer(query, id);
  useKeptCounts();
  const sheet = query.data === undefined && hasNoAnswer ? countSheets.get(id) : undefined;
  const known = query.data ?? sheet?.count;
  const count = useMemo(() => known && laidOver(known, entry, me), [known, entry, me]);

  const isFocused = useIsFocused();
  useEffect(() => (isFocused ? watchCount(id) : undefined), [isFocused, id]);
  // It was submitted, and has come back.
  const closedAt = entry?.stop?.kind === 'closed' ? entry.stop.at : null;
  const goesOn = closedAt !== null && query.data !== undefined && isCountable(query.data.status) && query.dataUpdatedAt > closedAt;
  useEffect(() => {
    if (goesOn) void countGoesOn(id).catch(() => undefined);
  }, [goesOn, id]);

  return {
    ...numbers,
    known,
    count,
    savedAt: sheet?.readAt ?? null,
    isTooLarge: countSheets.isTooLarge(id),
    reading: {
      data: count,
      isError: query.isError && !sheet,
      isRefetchError: query.isRefetchError,
      error: hasNoAnswer && !known ? new Error(NOT_HERE_WORDS) : query.error,
      refetch: query.refetch,
    },
  };
}
