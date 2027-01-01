import type { PersonRef } from '@/lib/hr/people';

/**
 * What somebody types for a person and a month of the new payroll, as the server sends it. The website's hooks/use-pay-inputs. Months are
 * YYYY-MM. Numbers and amounts travel as text, so that none is rounded.
 */

export const NUMBER_KINDS = ['UNPAID_DAYS', 'HOURS', 'EXTRA_HOURS', 'HOLIDAYS_WORKED', 'FREE_DAYS'] as const;
export type NumberKind = (typeof NUMBER_KINDS)[number];
export type AmountKind = 'EARNING' | 'DEDUCTION' | 'ARREARS_BY_HAND' | 'INCOME_TAX' | 'COURT_ORDER' | 'NOTICE_PAY' | 'GRATUITY';
/** With an amount, or PF of an earlier month, whose amounts the server knows. */
export type MoneyKind = AmountKind | 'PF_MISSED';
/** From these the server works out what unused leave is worth in a last pay. EARLIER: of the last month with work, when none of the months that count has any. */
export const LEAVE_KINDS = ['LEAVE_DAYS', 'DAYS_WORKED', 'PAY_BEFORE', 'EARLIER_DAYS', 'EARLIER_PAY'] as const;
export type LeaveKind = (typeof LEAVE_KINDS)[number];
/** Who pays the share of the employee of PF that was missed. */
export type PfMissedPayer = 'COMPANY' | 'EMPLOYEE';

export type PayInput = {
  id: string;
  /** LEAVE_OUT: the person is not in the monthly run. HOLD: the salary is made as usual, and waits until somebody releases it. Neither has an amount or a number. */
  kind: NumberKind | MoneyKind | LeaveKind | 'LEAVE_OUT' | 'HOLD';
  component: { id: string; name: string } | null;
  /** One of the two, by the kind. */
  amount: string | null;
  number: string | null;
  /** Only with PF of an earlier month. The reference: only when the employee pays. */
  missedMonth?: string | null;
  paidBy?: PfMissedPayer | null;
  consentReference?: string | null;
  /** Null: why somebody is left out, or why a salary is held, is only for the Owner and HR. */
  reason: string | null;
  by: string;
  /** A moment. */
  at: string;
};

/** How far the month of a person is. NOT_PAID: its run is finished without them. */
export type MonthState = 'OPEN' | 'NOT_PAID' | 'IN_REVIEW' | 'APPROVED';
export type MissedPf = { month: string; employee: string; company: string };
/** The days of somebody as they were closed. `untimedDays`: working days before attendance began, of which the hours and the unpaid days are typed. */
export type ClosedDays = { openDays: number; untimedDays: number; unpaidDays: number; missedMinutes: number; normalMinutes: number; permissionMinutes: number; extraMinutes: number; holidaysWorked: number; isAbsent: boolean };

export type InputPerson = {
  employee: PersonRef;
  /** Whether whoever is signed in may change something here. */
  mayType: boolean;
  /** 0: the person is only here because something is typed. */
  employedDays: number;
  /** The numbers that count for this person. */
  takes: NumberKind[];
  /** The days on which extra hours, holidays worked and free days do not count, when these are only some of the days. */
  withoutExtras: { from: string; to: string }[];
  /** In the order in which they were typed. */
  inputs: PayInput[];
  /** Finished months for which PF is missing, with the share of each side. */
  missedPf?: MissedPf[];
  state?: MonthState;
  /** A number was typed after the approval. */
  changedAfter?: boolean;
  /** The last working day of somebody who has left. Null: they work here. */
  lastDay?: string | null;
  /** Whether a month of somebody who has left still goes into a monthly run. Only sent with a last day. */
  inMonthlyRun?: boolean;
  /** Too much was paid, and no run takes it back. Only the Owner is told, and only for a month of their own run. */
  collectOutside?: string | null;
  /** The days as they were closed, in place of the numbers above. Null: they are typed. */
  closed?: ClosedDays | null;
  /** Only with maternity leave in a month whose days come from attendance, and for whoever decides. `paidBy` null: nobody has said it. */
  maternity?: { paidBy: 'COMPANY' | 'ESI' | null; version: number } | null;
};

/**
 * Of a leaver run. `left`: the days by the leave here; null when it is not in use. `months`: in which the days worked count. `before`: those
 * whose pay has to be typed; null: none. `isAsked` false: an earlier leaver run has asked, and more can still be typed.
 */
export type UnusedLeave = { isAsked?: boolean; left: string | null; months: { from: string; to: string }; before: { from: string; to: string } | null };
/** What is typed for one person of a leaver or an extra run, and counts in this run alone. */
export type RunTyped = { employeeId: string; takes: (LeaveKind | MoneyKind)[]; inputs: PayInput[]; /** Null in an extra run. */ leave: UnusedLeave | null };

/** `run`: only when a leaver or an extra run was asked for. `months`: those that it can pay. `daysFrom` null: nobody has chosen yet. */
export type PayInputs = { month: string; daysFrom?: 'TYPED' | 'ATTENDANCE' | null; people: InputPerson[]; run?: { months: string[]; people: RunTyped[] } };
