import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';

/** What SoftDigit published for this workspace: incident updates and planned maintenance (Control Center release 8). */
export type ServiceNotices = {
  incidents: { id: string; services: string[]; status: 'INVESTIGATING' | 'IDENTIFIED' | 'MONITORING' | 'RESOLVED'; message: string; updatedAt: string }[];
  maintenance: { id: string; title: string; message: string; services: string[]; startsAt: string; endsAt: string; inProgress: boolean }[];
};

export const SERVICE_NOTICES_KEY = ['service-notices'] as const;

/** Checked every 5 minutes while the tab is visible; a failure (or an older server) shows nothing. */
export function useServiceNotices(enabled = true) {
  return useQuery({
    queryKey: SERVICE_NOTICES_KEY,
    enabled,
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
    retry: false,
    queryFn: async () => {
      const response = await api.get('/status/notices');
      return ((response.data as { data?: ServiceNotices }).data ?? response.data) as ServiceNotices;
    },
  });
}
