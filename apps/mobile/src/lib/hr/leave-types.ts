import type { DayLeave, Person } from '@/lib/hr/attendance-types';
import type { EMPLOYMENT_TYPES } from '@/lib/hr/employee-status';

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
/** One line of the list. `by`: who decided or recorded it, or cancelled it. Null while it waits. */
export type LeaveListed = LeaveRow & { by: string | null };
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

export type LeaveCredit = 'YEARLY' | 'MONTHLY' | 'NONE';
export type ForWhom = (typeof EMPLOYMENT_TYPES)[number]['value'];
export type LeaveRules = {
  credit: LeaveCredit;
  /** A year, whole or half; 0 with NONE. */
  days: number;
  /** The waiting time from the joining day on. */
  afterMonths: number;
  /** Who starts during the leave year gets all days, or a share for the months that are left. */
  joining: 'ALL' | 'MONTHS_LEFT';
  /** So many days go into the next leave year; null: all of them. */
  carryOver: number | null;
  halfDays: boolean;
  /** Empty: everybody. */
  forWhom: ForWhom[];
  /** HR records it, and nobody asks for it. */
  onlyHr: boolean;
};
/** `validFrom` null: from any day. */
export type LeaveVersion = LeaveRules & { id: string; validFrom: string | null; state: 'PAST' | 'CURRENT' | 'COMING'; warnings: 'LATER_THAN_LAW'[] };
export type LeaveLeast = { days: number; afterMonths: number; carryOver: number };
/** A leave type with everything about it. */
export type LeaveTypeFull = Omit<LeaveType, 'versions'> & {
  kind: LeaveKind;
  /** Goes up with every change. Sent back, it tells the server which one this page has seen. */
  version: number;
  /** Who works here today and has it. */
  people: number;
  /** What the law gives today; null: it says nothing about this kind. */
  least: LeaveLeast | null;
  /** Newest first. Of a type that was added for a later day none holds today. */
  versions: LeaveVersion[];
};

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

export type LeaveKind = 'EARNED' | 'SICK' | 'CASUAL' | 'MATERNITY' | 'DAY_OFF_OWED' | 'UNPAID' | 'OTHER';
/** What somebody has of one type. */
export type LeaveBalance = {
  typeId: string;
  name: string;
  shortName: string;
  kind: LeaveKind;
  /** Null: days of this kind are not counted. */
  left: number | null;
  creditedThisYear: number;
  /** Leave after today, which is taken off `left` already. An older server sends nothing. */
  comingLeave?: number;
  /** Null in the first leave year. */
  fromLastYear: number | null;
};
/** `lateDays`: days off that are owed and should have been given by now. */
export type BalanceRow = Person & { balances: LeaveBalance[]; noJoiningDay: boolean; lateDays: number };
/** One line behind a balance. */
export type LeaveLine = {
  /** Null: counted, and not written down yet. */
  id: string | null;
  type: DayLeave['type'];
  day: string;
  days: number;
  kind: 'OPENING' | 'CREDIT' | 'TAKEN' | 'RETURNED' | 'ADJUSTED' | 'CARRIED_OVER' | 'LAPSED' | 'PAID_OUT';
  reason: string | null;
  giveBy: string | null;
  /** Null: the server. */
  by: string | null;
  at: string | null;
  /** The balance of the type after this line. */
  after: number;
  /** The leave behind TAKEN and RETURNED. */
  requestId?: string | null;
};
export type OpeningDays = { typeId: string; /** Null: not entered yet. */ days: number | null };
export type PersonLeave = BalanceRow & {
  /** False for the own record of somebody who is not the Owner. */
  canChange: boolean;
  /** Newest first. */
  years: number[];
  /** The one of `lines`. */
  year: { year: number; from: string; to: string };
  /** Null: nothing to enter and nothing to take back, because the person joined later. */
  opening: { day: string; days: OpeningDays[] } | null;
  /** Oldest first. */
  lines: LeaveLine[];
  /** What to put right by hand after the joining day was corrected, in sentences. A type can have more than one. */
  misplaced: { typeId: string; text: string }[];
};

/** One person in the calendar of a month. */
export type CalendarRow = Person & {
  /** Days off. */
  off: string[];
  holidays: { date: string; name: string }[];
  /** Days on which they do not work here. */
  notHere: string[];
  leave: (DayLeave & { date: string; half: 'FIRST' | 'SECOND' })[];
  /** Asked for, and nobody has decided yet. */
  waiting: (LeavePeriod & { requestId: string; type: DayLeave['type'] })[];
};

/** Why somebody is away on a day, and never which leave it is: the list can hang on a wall. */
export type Away = Pick<Person, 'employeeId' | 'name' | 'employeeCode' | 'designation'> & { why: 'LEAVE' | 'HOLIDAY' | 'OFF'; part: LeavePart };
