import { useQuery } from '@tanstack/react-query';
import { create } from 'zustand';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import type { ServiceNotices } from '@/lib/service-notices';

export const SERVICE_NOTICES_KEY = ['service-notices'] as const;

const ASKED_EVERY_MS = 5 * 60_000;

/** Checked every 5 minutes while the app is in front, whichever page is open; a failure (or an older server) shows nothing. Not persisted. */
export function useServiceNotices(enabled: boolean) {
  return useQuery({
    queryKey: SERVICE_NOTICES_KEY,
    enabled,
    staleTime: ASKED_EVERY_MS,
    refetchInterval: ASKED_EVERY_MS,
    retry: false,
    queryFn: async () => unwrapData<ServiceNotices>((await api.get('/status/notices')).data),
  });
}

/** Dismissed notice keys, in memory: a notice dismissed today shows again after the app restarts. */
export const useDismissedNotices = create<{ keys: Set<string>; dismiss: (key: string) => void }>((set) => ({
  keys: new Set(),
  dismiss: (key) => set((s) => ({ keys: new Set(s.keys).add(key) })),
}));
