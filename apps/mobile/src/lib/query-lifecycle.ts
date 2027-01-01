import { useEffect } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { usePathname } from 'expo-router';
import { focusManager } from '@tanstack/react-query';
import { queryClient } from '@/lib/query-client';
import { installNetworkListener, onReconnect } from '@/lib/network';
import { syncWarehouseQueue } from '@/lib/warehouse-queue';

/**
 * Keeps lists fresh without pull-to-refresh.
 *
 * Screens stay mounted inside the drawer/tab navigators, so React Query's
 * refetch-on-mount never fires when the user comes back to one, and React
 * Native has no window focus event for refetch-on-focus. This hook supplies
 * both signals:
 *
 * - app returns to the foreground -> React Query treats it as "focus" and
 *   refetches stale queries;
 * - the route changes -> stale queries that are mounted refetch. What a page reads with
 *   `subscribed: useInFront()` (hooks/use-in-front) does so only in front, and by itself; this is
 *   for the pages that read in other ways.
 *
 * - the connection comes back -> everything on screen refetches and queued
 *   receipts/issues are sent.
 *
 * Only stale queries are refetched, so each query's staleTime still limits
 * how often the server is asked.
 */
export function useQueryLifecycle(): void {
  const pathname = usePathname();

  useEffect(() => {
    const onChange = (state: AppStateStatus) => focusManager.setFocused(state === 'active');
    const subscription = AppState.addEventListener('change', onChange);
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    installNetworkListener();
    return onReconnect(() => {
      void queryClient.refetchQueries({ type: 'active' });
      void syncWarehouseQueue().catch(() => undefined);
    });
  }, []);

  useEffect(() => {
    // What came to the front by itself is on its way already. Started anew, it would be asked for twice, a long list page by page.
    void queryClient.refetchQueries({ type: 'active', stale: true }, { cancelRefetch: false });
  }, [pathname]);
}
