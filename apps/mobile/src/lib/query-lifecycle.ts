import { useEffect } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { usePathname } from 'expo-router';
import { focusManager } from '@tanstack/react-query';
import { queryClient } from '@/lib/query-client';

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
 * - the route changes -> stale queries that are on screen (mounted) refetch.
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
    void queryClient.refetchQueries({ type: 'active', stale: true });
  }, [pathname]);
}
