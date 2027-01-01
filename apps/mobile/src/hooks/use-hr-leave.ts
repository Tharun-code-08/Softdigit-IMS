import { keepPreviousData, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useHrSettingKeys, useHrSettings } from '@/hooks/use-hr-setup';
import { usePagedList, type PagedList } from '@/hooks/use-paged-list';
import { unwrapData } from '@/lib/envelope';
import { describeError } from '@/lib/errors';
import { hrKeys } from '@/lib/hr/hr-keys';
import { readCalendar, type CalendarPage } from '@/lib/hr/leave-calendar';
import type { LeaveAsked } from '@/lib/hr/leave-filters';
import type { Away, BalanceRow, CalendarRow, LeaveListed, LeaveTypeFull, PersonLeave } from '@/lib/hr/leave-types';
import type { PermissionRow } from '@/lib/hr/permission-types';
import { listView } from '@/lib/paged';

/** Leave, balances and permission, as HR sees them. One request for leave or permission is in hooks/use-hr-day. */

const PAGE = 50;

/** Newest first. `employeeId`: only of this person. */
export function useHrLeaveRequests(asked: LeaveAsked): PagedList<LeaveListed> {
  return usePagedList<LeaveListed>({
    queryKey: hrKeys.leaveRequests(asked),
    path: '/hr-leave/requests',
    params: asked,
    pageSize: PAGE,
    sizeParam: 'take',
    map: (raw) => raw as LeaveListed,
    rowId: ({ id }) => id,
  });
}

/** Who works here today or later, by name, with what they have left. */
export function useHrLeaveBalances(asked: { shopId?: string; search?: string }): PagedList<BalanceRow> {
  return usePagedList<BalanceRow>({
    queryKey: hrKeys.leaveBalances(asked),
    path: '/hr-leave/balances',
    params: asked,
    pageSize: PAGE,
    sizeParam: 'take',
    map: (raw) => raw as BalanceRow,
    rowId: ({ employeeId }) => employeeId,
  });
}

/** What one person has left, with every line of a leave year. Another year keeps the lines on the screen until it is there. */
export function useHrPersonLeave(employeeId: string, year?: string) {
  return useQuery({
    queryKey: hrKeys.personLeave(employeeId, year),
    placeholderData: keepPreviousData,
    queryFn: async () => unwrapData<PersonLeave>((await api.get(`/hr-leave/balances/${encodeURIComponent(employeeId)}`, { params: { year } })).data),
  });
}

/** Everybody of a month, as the numbers of a day count all of them. The server sends them page by page, and sets the size itself. */
export function useHrLeaveCalendar({ month, shopId }: { month: string; shopId?: string }) {
  return useQuery({
    queryKey: hrKeys.leaveCalendar(month, shopId),
    queryFn: async () => {
      const rows: CalendarRow[] = [];
      const asked = new Set<string>();
      let cursor: string | null = null;
      do {
        const answer: unknown = (await api.get('/hr-leave/calendar', { params: { month, shopId, cursor: cursor ?? undefined } })).data;
        const page: CalendarPage = readCalendar(answer);
        rows.push(...page.rows);
        // A server that repeats itself would never come to an end.
        cursor = page.next !== null && !asked.has(page.next) ? page.next : null;
        if (cursor !== null) asked.add(cursor);
      } while (cursor !== null);
      return rows;
    },
  });
}

/** Who does not work on a day. */
export function useHrAway({ date, shopId }: { date: string; shopId?: string }) {
  return useQuery({
    queryKey: hrKeys.leaveAway(date, shopId),
    queryFn: async () => unwrapData<{ people: Away[] }>((await api.get('/hr-leave/away', { params: { date, shopId } })).data).people,
  });
}

/** Everybody who works here in the month, with their permissions. */
export function useHrPermissionMonth({ month, shopId }: { month: string; shopId?: string }): PagedList<PermissionRow> {
  return usePagedList<PermissionRow>({
    queryKey: hrKeys.permissionMonth(month, shopId),
    path: '/hr-permission',
    params: { month, shopId },
    pageSize: PAGE,
    sizeParam: 'take',
    map: (raw) => raw as PermissionRow,
    rowId: ({ employeeId }) => employeeId,
  });
}

const LIMITS = 'PERMISSION_LIMITS';
/** Whether the company has permission: only then the server sends its settings. Undefined until it is known. */
export const useHrPermissionOn = (enabled = true): boolean | undefined => useHrSettingKeys(enabled).data?.includes(LIMITS);
/** How long one can be and how many a month, in the words of the server. */
export const useHrPermissionLimits = (): string | undefined => useHrSettings().data?.find(({ key }) => key === LIMITS)?.now.text;

type Query<T> = Pick<UseQueryResult<T>, 'data' | 'isError' | 'isRefetchError' | 'isRefetching' | 'error' | 'refetch'>;
/** A list that came in one piece, for components/PagedList. */
export function wholeList<T>(query: Query<T[]>, rowId: (row: T) => string): PagedList<T> {
  const rows = query.data ?? [];
  return {
    rows,
    rowId,
    total: rows.length,
    view: listView({ hasData: query.data !== undefined, rows: rows.length, isError: query.isError }),
    error: query.error ? describeError(query.error).message : null,
    refreshFailed: query.isRefetchError,
    moreFailed: false,
    loadingMore: false,
    refreshing: query.isRefetching,
    loadMore: () => undefined,
    retryMore: () => undefined,
    refresh: () => void query.refetch(),
  };
}

/** A leave type as it is now, for "Reload". */
export const readLeaveType = async (types: Pick<UseQueryResult<LeaveTypeFull[]>, 'refetch'>, opened: LeaveTypeFull): Promise<LeaveTypeFull> => (await readAgain(types)).find(({ id }) => id === opened.id) ?? opened;

/** The record as it is now, for "Reload" in a window over its page. The page shows it then too. */
export async function readAgain<T>(query: Pick<UseQueryResult<T>, 'refetch'>): Promise<T> {
  const { data } = await query.refetch({ throwOnError: true });
  return data as T;
}
