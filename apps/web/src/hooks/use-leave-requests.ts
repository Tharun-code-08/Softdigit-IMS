import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import type { DayLeave, Person } from './use-attendance';
import { useLeaveMutation } from './use-leave';

/** Leave of single people: what is recorded, the month, and who is away. Days are YYYY-MM-DD in the company's time zone, and half a day is 0.5. */

export type LeavePart = 'WHOLE' | 'FIRST' | 'SECOND';
export type LeaveHalf = { date: string; half: 'FIRST' | 'SECOND' };
/** A day that takes no leave. `name`: of the holiday. */
export type NotCounted = { date: string; why: 'HOLIDAY' | 'OFF'; name: string | null };
type Left = { now: number; after: number };
/** What a leave takes. */
export type LeaveCount = {
  days: number;
  unpaidDays: number;
  /** In the leave year of the first day. Null: days of this type are not counted. */
  balance: Left | null;
  /** In the leave year after it, when some of the leave lies there. */
  nextYear: Left | null;
  notCounted: NotCounted[];
};
type Period = { from: string; to: string; part: LeavePart };
type Taken = Pick<LeaveCount, 'days' | 'unpaidDays'>;
export type LeaveStatus = 'WAITING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
/** As what somebody decides, and who it is. `name`: null when their login is gone. */
export type Decider = { as: 'MANAGER' | 'HR' | 'OWNER'; name: string | null; designation: string | null };

export type LeaveRow = Person & Period & Taken & {
  id: string;
  type: DayLeave['type'];
  status: LeaveStatus;
  reason: string;
  askedAt: string;
  /** Who decided or recorded it, or cancelled it. Null while it waits. */
  by: string | null;
  /** Who has it while it waits. */
  waitingFor: Decider | null;
};
export type LeaveStep = {
  kind: string;
  at: string;
  /** Null: the server, or the person themself. */
  by: string | null;
  /** As what they did it. Of MOVED: who has it now. */
  as: Decider['as'] | null;
  /** The manager whose turn it was, when somebody else decided. */
  inPlaceOf: string | null;
  comment: string | null;
  /** MOVED: after so many days without an answer. Null when the one who had it could not decide any more. */
  days: number | null;
  /** What it was until then. */
  before: (Period & Taken) | null;
};
export type LeaveDetail = LeaveRow & {
  /** Goes up with every change. Sent back, it tells the server which one this page has seen. */
  version: number;
  canChange: boolean;
  /** Of a request that waits: what it would take now. */
  count: LeaveCount | null;
  /** It waits, and whoever is signed in cannot decide about it: only the Owner can. */
  onlyOwner: boolean;
  /** The last working day, while the person is in their notice period. */
  noticeUntil: string | null;
  /** Days before it stay as they are. */
  firstOpenDay: string;
  halves: (LeaveHalf & { paid: boolean })[];
  takenOut: string[];
  notCounted: NotCounted[];
  /** Null: days of this type are not counted. */
  left: number | null;
  /** Oldest first. */
  steps: LeaveStep[];
  /** Who else of the same shop is away on these days. */
  away: { employeeId: string; name: string; dates: string[] }[];
  /** The newest of the last 12 months. */
  past: Pick<LeaveRow, 'id' | 'type' | 'from' | 'to' | 'days' | 'status'>[];
};

const ALL = ['hr-leave'] as const;
const PATH = '/hr-leave/requests';
const nextCursorOf = (meta: unknown) => (meta as { nextCursor?: string | null } | undefined)?.nextCursor;

export type LeaveAsked = { status?: LeaveStatus; typeId?: string; shopId?: string; employeeId?: string; search?: string };

/** Newest first, page by page. */
export function useLeaveRequests({ search, ...filters }: LeaveAsked) {
  const query = useInfiniteQuery({
    queryKey: [...ALL, 'requests', { search, ...filters }],
    queryFn: async ({ pageParam }) => {
      const res = await api.get(PATH, { params: { ...filters, search: search || undefined, cursor: pageParam } });
      return { data: (res.data.data ?? []) as LeaveRow[], nextCursor: nextCursorOf(res.data.meta) };
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  // A failed refresh keeps the page, with the window that is open on it. The same below.
  return { ...query, data: query.data?.pages.flatMap((page) => page.data), isError: query.isLoadingError };
}

const readLeave = async (id: string) => apiData(await api.get(`${PATH}/${id}`)) as LeaveDetail;

export function useLeaveRequest(id: string) {
  const query = useQuery({ queryKey: [...ALL, 'request', id], queryFn: () => readLeave(id) });
  return { ...query, isError: query.isLoadingError };
}

/** RECORDED: it counts at once. FILED: it goes to whoever decides about each person, as if they had asked. */
export type RecordAs = 'RECORDED' | 'FILED';
/** With `preview` nothing is saved, and `key` and `reason` are not needed. `key`: made once for each entry, so sending it twice records it once. */
export type RecordInput = Period & { employeeIds: string[]; typeId: string; as: RecordAs; preview: boolean; key?: string; reason?: string };
/** One line for each person: done, or why not. */
export type RecordedLine = {
  employeeId: string;
  name: string;
  ok: boolean;
  code: string | null;
  problem: string | null;
  /** Of a leave or a permission that is there already. */
  details: { requestId: string; date: string } | null;
  requestId: string | null;
  count: LeaveCount | null;
  /** With FILED: who gets it. Null when it counts at once. */
  decides: Decider | null;
};
export type Recorded = { done: number; results: RecordedLine[] };

export const useRecordLeave = () =>
  useLeaveMutation(async (input: RecordInput) => apiData(await api.post(PATH, input)) as Recorded, ({ preview }) => !preview);

type Opened = { id: string; version: number };
export const useChangeLeave = () =>
  useLeaveMutation(async ({ id, ...change }: Opened & Period & { preview: boolean; reason?: string }) => apiData(await api.post(`${PATH}/${id}/change`, change)) as LeaveCount, ({ preview }) => !preview);

const takeOut = async ({ id, ...days }: Opened & { dates: string[]; reason: string }) => apiData(await api.post(`${PATH}/${id}/take-out`, days)) as { ok: true };
export const useTakeOutDays = () => useLeaveMutation(takeOut);

/** One day, from a page that shows the day and not the leave. */
export const useTakeDayBack = () =>
  useLeaveMutation(async ({ id, date, reason }: { id: string; date: string; reason: string }) => takeOut({ id, version: (await readLeave(id)).version, dates: [date], reason }));

export const useCancelLeave = () =>
  useLeaveMutation(async ({ id, ...rest }: Opened & { reason: string }) => apiData(await api.post(`${PATH}/${id}/cancel`, rest)) as { ok: true });

/** Leave and permission. `seen`: what the page showed that it takes, days or minutes. A yes needs it: when it is another number by now, nothing is decided. */
export type DecideLeaveInput = { requests: { id: string; seen?: Taken | { minutes: number; unpaidMinutes: number } }[]; decision: 'APPROVED' | 'REJECTED'; comment?: string };
/** One line for each request, in the order they were sent: done, or why not. */
export type DecidedLeave = { done: number; results: { id: string; name: string; ok: boolean; code: string | null; problem: string | null }[] };
export const useDecideLeave = () =>
  useLeaveMutation(async (input: DecideLeaveInput) => apiData(await api.post('/hr-approvals/requests/decide', input)) as DecidedLeave);

export type CalendarRow = Person & {
  /** Days off. */
  off: string[];
  holidays: { date: string; name: string }[];
  /** Days on which they do not work here. */
  notHere: string[];
  leave: (LeaveHalf & { requestId: string; type: DayLeave['type']; paid: boolean })[];
  /** Asked for, and nobody has decided yet. */
  waiting: (Period & { requestId: string; type: DayLeave['type'] })[];
};

/** One row a person, page by page. Without a shop: of all shops. */
export function useLeaveCalendar(asked: { month: string; shopId?: string }) {
  const query = useInfiniteQuery({
    queryKey: [...ALL, 'calendar', asked],
    queryFn: async ({ pageParam }) => {
      const res = await api.get('/hr-leave/calendar', { params: { ...asked, cursor: pageParam } });
      return { data: (res.data.data as { people: CalendarRow[] }).people, nextCursor: nextCursorOf(res.data.meta) };
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  return { ...query, data: query.data?.pages.flatMap((page) => page.data), isError: query.isLoadingError };
}

/** Why somebody is away, and never which leave it is: the list can hang on a wall. */
export type Away = Pick<Person, 'employeeId' | 'name' | 'employeeCode' | 'designation'> & { why: 'LEAVE' | 'HOLIDAY' | 'OFF'; part: LeavePart };

export function useAway(asked: { date: string; shopId?: string }) {
  const query = useQuery({ queryKey: [...ALL, 'away', asked], queryFn: async () => (apiData(await api.get('/hr-leave/away', { params: asked })) as { people: Away[] }).people });
  return { ...query, isError: query.isLoadingError };
}
