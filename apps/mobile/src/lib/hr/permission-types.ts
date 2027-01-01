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
export type PermissionStep = Omit<LeaveStep, 'before'> & { before: (PermissionTimes & { minutes: number; unpaidMinutes: number }) | null };
/** One request with all that is known about it. */
export type PermissionDetail = PermissionTimes & {
  id: string;
  person: Person;
  status: LeaveStatus;
  count: PermissionCount;
  waitingFor: Decider | null;
  reason: string;
  canChange: boolean;
  /** It waits, and whoever is signed in cannot decide about it: only the Owner can. */
  onlyOwner: boolean;
  /** Days before it stay as they are. */
  firstOpenDay: string;
  /** Oldest first. */
  steps: PermissionStep[];
};
