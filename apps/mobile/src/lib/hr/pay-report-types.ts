import type { RunType } from '@/lib/hr/payroll-format';
import type { PartType } from '@/lib/hr/pay-types';
import type { ShopRef } from '@/lib/hr/shop-types';

/** The reports about pay, from the approved payroll runs, as the server sends them. The website's hooks/use-pay-reports. Months are YYYY-MM, amounts text. */

/** `shopId`: left out for every shop. */
export type PayReportAsked = { from: string; to: string; shopId?: string };

export type RegisterRow = {
  /** Of the payslip. */
  id: string;
  employeeId: string;
  name: string;
  employeeCode: string;
  month: string;
  type: RunType;
  shop: ShopRef | null;
  /** One for each column. Null: the payslip has no such line. */
  amounts: (string | null)[];
  gross: string;
  deductions: string;
  net: string;
};
export type RegisterColumn = { type: PartType; name: string };
export type Register = { columns: RegisterColumn[]; rows: RegisterRow[]; totals: Pick<RegisterRow, 'gross' | 'deductions' | 'net'> };

/** The parts that the company pays on top are null where only the payroll of before paid, which does not know them. */
export type ShopCost = {
  shop: ShopRef | null;
  people: number;
  gross: string;
  /** Pay of earlier months that was too much. An older server leaves it out. */
  takenBack?: string;
  pf: string | null;
  pension: string | null;
  insurance: string | null;
  esi: string | null;
  welfareFund: string | null;
  total: string;
};
/**
 * `withoutCompanyPart`: payslips of the payroll of before. `adminCharge`: null when it would tell the pay of somebody hidden, for one shop
 * alone, and when only the payroll of before paid these months.
 */
export type Costs = { rows: ShopCost[]; withoutCompanyPart: number; adminCharge: string | null; total: string };

/** `inOwnersRun`: people who are left out. Always 0 for the Owner. `holdsHidden`: only for the Owner, whether pay is in it that nobody else sees. An older server leaves it out. */
export type PayReportAbout = { inOwnersRun: number; holdsHidden?: boolean };
export type PayReportAnswer<Report> = PayReportAbout & { report: Report };
