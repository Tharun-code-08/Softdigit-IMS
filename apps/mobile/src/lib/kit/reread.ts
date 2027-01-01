import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { describeError } from '@/lib/errors';

/**
 * Reads a record anew from the server and puts it on its page. Null when it is gone. A reading that is already on its way is
 * left out: it can be from before a step that was just taken. Throws when it cannot be read; what the page shows then stays.
 * Tested in reread.test.ts.
 */
export async function rereadRecord<T>(queryClient: Pick<QueryClient, 'cancelQueries' | 'setQueryData'>, queryKey: QueryKey, read: () => Promise<T>): Promise<T | null> {
  await queryClient.cancelQueries({ queryKey, exact: true });
  try {
    const now = await read();
    queryClient.setQueryData(queryKey, now);
    return now;
  } catch (error) {
    if (describeError(error).status === 404) return null;
    throw error;
  }
}
