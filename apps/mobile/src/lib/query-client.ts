import { QueryClient } from '@tanstack/react-query';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { QUERY_STALE_TIME } from '@/lib/constants';
import { hrKeys } from '@/lib/hr/hr-keys';

/**
 * How long the copy kept on the phone lasts, so that receiving still works after days with no signal. The same
 * time is given to the persister (`maxAge`): a cached answer dropped from memory sooner would leave the copy too.
 */
export const OFFLINE_KEPT_MS = 7 * 24 * 60 * 60_000;

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: QUERY_STALE_TIME.lists,
      gcTime: OFFLINE_KEPT_MS,
      retry: 1,
    },
  },
});

/** HR is not kept for days: what no page shows any more leaves the memory after a few minutes. */
const HR_KEPT_MS = 5 * 60_000;
queryClient.setQueryDefaults(hrKeys.all, { gcTime: HR_KEPT_MS });
/** Pay leaves it sooner. After the line above, as of two that fit the later one counts. */
const PAY_KEPT_MS = 60_000;
queryClient.setQueryDefaults(hrKeys.payroll, { gcTime: PAY_KEPT_MS });
// It has the salaries of before and after, and the ends of account numbers.
queryClient.setQueryDefaults(hrKeys.histories, { gcTime: PAY_KEPT_MS });

export const asyncStoragePersister = createAsyncStoragePersister({
  storage: AsyncStorage,
  key: 'ims-query-cache',
});

/** Drops every cached query, in memory and on disk, so the next user starts clean. */
export async function clearQueryCache(): Promise<void> {
  queryClient.clear();
  try {
    await asyncStoragePersister.removeClient();
  } catch {
    // Storage failures must not block sign-out.
  }
}
