import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useChangingList } from '@/hooks/use-changing-list';
import { useHrSettingKeys } from '@/hooks/use-hr-setup';
import { usePagedList, type PagedList } from '@/hooks/use-paged-list';
import { unwrapData } from '@/lib/envelope';
import { firstDayToChange, type ClosingMonth } from '@/lib/hr/attendance-month';
import type { MonthRow, PlacedRow } from '@/lib/hr/attendance-types';
import { companyToday } from '@/lib/hr/clock';
import { fetchEveryRow } from '@/lib/hr/fetch-file';
import { hrKeys } from '@/lib/hr/hr-keys';

/** Everybody's attendance: one day, and a month. One day of one person is in use-hr-day. */

/** Older than this, a list is read again whenever it or the app comes to the front. */
const FRESH_FOR = 5_000;
const EVERY_MINUTE = 60_000;
const PAGE = 60;

/**
 * Everybody who works here on a day, by name and all at once, so that the page can count. Without a shop: of all shops.
 * `isInFront`: nothing is asked behind another page. `isLive`: read again every minute.
 */
export function useHrAttendanceDay({ date, shopId, isInFront, isLive = false }: { date: string; shopId?: string; isInFront: boolean; isLive?: boolean }) {
  return useQuery({
    queryKey: hrKeys.attendanceDay(date, shopId),
    enabled: isInFront,
    staleTime: FRESH_FOR,
    refetchInterval: isLive ? EVERY_MINUTE : false,
    queryFn: async () => unwrapData<PlacedRow[]>((await api.get('/attendance', { params: { date, shopId } })).data),
  });
}

/** `employeeId`: only this person. */
export type MonthAsked = { month: string; shopId?: string; employeeId?: string };
const MONTH = '/attendance/month';

/** One row a person with every day of the month, by name and page by page. */
export function useHrAttendanceMonth(asked: MonthAsked): PagedList<MonthRow> {
  return useChangingList(usePagedList<MonthRow>({
    queryKey: hrKeys.attendanceMonth(asked),
    path: MONTH,
    params: asked,
    pageSize: PAGE,
    sizeParam: 'take',
    staleTime: FRESH_FOR,
    map: (raw) => raw as MonthRow,
    rowId: ({ employeeId }) => employeeId,
  }));
}
/** Everybody, for a file or for one date of all. Read anew, and not kept in the memory. */
export const fetchHrAttendanceMonth = (asked: MonthAsked) => fetchEveryRow<MonthRow>(MONTH, asked);

/** Which months are open and which are closed. Only for a company that closes its months (the setting CLOSE_FROM). */
export function useHrClosingMonths(enabled: boolean) {
  return useQuery({
    queryKey: hrKeys.closingMonths,
    enabled,
    staleTime: FRESH_FOR,
    queryFn: async () => unwrapData<ClosingMonth[]>((await api.get('/hr-months')).data).map(({ month, status, notClosed }): ClosingMonth => ({ month, status, notClosed })),
  });
}

/** The first day that the Owner and HR can still change, for the calendar of a window. Until the months are known that of last month. */
export function useHrFirstDay(): string {
  const closesMonths = useHrSettingKeys().data?.includes('CLOSE_FROM') === true;
  return firstDayToChange(companyToday(), useHrClosingMonths(closesMonths).data);
}
