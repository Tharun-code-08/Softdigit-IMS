import { usePagedList, type PagedList } from '@/hooks/use-paged-list';
import type { HrHistoryFilters, HrHistoryLine } from '@/lib/hr/history-types';
import { hrKeys } from '@/lib/hr/hr-keys';

/** Older than this, the list is read again whenever its page or the app comes to the front. */
const FRESH_FOR = 5_000;
const PAGE = 30;

/** Changes in HR, the newest first, page by page. The server leaves out what this person may not see. */
export function useHrHistory(filters: HrHistoryFilters): PagedList<HrHistoryLine> {
  return usePagedList<HrHistoryLine>({
    queryKey: hrKeys.history(filters),
    path: '/hr-history',
    params: filters,
    pageSize: PAGE,
    sizeParam: 'take',
    staleTime: FRESH_FOR,
    map: (raw) => raw as HrHistoryLine,
    rowId: ({ id }) => id,
  });
}
