import type { EsiDecision, EsiKind, OpenCover, OpenTax, PartType, PayChange, PfDecision, PfKind } from '@/lib/hr/pay-types';

/**
 * What one person is paid, where it goes, and who is in PF and in ESI: the website's hooks/use-employee-pay, use-bank-accounts and the pay
 * lines of use-payroll. What other parts of payroll read too stands in lib/hr/pay-types. Months are YYYY-MM and days YYYY-MM-DD.
 */

/** What one part pays from a day on. Both payrolls send these lines. Its days come with a time behind them that says nothing. */
export type StructureLine = {
  id: string;
  componentId: string;
  /** With PERCENT `amount` is a percentage. */
  unit?: 'AMOUNT' | 'PERCENT';
  amount: string;
  effectiveFrom: string;
  /** The last day it is paid; null while it has no end. */
  effectiveTo: string | null;
  /** What the amount is for. It stays as it was typed when the pay basis of the person changes. */
  payType: 'MONTHLY' | 'HOURLY';
  /** ENDED: the last line of a part that is no longer paid. */
  state: 'CURRENT' | 'UPCOMING' | 'ENDED';
  component: { id: string; code: string; name: string; type: PartType; isStatutory?: boolean; percentOf?: { name: string } | null };
};
/** The same with the new payroll. */
export type PayLine = StructureLine & {
  unit: 'AMOUNT' | 'PERCENT';
  /** The name of the part that it is a percentage of. */
  percentOf: string | null;
  /** What a percentage comes to; null when its other part is not paid then. */
  inRupees: string | null;
  reason: string | null;
  by: string | null;
};

/** Professional tax of a half-year, which is named by its first day. Amounts are whole rupees, `taken` is text. */
export type HalfYearTax = {
  halfYear: string;
  /** The month whose pay it is taken from, unless it was moved to `notBefore`. Null: none any more. */
  dueWith: string | null;
  /** The month whose pay takes the next of it, or would once it is decided. Null: nothing more is taken. */
  takenWith: string | null;
  place: string | null;
  income: number | null;
  /** Null: somebody has to say it. */
  amount: number | null;
  /** Where somebody has to confirm it. */
  proposal: number | null;
  /** Whether somebody picked the amount. */
  chosen: boolean;
  open: OpenTax | null;
  why: string;
  /** The page of the website where something else than a choice is missing. */
  link: string | null;
  /** Null: nobody has said, or it is not told. */
  taken: string | null;
  laterMonths: string[];
  notBefore: string | null;
  /** Whether taking the choice back changes something. */
  canTakeBack: boolean;
  /** An amount that somebody chose and that does not count any more. */
  outdated: number | null;
  reason: string | null;
  /** Null: nobody has decided. */
  by: string | null;
  at: string | null;
  /** By the income of half a year. `upTo` null: above the last limit. */
  amounts: { upTo: number | null; amount: number }[];
  /** Only for the Owner, who alone decides about it: a rest is taken only once the Owner chooses the amount. */
  settled?: boolean;
  /** Only for the Owner: what the own runs took. */
  ownTook?: string;
};
export type EmployeeTax = { free: boolean; /** The newest first. */ halfYears: HalfYearTax[] };

/** `ptFreeReason`: left out by an older server, which does not know it. */
export type PayFacts = { disabilityFrom: string | null; notPaidFrom: string | null; notPaidReason: string | null; ptFreeReason?: string | null };

/** For everybody but the Owner and HR `version` is 0, and `facts`, `esi`, `tax`, each `open` and each reason of a decision are null. */
export type EmployeePay = {
  /** One for every decision and fact of the person. It goes back with each of them. Pay lines have none. */
  version: number;
  /** Whether this person decides here about PF, ESI, tax and the facts. Setting pay needs less. */
  canChange: boolean;
  payType: 'MONTHLY' | 'HOURLY';
  /** From this month on the new payroll makes the runs; null: it has not been started. */
  firstMonth: string | null;
  lines: PayLine[];
  /** The pay of a whole month as it is on `day`. Null without pay, and while a part has no kind. `hours`: of how many, for pay per hour. */
  wholeMonth: { day: string; pay: string; wages: string | null; hours: number | null } | null;
  withoutKind: string[];
  /** Null: the company is not registered. Decisions come newest first. */
  pf: { covers: PfDecision[]; open: OpenCover<PfKind> | null } | null;
  esi: { covers: EsiDecision[]; open: OpenCover<EsiKind> | null } | null;
  /** False for everybody but the Owner and HR: nobody else is told anything about ESI of a person. */
  tellsEsi: boolean;
  facts: PayFacts | null;
  tax?: EmployeeTax | null;
  /** Whether a change of pay by this person would wait for the Owner. */
  waits?: boolean;
  /** What waits, and what the Owner refused in the last 30 days, newest first. */
  changes?: PayChange[];
};

/** The proposals of one person as they were shown. Null: nothing to accept. */
export type AcceptedPerson = {
  employeeId: string;
  version: number;
  pf: { month: string; cover: PfKind } | null;
  esi: { month: string; cover: EsiKind; until: string | null } | null;
  tax?: { halfYear: string; amount: number; month?: string };
};
/** 200 does not mean that it was done: `left` has everybody who was not saved, with the reason. */
export type CoversAccepted = { saved: number; left: { employeeId: string; text: string }[] };

/** A person can have both at the same time, so each has lines of its own. */
export type AccountWay = 'BANK' | 'UPI';
export type AccountLine = {
  id: string;
  way: AccountWay;
  /** For each way at most one is CURRENT. */
  state: 'CURRENT' | 'COMING' | 'PAST';
  /** Null: it was there before accounts had a first day. */
  from: string | null;
  /** Null here and in the next three: there is none from that day. */
  holder: string | null;
  /** Only the end of the number, as in •••• 6789. */
  account: string | null;
  ifsc: string | null;
  upi: string | null;
  /** Null: taken over from the record of the person. */
  by: string | null;
  /** A moment, not a day. */
  at: string;
};
export type BankAccounts = {
  /** That of the person. It goes with every change, so that nobody writes over what somebody else has saved meanwhile. */
  version: number;
  /** False without the right, and on one's own record. */
  canChange: boolean;
  /** Whether the person has said yes to the bank text of the privacy notice. While it is missing, an account can only be ended or taken back. */
  yes: 'NOT_NEEDED' | 'GIVEN' | 'MISSING';
  /** Newest first. */
  lines: AccountLine[];
  /** Whether a change by this person would wait for the Owner. It says nothing about the change that was just sent. */
  waits?: boolean;
  /** What waits, and what the Owner refused in the last 30 days, newest first. */
  changes?: PayChange[];
  /** Only after saving what counts already: a change that was waiting was taken back with it. */
  takenBack?: boolean;
};
