import type { Owed } from '@/lib/hr/owed-text';
import type { PaidHow } from '@/lib/hr/pay-types';
import type { PersonRef } from '@/lib/hr/people';

/**
 * What people owe the company: advances, pay that was too much, and deductions that did not fit. The website's hooks/use-advances. Months are
 * YYYY-MM, days YYYY-MM-DD and amounts text. The server leaves out whoever this person may not know of, without a number.
 */
export type OwedMove = {
  /** Of something paid back or given up, which can be taken back. Null: a run took it. */
  id: string | null;
  what: 'TAKEN' | 'PAID_BACK' | 'GIVEN_UP' | 'MISTAKE';
  amount: string;
  day: string | null;
  /** The month of the payslip that took it. */
  month: string | null;
  /** Null for a run that this person may not open. `ownerOnly`: the Owner's own, which nobody else is ever told of. `isApproved`: false while it is in review. An older server leaves it out. */
  run: { id: string; month: string; ownerOnly?: boolean; isApproved?: boolean } | null;
  how: string | null;
  reference: string | null;
  reason: string | null;
  by: string | null;
  /** `at`: a moment, not a day. */
  takenBack: { by: string; at: string; reason: string } | null;
};

/** One of them, with its account. */
export type OwedEntry = Owed & {
  id: string;
  employee: PersonRef;
  /** Given before the new payroll. `amount` is then what was open at its start. */
  fromBefore: boolean;
  amount: string;
  taken: string;
  paidBack: string;
  givenUp: string;
  left: string;
  /** The plan of an advance. Null for anything else. */
  monthlyCut: string | null;
  firstCut: string | null;
  nextCut: string | null;
  skipped: string[];
  /** The months of the plan that are not paid yet, also those that are skipped. */
  canSkip: string[];
  reason: string | null;
  version: number;
  mayChange: boolean;
  /** The last working day of somebody who has left. Null: they work here. */
  lastDay?: string | null;
  /** Whether a month of somebody who has left still goes into a monthly run. Only sent with a last day. */
  inMonthlyRun?: boolean;
  /** Something is left, and no run takes it by itself any more. */
  noRun?: boolean;
  /** The oldest first. */
  moves: OwedMove[];
};

/** `most`: the highest new advance. `mostCut`: the highest cut in a month. `cuts`: at most so many. `firstCuts`: the months to choose from. */
export type AdvanceLimits = { fullMonth: string; open: string; most: string; mostCut: string; cuts: number; firstCuts: string[]; /** An advance of the day makes an entry in the books. */ inBooks?: boolean };

/** The account of the books, for a day on which they are in use. */
export type WithAccount = { booksAccountId?: string };
/** What is sent, without the key: the same content again goes with the same key. */
export type NewAdvance = WithAccount & { employeeId: string; amount: string; givenOn: string; monthlyCut: string; firstCut: string; reason: string };
export type PaidBack = WithAccount & { amount: string; paidOn: string; how: PaidHow; reference: string | null };
/** `left`: the amount that was shown. Only with GIVEN_UP. */
export type Closing = { as: 'GIVEN_UP' | 'MISTAKE'; reason: string; left?: string };
