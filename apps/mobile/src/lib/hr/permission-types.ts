import type { Person } from '@/lib/hr/attendance-types';
import type { Decider, LeaveStatus, LeaveStep } from '@/lib/hr/leave-types';

/** Permission to be away for some of a shift (the website's hooks/use-hr-permission). Times are HH:MM by the clocks of the company. */
export type PermissionTimes = { date: string; from: string; to: string };
/** What a permission takes. */
export type PermissionCount = {
  /** Without the rest. */
  minutes: number;
  /** Of the month, without this one and with it. */
  used: number;
  usedAfter: number;
  perMonth: number;
  longestMinutes: number;
  /** Null within both limits. `minutes`: those above them. */
  over: { why: 'TOO_LONG' | 'MONTH_USED'; minutes: number } | null;
};
export type OverChoice = 'UNPAID' | 'HALF_DAY_LEAVE';
/** Half a day of leave in place of time without pay. `decides`: leave can go to somebody else than permission. */
export type HalfDay = { typeId: string; shortName: string; left: number | null; part: 'FIRST' | 'SECOND'; unpaidDays: number; decides?: Decider | null };
/** What a permission that is entered here would take. `halfDay` null: half a day of leave cannot stand for it. `decides` null: it counts at once. */
export type PermissionPreview = Omit<PermissionCount, 'over'> & { over: (NonNullable<PermissionCount['over']> & { halfDay: HalfDay | null }) | null; decides: Decider | null };
/** `id`: null for a preview. */
export type PermissionSaved = { id: string | null; count: PermissionPreview };

/** One person in a month, with what they asked for. `left`: how many more can be paid. */
export type PermissionRow = Person & { used: number; left: number; requests: (PermissionTimes & { id: string; status: LeaveStatus; count: PermissionCount; waitingFor: Decider | null })[] };

export type PermissionStep = Omit<LeaveStep, 'before'> & { before: (PermissionTimes & { minutes: number; unpaidMinutes: number }) | null };
/** One request with all that is known about it. */
export type PermissionDetail = PermissionTimes & {
  id: string;
  person: Person;
  status: LeaveStatus;
  count: PermissionCount;
  waitingFor: Decider | null;
  reason: string;
  /** Goes up with every change. Sent back, it tells the server which one this page has seen. */
  version: number;
  canChange: boolean;
  /** It waits, and whoever is signed in cannot decide about it: only the Owner can. */
  onlyOwner: boolean;
  /** Days before it stay as they are. */
  firstOpenDay: string;
  /** Oldest first. */
  steps: PermissionStep[];
};
