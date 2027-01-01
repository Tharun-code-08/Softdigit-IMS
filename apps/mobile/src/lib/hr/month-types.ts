import type { DayRef, HalfResult, HandResult, Person } from '@/lib/hr/attendance-types';

/** Closing a month, as the server sends it (the website's hooks/use-hr-months). A month is YYYY-MM. */

export const OPEN_KINDS = ['REQUEST', 'CHECK_IN', 'NEW_PHONE', 'CHECK_OUT', 'DAY', 'EXTRA_TIME', 'HOLIDAY_WORK'] as const;
export type OpenKind = (typeof OPEN_KINDS)[number];

type WhyNot = { code: string; text: string };
export type ClosingMonth = {
  month: string;
  /** PAID: closed, and its own pay run has paid somebody. */
  status: 'OPEN' | 'LOCKED' | 'PAID';
  /** Sent back when the month is opened again. */
  version: number | null;
  lockedAt: string | null;
  lockedBy: string | null;
  /** How many were closed with it. */
  people: number | null;
  /** How many were closed by themselves, such as somebody who left. */
  closedAlone: number;
  run: 'DRAFT' | 'REVIEW' | 'APPROVED' | 'PAID' | null;
  /** Null: it can be closed once nothing is open in it, or opened again. */
  whyNotLock: WhyNot | null;
  whyNotReopen: WhyNot | null;
  /** Whether paid days of it can be changed, also when a later payroll has paid it. An older server leaves it out. */
  canChangePaidDays?: boolean;
  /** Of a closed month: who has days in it that are not closed, such as somebody who was added late. */
  notClosed: string | null;
};

/** Something to settle before a month can be closed. `requestId`: of a request for leave or permission. */
export type OpenLine = DayRef & { name: string; employeeCode: string; code: OpenKind; about: 'CORRECTION' | 'LEAVE' | 'PERMISSION' | null; requestId: string | null; state: string | null };
/** `counts`: of all of it, whatever kind was asked for. */
export type OpenLinesPage = { counts: Partial<Record<OpenKind, number>>; lines: OpenLine[]; nextCursor: number | null };

/** A day that HR changed after its month was paid. */
export type PaidDay = { id: string; date: string; first: HandResult; second: HandResult; reason: string; at: string; by: string | null };
/** Half a day is 0.5, and everything else is minutes. */
export type ClosedPerson = Person & {
  sums: { days: Record<HalfResult, number>; withoutAttendance: number; worked: number; normal: number; extra: number; permission: number; overLimit: number; missed: number; holidaysWorked: number; daysWorked: number };
  leave: { typeId: string; name: string; shortName: string; credited: number; taken: number; left: number }[];
  closedAlone: boolean;
  paidDays: PaidDay[];
};

/** What the pay reads of a day, of which the page shows only a part. */
export type PayDay = { unpaidHalves: number; absentHalves: number; normalMinutes: number };
export type PaidChange = { before: PayDay; after: PayDay };
