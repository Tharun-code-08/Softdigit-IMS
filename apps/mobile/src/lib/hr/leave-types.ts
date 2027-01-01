import type { DayLeave, Person } from '@/lib/hr/attendance-types';

/**
 * Leave as the server sends it (the website's hooks/use-leave and use-leave-requests). Days are YYYY-MM-DD in the company's
 * time zone, and half a day is 0.5.
 */
export type LeavePart = 'WHOLE' | 'FIRST' | 'SECOND';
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
export type LeavePeriod = { from: string; to: string; part: LeavePart };
export type LeaveStatus = 'WAITING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
/** As what somebody decides, and who it is. `name`: null when their login is gone. */
export type Decider = { as: 'MANAGER' | 'HR' | 'OWNER'; name: string | null; designation: string | null };
/** What a yes sends back of what was on screen. */
export type SeenDays = Pick<LeaveCount, 'days' | 'unpaidDays'>;

/** Something that happened to a request for leave. */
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
  before: (LeavePeriod & SeenDays) | null;
};

type LeaveRow = Person & LeavePeriod & SeenDays & { id: string; type: DayLeave['type']; status: LeaveStatus; reason: string; waitingFor: Decider | null };
/** One request with all that is known about it. */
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
  halves: { date: string; half: 'FIRST' | 'SECOND'; paid: boolean }[];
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

/** Whether the company has leave here, its first day (null: not set yet), and the month with which its leave year starts. */
export type LeaveOn = { available: boolean; from: string | null; yearStart: number };

/** A leave type, as far as recording leave needs it. `versions`: its rules by date, newest first. */
export type LeaveType = { id: string; name: string; shortName: string; archived: boolean; versions: { /** Null: from any day. */ validFrom: string | null; halfDays: boolean }[] };

/** RECORDED: it counts at once. FILED: it goes to whoever decides about the person, as if they had asked. */
export type RecordAs = 'RECORDED' | 'FILED';
/** One line for each person: done, or why not. */
export type RecordedLine = {
  employeeId: string;
  name: string;
  ok: boolean;
  problem: string | null;
  /** Of a leave that is there already. */
  details: { requestId: string; date: string } | null;
  count: LeaveCount | null;
  /** With FILED: who gets it. Null when it counts at once. */
  decides: Decider | null;
};
export type Recorded = { done: number; results: RecordedLine[] };
