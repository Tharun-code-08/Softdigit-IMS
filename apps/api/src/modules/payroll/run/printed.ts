import type { HrFatherOrHusband } from '@prisma/client';

/** Days of the salary month as the payslip was calculated with them. `hours`: null for somebody without typed hours. */
export type SlipDays = { month: number; employed: number; unpaid: string; hours: string | null };

/**
 * What a payslip shows beside its lines, as it was when the run was sent for review: `payslips.printed`. Days are '2027-01-31'
 * and amounts '18000.00'. Of the account and the numbers it has only the last digits. `days`: null when the payslip does not
 * hold the pay of its month.
 */
export type Printed = {
  company: string;
  name: string;
  employeeCode: string;
  relative: { who: HrFatherOrHusband | null; name: string } | null;
  designation: string | null;
  department: string | null;
  shop: string | null;
  joined: string | null;
  lastDay: string | null;
  days: SlipDays | null;
  rates: { name: string; amount: string; per: 'MONTH' | 'HOUR' }[];
  account: { way: 'BANK' | 'UPI'; ending: string | null } | null;
  uanEnding: string | null;
  esiEnding: string | null;
  leave: { name: string; taken: number; left: number }[] | null;
};
