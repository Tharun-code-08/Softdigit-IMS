import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import type { HalfDay, Person } from './use-attendance';
import { LEAVE, useLeaveMutation } from './use-leave';

/** Leave that is recorded, and who is away. Days on a calendar are YYYY-MM-DD, in the company's time zone. */

/** Half a day is only for a leave of one day. */
export type LeavePart = 'WHOLE' | HalfDay;
export type LeaveStatus = 'APPROVED' | 'CANCELLED';
type TypeName = { id: string; name: string; shortName: string };
type Dates = { from: string; to: string; part: LeavePart };
type Days = { days: number; unpaidDays: number };

export type LeaveRow = Person & Dates & Days & {
  id: string;
  type: TypeName;
  status: LeaveStatus;
  reason: string;
  askedAt: string;
  /** Who recorded it, or cancelled it. Null: a former user. */
  by: string | null;
};
/** A day inside the leave that takes no leave. `name`: of the holiday. */
export type NotCounted = { date: string; why: 'HOLIDAY' | 'OFF'; name: string | null };
export type LeaveStep = {
  kind: 'RECORDED' | 'CHANGED' | 'RECOUNTED' | 'CANCELLED' | (string & {});
  at: string;
  /** Null: the server, or a former user. */
  by: string | null;
  comment: string | null;
  /** What it was until then. */
  before: (Dates & Days) | null;
};
export type LeaveDetail = LeaveRow & {
  /** Goes up with every change. Sent back, it tells the server which one this page has seen. */
  version: number;
  canChange: boolean;
  /** Days before this one stay as they are. */
  firstOpenDay: string;
  /** What counts as leave, oldest first. */
  halves: { date: string; half: HalfDay; paid: boolean }[];
  takenOut: string[];
  notCounted: NotCounted[];
  /** Of this type, as in the balances. Null: days of this kind are not counted. */
  left: number | null;
  /** Oldest first. */
  steps: LeaveStep[];
  /** Of the same shop, on the days of this leave. */
  away: { employeeId: string; name: string; dates: string[] }[];
  past: (Pick<LeaveRow, 'id' | 'type' | 'status'> & Dates & Days)[];
};

type NowAndAfter = { now: number; after: number };
/** What a leave takes. */
export type LeaveCount = Days & {
  /** The lowest balance until the end of the leave year. Null: days of this kind are not counted. */
  balance: NowAndAfter | null;
  /** The same for the next leave year, when the leave goes into it. */
  nextYear: NowAndAfter | null;
  notCounted: NotCounted[];
};
/** One line for each person: recorded, or why not. In a preview: whether it can be, and what it takes. */
export type RecordedLine = { employeeId: string; name: string; ok: boolean; problem: string | null; requestId: string | null; count: LeaveCount | null };
export type Recorded = { done: number; results: RecordedLine[] };

const PATH = '/hr-leave/requests';

export type LeaveFilters = { status?: LeaveStatus; typeId?: string; employeeId?: string; shopId?: string; search?: string };

/** What was recorded last comes first, page by page. */
export function useLeaveRequests(filters: LeaveFilters) {
  const query = useInfiniteQuery({
    queryKey: [...LEAVE, 'requests', filters],
    queryFn: async ({ pageParam }) => {
      const res = await api.get(PATH, { params: { ...filters, search: filters.search || undefined, cursor: pageParam } });
      return { data: (res.data.data ?? []) as LeaveRow[], nextCursor: (res.data.meta as { nextCursor?: string | null } | undefined)?.nextCursor };
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  // A failed refresh keeps the page, with the window that is open on it. The same below.
  return { ...query, data: query.data?.pages.flatMap((page) => page.data), isError: query.isLoadingError };
}

export function useLeaveRequest(id: string) {
  const query = useQuery({ queryKey: [...LEAVE, 'request', id], queryFn: async () => apiData(await api.get(`${PATH}/${encodeURIComponent(id)}`)) as LeaveDetail });
  return { ...query, isError: query.isLoadingError };
}

export type LeaveOfDay = { requestId: string; type: TypeName; date: string; half: HalfDay; paid: boolean };
/** `off`, `holidays` and `notHere`: the days without work, and those before somebody came or after they left. */
export type CalendarPerson = Person & { off: string[]; holidays: { date: string; name: string }[]; notHere: string[]; leave: LeaveOfDay[] };

/** Everybody who works here in the month, by name, page by page. */
export function useLeaveCalendar({ month, shopId }: { month: string; shopId?: string }) {
  const query = useInfiniteQuery({
    queryKey: [...LEAVE, 'calendar', month, shopId ?? ''],
    queryFn: async ({ pageParam }) => apiData(await api.get('/hr-leave/calendar', { params: { month, shopId, cursor: pageParam } })) as { people: CalendarPerson[]; nextCursor: string | null },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  return { ...query, data: query.data?.pages.flatMap(({ people }) => people), isError: query.isLoadingError };
}

/** `why` says no more than that, not which leave: the page is for a wall. */
export type AwayPerson = Omit<Person, 'shop'> & { why: 'LEAVE' | 'HOLIDAY' | 'OFF'; part: LeavePart };
export function useAway({ date, shopId }: { date: string; shopId?: string }) {
  const query = useQuery({
    queryKey: [...LEAVE, 'away', date, shopId ?? ''],
    queryFn: async () => apiData(await api.get('/hr-leave/away', { params: { date, shopId } })) as { date: string; shop: { id: string; name: string } | null; people: AwayPerson[] },
  });
  return { ...query, isError: query.isLoadingError };
}

export type RecordLeaveInput = Dates & { employeeIds: string[]; typeId: string; preview: boolean; reason?: string; /** Made once for each window, so sending it twice records it once. */ key?: string };
/** With `preview` nothing is saved, and the answer says what it would take. */
export const useRecordLeave = () =>
  useLeaveMutation(async (input: RecordLeaveInput) => apiData(await api.post(PATH, input)) as Recorded, ({ preview }) => !preview);

type Opened = { id: string; version: number };
const change = async ({ id, ...body }: Opened, step: string) => apiData(await api.post(`${PATH}/${encodeURIComponent(id)}/${step}`, body)) as unknown;

export const useChangeLeave = () =>
  useLeaveMutation(async (input: Opened & Dates & { preview: boolean; reason?: string }) => (await change(input, 'change')) as LeaveCount, ({ preview }) => !preview);

/** Days on which they worked after all. */
export const useTakeOutLeave = () => useLeaveMutation((input: Opened & { dates: string[]; reason: string }) => change(input, 'take-out'));

export const useCancelLeave = () => useLeaveMutation((input: Opened & { reason: string }) => change(input, 'cancel'));
