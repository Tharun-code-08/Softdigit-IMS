import { useInfiniteQuery } from '@tanstack/react-query';
import { api } from '@/api/client';

export type HrHistoryKind = 'employee' | 'login' | 'pay' | 'run' | 'rights' | 'setup' | 'leave';

export type HrHistoryLine = {
  id: string;
  at: string;
  action: string;
  by: string;
  employee: { id: string; name: string } | null;
  runId: string | null;
  changes: { field: string; from: string | null; to: string | null }[];
  reason: string | null;
};

export type HrHistoryFilters = { employeeId?: string; kind?: HrHistoryKind; from?: string; to?: string };

export function useHrHistory(filters: HrHistoryFilters) {
  const query = useInfiniteQuery({
    queryKey: ['hr-history', filters],
    queryFn: async ({ pageParam }) => {
      const res = await api.get('/hr-history', { params: { ...filters, take: 30, cursor: pageParam || undefined } });
      return { data: (res.data.data ?? []) as HrHistoryLine[], nextCursor: (res.data.meta as { nextCursor?: string | null } | undefined)?.nextCursor ?? null };
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  return {
    ...query,
    data: query.data?.pages.flatMap((page) => page.data),
    // Only a first load that failed: a failed "load more" keeps the lines on screen.
    isError: query.isLoadingError,
  };
}
