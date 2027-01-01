import type { Owed } from '@/lib/hr/owed-text';
import type { RunType } from '@/lib/hr/payroll-format';

/**
 * HR home as the server sends it (the website's hooks/use-hr-home). Days are YYYY-MM-DD and months YYYY-MM in the company's
 * time zone. Moments are instants.
 */

export type Named = { id: string; name: string };
/** `people` are at most 20 of the `count`. */
export type NameList = { count: number; people: Named[] };
/** `ownerOnly`: the Owner's own run, which opens by its id. An older server leaves out both. */
export type RunSince = {
  month: string;
  since: string | null;
  id?: string;
  ownerOnly?: boolean;
  /** LEAVER: the last pay of `people`. EXTRA: a run beside the monthly one, for `people`. */
  type?: RunType;
  people?: Named[];
  /** Of an approved run with payments: when they were due, null for a run without such a day, how many are still to be paid, and how many are held. */
  due?: string | null;
  open?: number;
  held?: number;
};
export type HomeRun = {
  month: string;
  status: 'DRAFT' | 'REVIEW' | 'APPROVED' | 'PAID';
  /** Null while the payslips are not made. */
  people: number | null;
  net: string | null;
  /** How much more than in the run before it; below zero is less. */
  before: { month: string; people: number; net: string } | null;
};
export type HrChanged = { id: string; action: string; thing: string | null; by: string; at: string };
export type OwnerHome = {
  needsYou: RunSince[];
  run: HomeRun | null;
  late: RunSince[];
  /** The last approval of a payroll run, where `look` and `hrChanged` begin. `month` is null when there was none: 30 days ago. */
  since: { at: string; day: string; month: string | null };
  look: {
    added: NameList;
    left: NameList;
    bank: NameList;
    pay: NameList;
    /** Salary components that somebody ended for everybody. */
    endedParts: { count: number; parts: { part: string; lastDay: string }[] };
    /** People who have the same mobile number, as it is now. */
    sameNumber: { count: number; numbers: NameList[] };
  };
  hrChanged: { count: number; lines: HrChanged[] };
  /** `to`: the address of the website. */
  leaverLogins: { text: string; to: string } | null;
};
/** A block that is null cannot be shown: it is switched off, or not for this person. */
export type HrHome = {
  date: string;
  at: string;
  owner: OwnerHome | null;
  /** Attendance is switched on, so there are numbers of today. */
  attendance: boolean;
  /** Null when nothing is missing. */
  setup: { missing: number } | null;
  /** Null for somebody who may not change staff records. */
  people: { working: number; onNotice: number; joined: number; leaving: number } | null;
  /** With attendance, the phones that wait and those who do not agree are null: they stand in Approvals, and nothing is counted twice. */
  phoneApp: { joined: number; invited: number; expired: number; notInvited: number; blocked: number; phonesWaiting: number | null } | null;
  documents: { over: number; soon: number; people: NameList } | null;
  notice: { unread: number; notAgreed: NameList | null; accountAfterNo: NameList } | null;
  notReady: { withoutAccount: NameList; withoutPay: NameList } | null;
  /** People who have left and have no finished leaver run for their last day. An older server leaves out this and the next two. */
  lastPays?: LastPay[] | null;
  /** What no monthly run takes by itself any more, at most 20 of the `count`. */
  openDebts?: { count: number; debts: OpenDebt[] } | null;
  /** Runs that are paid, with who still waits for a payslip of them. */
  payslipsLeft?: PayslipsLeft[] | null;
};
/** `lastDay`: of somebody who has left. Null: no month that is still to be paid takes a cut of the advance. */
export type OpenDebt = Owed & { id: string; left: string; employee: Named; lastDay: string | null };
/** `payOpen`: no run has paid a month of them yet. False: the pay is done, and unused leave, notice pay or gratuity can still be open. */
export type LastPay = { id: string; name: string; lastDay: string; due: string; payOpen: boolean };
export type PayslipsLeft = { id: string; month: string; type: RunType; ownerOnly: boolean; left: NameList };
/** Why somebody has no Home: the company does not have it, or it is not for them. */
export type NoHome = 'OFF' | 'READ_ONLY';

/** `late`: part of `in`. `onLeave`: null while nobody can have leave. */
export type TodayCounts = { in: number; late: number; notIn: number; onLeave: number | null; startsLater: number; off: number; noShift: number; hrMarks: number };
/** Without a shop: the people who have none. */
export type ShopToday = TodayCounts & { shop: Named | null };
export type HrToday = {
  date: string;
  at: string;
  counts: TodayCounts;
  /** They work where attendance has not started, and are in no number. */
  notStarted: number;
  shops: ShopToday[];
};
