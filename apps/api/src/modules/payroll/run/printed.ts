import type { HrFatherOrHusband } from '@prisma/client';

/**
 * What is printed on a payslip beside its lines, as it is when the run is sent for review. No database here. It is kept as JSON, so it
 * has only texts, numbers and null; a day is '2027-01-31'. What changes later does not change it.
 */
export type Printed = {
  company: string;
  name: string;
  employeeCode: string;
  fatherOrHusband: { name: string; is: HrFatherOrHusband | null } | null;
  designation: string | null;
  department: string | null;
  shop: string | null;
  joined: string | null;
  /** As it was known then, in whatever month it lies. */
  lastDay: string | null;
  days: SlipDays;
  /** The earnings as they were agreed for the last day of the person in the month. */
  rates: { name: string; amount: string; per: 'MONTH' | 'HOUR' }[];
  /** `ending`: of an account number the last digits, never more. */
  account: { way: 'BANK' | 'UPI'; ending: string | null } | null;
  uanEnding: string | null;
  esiEnding: string | null;
  /** Null: no leave is kept here yet. */
  leave: PrintedLeave[] | null;
};
/** The days of the month, and on how many of them the person worked here. `hours`: null when none are behind the pay. */
export type SlipDays = { month: number; employed: number; unpaid: string; hours: string | null };
/** `taken`: in the month. `left`: on the last day of the person in it, before leave that lies ahead; null for days that are not counted. */
type PrintedLeave = { name: string; taken: number; left: number | null };
