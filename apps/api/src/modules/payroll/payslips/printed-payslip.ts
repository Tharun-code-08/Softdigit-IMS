import type { HrFatherOrHusband } from '@prisma/client';

/** Rupees as `Decimal.toFixed(2)` writes them, such as '14250.00': a number of JSON could lose a paisa. */
export type Money = string;

/**
 * Everything that stands on the PDF of one payslip.
 *
 * For whoever fills it from the database:
 * - It is kept as JSON, so it has only texts, numbers and null. A day is '2026-11-30', a month is '2026-11'.
 * - Freeze it when the run is reviewed, and read nothing again later. Only `issue` is added when the payslip is released.
 * - Give the values as they are: payslip-html.ts escapes them and writes the amounts and dates.
 * - Nothing is added up there. The lines and the three totals must already agree.
 * - Null prints as a dash, because the law asks for the field also when the company has no value for it.
 */
export type PrintedPayslip = {
  company: {
    name: string;
    /** Address and contact, one line each, as `loadShopCompanyContext` gives them. */
    lines: string[];
    /** From `inlineUploadAsset`, when the PDF is made. The PDF is kept, so an old payslip never shows a newer logo. */
    logo: string | null;
  };
  /** The salary month. The wage period is this whole month, also for somebody who joined or left in it. */
  month: string;
  /** The type of the run. */
  type: 'MONTHLY' | 'LEAVER' | 'EXTRA';
  /** Version 2 is the first one after a correction. */
  issue: { version: number; date: string };
  employee: {
    name: string;
    code: string;
    /** `is`: null when nobody has said which of the two. */
    fatherOrHusband: { name: string; is: HrFatherOrHusband | null } | null;
    designation: string | null;
    department: string | null;
    shop: string | null;
    joinedOn: string | null;
    uan: string | null;
    esiNumber: string | null;
    /** Never more of the account than this. */
    accountLastFour: string | null;
  };
  /** In halves. `worked` is null when HR typed the days, and all three are null for somebody paid by typed hours. */
  days: { worked: number | null; paid: number | null; unpaid: number | null };
  /** What was agreed, before unpaid days. Two lines for a part that changed in the month: `from` is the first day of the new one. */
  rates: { name: string; amount: Money; per: 'MONTH' | 'HOUR'; from: string | null }[];
  earnings: PrintedLine[];
  /** Only what is taken from the person. The part of the company never stands here. */
  deductions: PrintedLine[];
  /** What the company pays on top: provident fund, pension, insurance, ESI, welfare fund. */
  paidByCompany: PrintedLine[];
  gross: Money;
  totalDeductions: Money;
  /** Never below zero: such a run cannot be reviewed. */
  net: Money;
  /**
   * One line for each type of leave, also when none was taken: the law asks for casual, sick, earned and maternity leave.
   * `taken` is in the salary month, `left` at its end, null for a type without a balance. Empty when the company keeps no
   * leave here; the page then prints these four with dashes.
   */
  leave: { name: string; taken: number; left: number | null }[];
};

export type PrintedLine = {
  /** Without the month and the hours, which are written behind it. */
  name: string;
  amount: Money;
  /** The month it belongs to, when the payslip has to say so: arrears, PF and ESI on arrears, overpaid pay. */
  month?: string;
  /** For arrears: the difference of each pay part. It can be below zero. */
  parts?: { name: string; amount: Money }[];
  /** For pay by the hour and extra time: one entry for each rate, because it can change inside the month. */
  hours?: PaidHours[];
  /** For work on a holiday: how many, and what one is paid. */
  days?: { count: string; rate: Money };
  /** The weekly day off that it pays, when that lies in the month before. */
  dayOff?: string;
};

/**
 * Whole minutes when they come from attendance, or the hours as HR typed them, with up to 2 decimals. `rate` is for one normal
 * hour and may have more decimals; `double` pays it twice.
 */
export type PaidHours = ({ minutes: number } | { hours: string }) & { rate: string; double: boolean };
