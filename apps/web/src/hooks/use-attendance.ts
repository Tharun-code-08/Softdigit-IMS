import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import type { CheckInWay } from './use-check-in-rules';
import type { DayExtra } from './use-hr-extra';
import type { RosterDay } from './use-roster';

/** Days are YYYY-MM-DD in the company's time zone. Times are instants, only the shift and what HR types are HH:MM. */

export type HalfResult = 'PRESENT' | 'ABSENT' | 'LEAVE' | 'UNPAID_LEAVE' | 'OFF' | 'HOLIDAY';
/** Approved leave in one half of a day. `paid`: from the balance. */
export type DayLeave = { requestId: string; type: { id: string; name: string; shortName: string }; paid: boolean };
/** Approved permission. `paidMinutes`: how many of its minutes are paid at most. */
export type DayPermission = { requestId: string; from: string; to: string; paidMinutes: number };
export type LeaveHalves = { first: DayLeave | null; second: DayLeave | null };
/** What HR can set by hand. */
export type HandResult = Extract<HalfResult, 'PRESENT' | 'ABSENT' | 'UNPAID_LEAVE'>;
export type DayState =
  | 'NO_ATTENDANCE' | 'COMING' | 'FREE' | 'STARTS_LATER' | 'NOT_IN' | 'WORKING' | 'NOT_CHECKED_OUT' | 'DONE' | 'NOT_COMPLETE' | 'NO_SHIFT' | 'TO_BE_MARKED';
export type PunchMark =
  | 'OUTSIDE' | 'NO_LOCATION' | 'POOR_LOCATION' | 'FAKE_LOCATION' | 'TIME_NOT_SURE' | 'NEW_PHONE' | 'NOT_BY_PHONE' | 'FACE_DIFFERENT' | 'FACE_NOT_CHECKED' | 'FACE_NOT_REGISTERED' | 'PHOTO_MISSING' | 'AFTER_TIME' | 'SENT_LATER';
type Shop = { id: string; name: string };

/** A check-in or check-out as the phone sent it. HR never changes it, only decides whether it counts. */
export type Punch = {
  id: string;
  kind: 'IN' | 'OUT';
  /** When the tap was. */
  time: string;
  receivedAt: string;
  /** TO_CHECK counts until HR decides. REFUSED and REJECTED do not count. */
  state: 'COUNTED' | 'TO_CHECK' | 'REFUSED' | 'ACCEPTED' | 'REJECTED';
  marks: PunchMark[];
  /** The shop they were at, else the nearest one. */
  shop: Shop | null;
  place: 'AT_SHOP' | 'OUTSIDE' | 'UNKNOWN';
  /** Metres to `shop`. */
  distance: number | null;
  photo: 'NONE' | 'WAITING' | 'HERE';
  reason: string | null;
  decision: { by: string | null; at: string; reason: string | null } | null;
};

export type HandHalves = { first: HandResult | null; second: HandResult | null };
type Told = { id: string; reason: string; by: string | null; at: string };
/** The corrections of HR that count. A time that is null was not typed. */
export type Corrected = {
  times: (Told & {
    checkIn: string | null;
    checkOut: string | null;
    /** Not null when a request of the person led to it: the reason is theirs. `by`, `at` and `comment`: the yes of HR. `kept`: HR kept the correction later, as `by` and `at` beside it say. */
    request: (Pick<AskedCorrection, 'asked'> & { by: string | null; at: string; comment: string | null; kept: boolean }) | null;
  }) | null;
  /** A half is null when it was leave. */
  result: (Told & HandHalves) | null;
  /** Why HR has to look at the corrected day again. */
  lookAgain: 'NEW_CHECK_IN' | 'DAY_CHANGED' | 'TIMES_AFTER_RESULT' | null;
};

export type Day = {
  date: string;
  state: DayState;
  /** Null while open, and for work on a day without a shift. */
  first: HalfResult | null;
  second: HalfResult | null;
  kind: RosterDay['kind'];
  shift: { id: string; name: string; starts: string; ends: string; restFrom: string | null; restTo: string | null } | null;
  holiday: string | null;
  shop: Shop | null;
  way: CheckInWay;
  /** The times that count, also when HR typed them. */
  checkIn: string | null;
  checkOut: string | null;
  checkOutUntil: string | null;
  /** Closed automatically with this time. With a check-out beside it there are two times, and HR chooses. */
  closedAt: string | null;
  waitingForHr: boolean;
  /** When the work ended is not settled. The day can wait for something else. */
  endOpen: boolean;
  workedMinutes: number;
  lateMinutes: number;
  earlyMinutes: number;
  extraMinutes: number;
  /** Also of a day still to come. Null without leave, on a day off and on a holiday. A server without days of leave sends nothing here and in the three below. */
  leave?: LeaveHalves | null;
  /** Only on a day with permission. The minutes are those that the person was really away: paid ones, and the others. */
  permissions?: DayPermission[];
  permissionMinutes?: number;
  unpaidMinutes?: number;
  /** Its month is closed, and this is the day as it was then. `changed`: something came or changed since. */
  locked?: { month: string; changed: boolean };
  /** What is worked of the shift, without the half on leave and without permission at its start or its end. */
  workFrom?: string | null;
  workTo?: string | null;
  /** They worked on leave: HR takes the leave back, or keeps the day. */
  cameOnLeave?: boolean;
  punches: Punch[];
  corrected: Corrected | null;
  /** HR looked at the day and left it as it is. Null when nobody did, or once something about the day has changed. A server that cannot do this yet sends nothing. */
  kept?: { reason: string; by: string | null; at: string } | null;
};

export type Person = { employeeId: string; name: string; employeeCode: string; designation: string | null; shop: Shop | null };
/** `waiting`: the day waits for HR, or has a refused check-in HR has not decided about. */
export type DayRow = Person & { day: Day; waiting: boolean };
/** Where somebody stands on a day, each day in one place. Home counts these. */
export type DayPlace = 'IN' | 'ON_LEAVE' | 'OFF' | 'NOT_IN' | 'STARTS_LATER' | 'NO_SHIFT' | 'HR_MARKS';
/** `place` is null while attendance has not started for them. */
export type PlacedRow = DayRow & { place: DayPlace | null };
export type MonthDay =
  & Pick<Day, 'date' | 'state' | 'first' | 'second' | 'kind' | 'holiday' | 'checkIn' | 'checkOut' | 'closedAt' | 'lateMinutes' | 'workedMinutes' | 'leave'>
  & { waiting: boolean; corrected: boolean };
/** `absent` and the two of leave count each half as 0.5. A server without days of leave does not send these two. */
export type MonthRow = Person & { waiting: number; late: number; absent: number; leave?: number; unpaidLeave?: number; days: MonthDay[] };
/** What a person asked for in the phone app, which waits for HR. A time that is null in `asked` stays as it is. */
export type AskedCorrection = {
  id: string;
  asked: { checkIn: string | null; checkOut: string | null };
  /** What counted when they asked. */
  recorded: { checkIn: string | null; checkOut: string | null; closedAt: string | null };
  reason: string;
  askedAt: string;
};
/**
 * `canChange` is false for the own record and for a day that is too old. `seen` goes back with a change: when the day is
 * another one by then, the server does not save it. `extra` is null while the company does not have it, and an older server
 * sends nothing. `isOwn`: the own record, also of an Owner.
 */
export type PersonDay = DayRow & { request: AskedCorrection | null; forgottenThisMonth: number; canChange: boolean; isOwn?: boolean; mayOpenPhotos: boolean; seen: string; extra?: DayExtra | null };

export type DayRef = { employeeId: string; date: string };
export type Change =
  | { kind: 'TIMES'; checkIn?: string; checkOut?: string }
  /** Without a half that is leave. */
  | { kind: 'RESULT'; first?: HandResult; second?: HandResult };
/** One line for each day or check-in: done, or why not. `before` and `after` only for corrections, `seen` only in a preview. */
export type ResultLine = DayRef & { name: string; ok: boolean; problem: string | null; before: MonthDay | null; after: MonthDay | null; seen?: string };
export type Results = { done: number; results: ResultLine[] };

/** `undecided`: nobody had decided about them on screen. One that has a decision by now is then refused, not decided again. */
export type DecideInput = { ids: string[]; verdict: 'ACCEPTED' | 'REJECTED'; undecided: boolean; reason?: string };
/** `time` is the automatic time HR saw. */
export type ConfirmInput = { days: (DayRef & { time: string })[] };
/** The reason is needed to save, not for a preview. `seen` is that of the preview. */
export type CorrectInput = { days: (DayRef & { seen?: string })[]; change: Change; reason?: string; preview: boolean };

const ALL = ['attendance'] as const;

/** Everybody who works here that day, sorted by name. Without a shop: of all shops. `live`: read again every minute. */
export function useAttendanceDay({ date, shopId, live = false }: { date: string; shopId?: string; live?: boolean }) {
  return useQuery({
    queryKey: [...ALL, 'day', date, shopId ?? ''],
    queryFn: async () => apiData(await api.get('/attendance', { params: { date, shopId } })) as PlacedRow[],
    refetchInterval: live && 60_000,
  });
}

export type MonthAsked = { month: string; shopId?: string };

async function readMonth({ month, shopId }: MonthAsked, cursor?: string) {
  const res = await api.get('/attendance/month', { params: { month, shopId, take: 60, cursor } });
  return { data: (res.data.data ?? []) as MonthRow[], nextCursor: (res.data.meta as { nextCursor?: string | null } | undefined)?.nextCursor };
}

/** One row a person, page by page. */
export function useAttendanceMonth(asked: MonthAsked) {
  const query = useInfiniteQuery({
    queryKey: [...ALL, 'month', asked.month, asked.shopId ?? ''],
    queryFn: ({ pageParam }) => readMonth(asked, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  return {
    ...query,
    data: query.data?.pages.flatMap((page) => page.data),
    // Only a first load that failed: a failed "load more" keeps the rows on screen.
    isError: query.isLoadingError,
  };
}

/** Every row of the month, for an export. */
export async function fetchAttendanceMonth(asked: MonthAsked): Promise<MonthRow[]> {
  const rows: MonthRow[] = [];
  let cursor: string | undefined;
  do {
    const page = await readMonth(asked, cursor);
    rows.push(...page.data);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return rows;
}

/** One day of one person, for the panel. */
export function usePersonDay({ employeeId, date }: DayRef) {
  return useQuery({
    queryKey: [...ALL, 'person', employeeId, date],
    queryFn: async () => apiData(await api.get(`/attendance/people/${encodeURIComponent(employeeId)}/${date}`)) as PersonDay,
  });
}

/**
 * Changes days, then reads the days, the lists and the history again. Also after a refusal: then somebody else has often
 * changed the day. An answer is no promise that it was done: each of its lines says so.
 */
function useAttendanceMutation<Input, Result>(mutationFn: (input: Input) => Promise<Result>, changes: (input: Input) => boolean = () => true) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn,
    onSettled: (_answer, _error, input) => {
      if (!changes(input)) return;
      void qc.invalidateQueries({ queryKey: ALL });
      void qc.invalidateQueries({ queryKey: ['hr-history'] });
    },
  });
}

export const useDecidePunches = () =>
  useAttendanceMutation(async (input: DecideInput) => apiData(await api.post('/attendance/punches/decide', input)) as Results);

export const useConfirmEnds = () =>
  useAttendanceMutation(async (input: ConfirmInput) => apiData(await api.post('/attendance/ends/confirm', input)) as Results);

/** With `preview` nothing is changed, and the answer says what each day would be. */
export const useCorrectDays = () =>
  useAttendanceMutation(async (input: CorrectInput) => apiData(await api.post('/attendance/corrections', input)) as Results, (input) => !input.preview);

export const useUndoCorrection = () =>
  useAttendanceMutation(async (id: string) => apiData(await api.delete(`/attendance/corrections/${id}`)) as { ok: true });

/** The same correction once more, for the day as it is now. */
export const useKeepCorrection = () =>
  useAttendanceMutation(async ({ id, seen }: { id: string; seen: string }) => apiData(await api.post(`/attendance/corrections/${id}/keep`, { seen })) as { ok: true });

/** Leaves a day as it is: nobody worked on a holiday although there was a shift, or somebody worked on leave. */
export const useKeepDay = () =>
  useAttendanceMutation(async ({ employeeId, date, ...input }: DayRef & { reason: string; seen: string }) =>
    apiData(await api.post(`/attendance/people/${encodeURIComponent(employeeId)}/${date}/keep`, input)) as { ok: true });

/** `photo` and `face` are JPEGs as base64. All are null when nothing is there, or no longer. `face`: the registered picture, only beside a mark about the face; an older server sends nothing. */
export type OpenedPunch = { photo: string | null; face?: string | null; point: { latitude: number; longitude: number; accuracy: number } | null };

/** The photo and the map point of one check-in, on request only: the server logs each time. Never kept in the query cache. */
export async function openPunch(id: string): Promise<OpenedPunch> {
  return apiData(await api.post(`/attendance/punches/${id}/open`)) as OpenedPunch;
}

/** Tells the server about an export, before the file is made. */
export async function recordAttendanceExport(input: { from: string; to: string; shopId?: string; people: number }): Promise<void> {
  await api.post('/attendance/exported', input);
}
