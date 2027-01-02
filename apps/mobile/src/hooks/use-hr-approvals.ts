import { useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { OUTSIDE_FRESH_MS, type FromOutside } from '@/hooks/use-hr-access';
import { usePagedList, type PagedList } from '@/hooks/use-paged-list';
import { unwrapData } from '@/lib/envelope';
import { fetchEveryRow } from '@/lib/hr/fetch-file';
import type { HrApprovalCounts } from '@/lib/hr/approval-counts';
import { lineKey, type HrApprovalsAsked, type HrLineOf, type HrTab } from '@/lib/hr/approval-line';
import { hrKeys } from '@/lib/hr/hr-keys';

/** What waits for HR about attendance, leave and phones. The other approvals of the app are in use-approvals. */

/** Older than this, the list and its numbers are read again whenever their page or the app comes to the front. */
const FRESH_FOR = 5_000;
const PAGE = 60;

/** Whether attendance is switched on for the company: without it there are no HR approvals. */
export function useHrAttendanceOn(enabled = true, outside?: FromOutside) {
  return useQuery({
    queryKey: hrKeys.available('attendance'),
    enabled,
    subscribed: outside?.isAsked ?? true,
    staleTime: 5 * 60_000,
    queryFn: async () => unwrapData<{ available?: boolean } | null>((await api.get('/hr-setup/available')).data)?.available === true,
  });
}

/** How many wait, in all and of each kind. Asked again every five minutes while the app is in front, but not by a page outside of HR (`outside`). */
export function useHrApprovalCounts({ shopId, forOwner = false, enabled = true, outside }: { shopId?: string; forOwner?: boolean; enabled?: boolean; outside?: FromOutside } = {}) {
  return useQuery({
    queryKey: hrKeys.approvalCounts(shopId, forOwner),
    enabled,
    subscribed: outside?.isAsked ?? true,
    staleTime: outside ? OUTSIDE_FRESH_MS : FRESH_FOR,
    refetchInterval: outside ? false : 5 * 60_000,
    queryFn: async () => unwrapData<HrApprovalCounts>((await api.get('/hr-approvals/counts', { params: { shopId, ...(forOwner ? { forOwner: true } : {}) } })).data),
  });
}

type Counted = { data: HrApprovalCounts | undefined; dataUpdatedAt: number };

/** The numbers are read by the clock and the list is not, so a list from before a new number is read again. */
function useListAsCounted({ data, dataUpdatedAt }: Counted): void {
  const qc = useQueryClient();
  // Numbers that did not change stay the same object.
  const before = useRef(data);
  useEffect(() => {
    if (data && before.current && data !== before.current) {
      // The next page makes a list look new, and its first lines are as old as before.
      void qc.invalidateQueries({ queryKey: hrKeys.approvalLists, predicate: ({ state }) => Boolean(state.fetchMeta?.fetchMore) });
      void qc.invalidateQueries({ queryKey: hrKeys.approvalLists, predicate: ({ state }) => state.dataUpdatedAt < dataUpdatedAt - FRESH_FOR }, { cancelRefetch: false });
    }
    before.current = data;
  }, [qc, data, dataUpdatedAt]);
}

const paramsOf = (tab: HrTab, { kind, shopId, forOwner }: HrApprovalsAsked) => ({ tab, kind, shopId, forOwner: forOwner || undefined });

/**
 * WAITING and MANAGERS: who waits longest comes first. DECIDED: the last 30 days, the newest first. Page by page. `counted`:
 * the numbers of the same lines.
 */
export function useHrApprovals<T extends HrTab>(tab: T, asked: HrApprovalsAsked, counted: Counted): PagedList<HrLineOf<T>> {
  useListAsCounted(counted);
  const list = usePagedList<HrLineOf<T>>({
    queryKey: hrKeys.approvalList({ tab, ...asked }),
    path: '/hr-approvals',
    params: paramsOf(tab, asked),
    pageSize: PAGE,
    sizeParam: 'take',
    staleTime: FRESH_FOR,
    map: (raw) => raw as HrLineOf<T>,
    rowId: lineKey,
  });

  // Asking for the next page stops a refresh that is under way, and then what was decided would stay in the list. So the
  // next page waits for it.
  const { refreshing, loadMore } = list;
  const wantsMore = useRef(false);
  useEffect(() => {
    if (refreshing || !wantsMore.current) return;
    wantsMore.current = false;
    loadMore();
  });
  return {
    ...list,
    loadMore: () => {
      if (refreshing) wantsMore.current = true;
      else loadMore();
    },
  };
}

/** Every line, for a file. Read anew, and not kept in the memory. */
export const fetchHrApprovals = <T extends HrTab>(tab: T, asked: HrApprovalsAsked) => fetchEveryRow<HrLineOf<T>>('/hr-approvals', paramsOf(tab, asked));
