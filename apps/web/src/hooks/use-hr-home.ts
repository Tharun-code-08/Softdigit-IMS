import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { isOff } from './use-employee-job';
import { refusalCode } from './use-hr-settings';
import type { Owed } from './use-advances';
import type { RunType } from './use-payroll';

/** Days are YYYY-MM-DD and months YYYY-MM in the company's time zone. Moments are instants. */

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
  type?: 'MONTHLY' | 'LEAVER' | 'EXTRA';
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
  leaverLogins: { text: string; to: string } | null;
};
/** A block that is null cannot be shown: it is switched off, or not for this person. */
export type HrHome = {
  date: string;
  at: string;
  owner: OwnerHome | null;
  /** Attendance is switched on, so `useHrToday` has an answer. */
  attendance: boolean;
  /** Null when nothing is missing. */
  setup: { missing: number } | null;
  /** Null for somebody who may not change staff records. What such a person sees is on the pages of payroll. */
  people: { working: number; onNotice: number; joined: number; leaving: number } | null;
  /** With attendance, the phones that wait and those who do not agree are null: they stand in Approvals, and nothing is counted twice. */
  phoneApp: { joined: number; invited: number; expired: number; notInvited: number; blocked: number; phonesWaiting: number | null } | null;
  documents: { over: number; soon: number; people: NameList } | null;
  notice: { unread: number; notAgreed: NameList | null; accountAfterNo: NameList } | null;
  notReady: { withoutAccount: NameList; withoutPay: NameList } | null;
  /** People who have left and have no finished leaver run for their last day. For whoever sees salaries; an older server leaves it out. */
  lastPays?: LastPay[] | null;
  /** What no monthly run takes by itself any more, at most 20 of the `count`. This and the next one as `lastPays`. */
  openDebts?: { count: number; debts: OpenDebt[] } | null;
  /** Runs that are paid, with who still waits for a payslip of them. */
  payslipsLeft?: { id: string; month: string; type: RunType; ownerOnly: boolean; left: NameList }[] | null;
};
/** `lastDay`: of somebody who has left. Null: no month that is still to be paid takes a cut of the advance. */
export type OpenDebt = Pick<Owed, 'id' | 'kind' | 'month' | 'part' | 'givenOn' | 'left'> & { employee: Named; lastDay: string | null };
/** `payOpen`: no run has paid a month of them yet. False: the pay is done, and unused leave, notice pay or gratuity can still be open. */
export type LastPay = { id: string; name: string; lastDay: string; due: string; payOpen: boolean };
/** Why somebody has no Home: the company does not have it, or it is not for them. */
export type NoHome = 'OFF' | 'READ_ONLY';

export type TodayCounts = { in: number; /** Part of `in`. */ late: number; notIn: number; onLeave: number | null; startsLater: number; off: number; noShift: number; hrMarks: number };
export type HrToday = {
  date: string;
  at: string;
  counts: TodayCounts;
  /** They work where attendance has not started, and are in no number. */
  notStarted: number;
  /** Without a shop: the people who have none. */
  shops: (TodayCounts & { shop: Named | null })[];
};

/** Never an old number: asked again each time the page is opened or comes to the front, and every minute there. */
export const FRESH = { staleTime: 0, refetchOnMount: 'always', refetchOnWindowFocus: 'always', refetchInterval: 60_000 } as const;

export function useHrHome(enabled = true) {
  const query = useQuery({
    queryKey: ['hr-home'],
    queryFn: async (): Promise<HrHome | NoHome> => {
      try {
        return apiData(await api.get('/hr-home')) as HrHome;
      } catch (error) {
        if (isOff(error)) return 'OFF';
        if (refusalCode(error) === 'PEOPLE_READ_ONLY') return 'READ_ONLY';
        throw error;
      }
    },
    enabled,
    ...FRESH,
  });
  // A failed refresh keeps what is shown.
  return { ...query, isError: query.isLoadingError };
}

/** How many people are in, for everybody and by shop. Null when Home was switched off meanwhile. */
export function useHrToday(enabled = true) {
  const query = useQuery({
    queryKey: ['hr-home', 'today'],
    queryFn: async () => {
      try {
        return apiData(await api.get('/hr-home/today')) as HrToday;
      } catch (error) {
        if (isOff(error)) return null;
        throw error;
      }
    },
    enabled,
    ...FRESH,
  });
  return { ...query, isError: query.isLoadingError };
}
