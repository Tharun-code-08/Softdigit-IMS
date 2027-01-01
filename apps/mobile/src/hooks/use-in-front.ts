import { useIsFocused } from 'expo-router';
import { useQueryClient, type QueryKey } from '@tanstack/react-query';

/**
 * Whether the page that asks is the one in front, and not behind another page or tab. For what a page reads from the server:
 * `subscribed: useInFront()` leaves a page behind alone. Back in front it reads again what has become old or was changed meanwhile, and until
 * then it shows what it had. Only in a page: outside there is nothing to be in front of.
 *
 * A list or a record hands in its key: what is on its way as another page opens over it stays in use until it is there. What is saved on that
 * page has only what is in use asked for again: the answer from before the save would pass for a new one.
 */
export function useInFront(queryKey?: QueryKey): boolean {
  const isFocused = useIsFocused();
  const client = useQueryClient();
  return isFocused || (queryKey !== undefined && client.getQueryState(queryKey)?.fetchStatus === 'fetching');
}
