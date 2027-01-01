import type { DayLeave, Person } from '@/lib/hr/attendance-types';

/**
 * Leave as the server sends it (the website's hooks/use-leave-requests). Days are YYYY-MM-DD in the company's time zone, and
 * half a day is 0.5.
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
export type LeaveStatus = 'WAITING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
/** As what somebody decides, and who it is. `name`: null when their login is gone. */
export type Decider = { as: 'MANAGER' | 'HR' | 'OWNER'; name: string | null; designation: string | null };
/** What a yes sends back of what was on screen. */
export type SeenDays = Pick<LeaveCount, 'days' | 'unpaidDays'>;

type LeaveRow = Person & { id: string; type: DayLeave['type']; from: string; to: string; part: LeavePart; days: number; unpaidDays: number; status: LeaveStatus; reason: string; waitingFor: Decider | null };
/** One request, as far as the window that answers it shows it. */
export type LeaveDetail = LeaveRow & {
  /** Of a request that waits: what it would take now. */
  count: LeaveCount | null;
  /** The last working day, while the person is in their notice period. */
  noticeUntil: string | null;
  /** Who else of the same shop is away on these days. */
  away: { employeeId: string; name: string; dates: string[] }[];
  /** The newest of the last 12 months. */
  past: Pick<LeaveRow, 'id' | 'type' | 'from' | 'to' | 'days' | 'status'>[];
};

/** Whether the company has leave here, and the month with which its leave year starts. */
export type LeaveOn = { available: boolean; yearStart: number };
