import { type PayrollRunType, Prisma, type SalaryComponentType } from '@prisma/client';
import type { Table } from '../../../common/spreadsheets/table-file';
import { money } from '../statutory/pay-view';

/** The salary register and the cost of each shop, from the payslips of approved runs. No database here. */

export const PAY_REPORTS = ['salary-register', 'cost-by-shop'] as const;
export type PayReport = (typeof PAY_REPORTS)[number];
export const PAY_TITLES: Record<PayReport, string> = { 'salary-register': 'Salary register', 'cost-by-shop': 'Cost by shop' };

type Named = { id: string; name: string };
/** What the company pays on top. */
export type CompanyPart = { pf: Prisma.Decimal; pension: Prisma.Decimal; insurance: Prisma.Decimal; esi: Prisma.Decimal };
export type ReportSlip = {
  id: string; employeeId: string; name: string; employeeCode: string; month: string; type: PayrollRunType;
  /** The home shop on the last day of the month on which the person worked. */
  shop: Named | null;
  lines: { name: string; type: SalaryComponentType; amount: Prisma.Decimal }[];
  gross: Prisma.Decimal; deductions: Prisma.Decimal; net: Prisma.Decimal; company: CompanyPart;
};

const ZERO = new Prisma.Decimal(0);
const sum = (amounts: Prisma.Decimal[]) => amounts.reduce((all, amount) => all.plus(amount), ZERO);
export const NO_COMPANY_PART: CompanyPart = { pf: ZERO, pension: ZERO, insurance: ZERO, esi: ZERO };
export const addParts = (parts: CompanyPart[]): CompanyPart =>
  ({ pf: sum(parts.map(({ pf }) => pf)), pension: sum(parts.map(({ pension }) => pension)), insurance: sum(parts.map(({ insurance }) => insurance)), esi: sum(parts.map(({ esi }) => esi)) });
const allOf = ({ pf, pension, insurance, esi }: CompanyPart) => sum([pf, pension, insurance, esi]);

/** Two lines with one name on a payslip are one amount in the register. */
type Column = { type: SalaryComponentType; name: string };
export type RegisterRow = Pick<ReportSlip, 'employeeId' | 'name' | 'employeeCode' | 'month' | 'type' | 'shop'> & { id: string; amounts: (string | null)[]; gross: string; deductions: string; net: string; company: string };
export type Register = { columns: Column[]; rows: RegisterRow[]; totals: Pick<RegisterRow, 'amounts' | 'gross' | 'deductions' | 'net' | 'company'> };

/** A row for each payslip, and a column for each line that one of them has: earnings first, in the order in which they come. */
export function registerOf(slips: readonly ReportSlip[]): Register {
  const columns = new Map<string, Column>();
  const keyOf = ({ type, name }: Column) => `${type} ${name}`;
  for (const side of ['EARNING', 'DEDUCTION'] as const) for (const { lines } of slips) for (const { type, name } of lines) if (type === side) columns.set(keyOf({ type, name }), { type, name });
  const inOrder = [...columns.keys()];
  const amountOf = (lines: ReportSlip['lines'], key: string) => {
    const own = lines.filter((line) => keyOf(line) === key);
    return own.length ? sum(own.map(({ amount }) => amount)) : null;
  };
  return {
    columns: [...columns.values()],
    rows: slips.map(({ lines, gross, deductions, net, company, ...slip }) => ({
      ...slip, amounts: inOrder.map((key) => amountOf(lines, key)).map((amount) => amount && money(amount)), gross: money(gross), deductions: money(deductions), net: money(net), company: money(allOf(company)),
    })),
    totals: {
      amounts: inOrder.map((key) => money(sum(slips.map(({ lines }) => amountOf(lines, key) ?? ZERO)))),
      gross: money(sum(slips.map(({ gross }) => gross))), deductions: money(sum(slips.map(({ deductions }) => deductions))), net: money(sum(slips.map(({ net }) => net))), company: money(sum(slips.map(({ company }) => allOf(company)))),
    },
  };
}

export type ShopCost = { shop: Named | null; people: number; gross: string; pf: string; pension: string; insurance: string; esi: string; total: string };
/** `adminCharge`: that for PF, which is worked out for the whole company. Null when it would tell what somebody hidden earns. */
export type Costs = { rows: ShopCost[]; adminCharge: string | null; total: string };

/** What each shop costs: the pay before deductions, and what the company pays on top. By name, and people without a shop last. */
export function costsOf(slips: readonly ReportSlip[], adminCharge: Prisma.Decimal | null): Costs {
  const shops = new Map<string, ReportSlip[]>();
  for (const slip of slips) shops.set(slip.shop?.id ?? '', [...(shops.get(slip.shop?.id ?? '') ?? []), slip]);
  const totals: Prisma.Decimal[] = [];
  const rows = [...shops.values()].map((ofShop) => {
    const [gross, company] = [sum(ofShop.map(({ gross }) => gross)), addParts(ofShop.map(({ company }) => company))];
    const total = gross.plus(allOf(company));
    totals.push(total);
    return {
      shop: ofShop[0].shop, people: new Set(ofShop.map(({ employeeId }) => employeeId)).size, gross: money(gross),
      pf: money(company.pf), pension: money(company.pension), insurance: money(company.insurance), esi: money(company.esi), total: money(total),
    };
  });
  rows.sort((a, b) => Number(!a.shop) - Number(!b.shop) || (a.shop?.name ?? '').localeCompare(b.shop?.name ?? ''));
  return { rows, adminCharge: adminCharge && money(adminCharge), total: money(sum([...totals, adminCharge ?? ZERO])) };
}

const TYPES: Record<PayrollRunType, string> = { MONTHLY: 'Monthly', LEAVER: 'Final pay', EXTRA: 'Extra pay' };
/** Numbers, so that Excel can add them up. */
const cell = (amount: string | null) => (amount === null ? '' : Number(amount));

/** The words are those of the page. Two parts can have one name, such as an earning and a deduction, so a deduction says so. */
export function registerTable({ columns, rows, totals }: Register): Table {
  const names = new Set(columns.filter(({ type }) => type === 'EARNING').map(({ name }) => name));
  const nameOf = ({ type, name }: Column) => (type === 'DEDUCTION' && names.has(name) ? `${name} (deduction)` : name);
  const amountsOf = ({ amounts, gross, deductions, net, company }: Register['totals']) => [...amounts, gross, deductions, net, company].map(cell);
  return {
    columns: ['Employee number', 'Name', 'Month', 'Kind', 'Shop', ...columns.map(nameOf), 'Gross pay', 'All deductions', 'Net pay', 'Paid by the company'],
    rows: [...rows.map((row) => [row.employeeCode, row.name, row.month, TYPES[row.type], row.shop?.name ?? '', ...amountsOf(row)]), ['', 'Total', '', '', '', ...amountsOf(totals)]],
  };
}

export function costsTable({ rows, adminCharge, total }: Costs): Table {
  return {
    columns: ['Shop', 'People', 'Gross pay', 'Provident fund', 'Pension', 'Insurance', 'ESI', 'Cost'],
    rows: [
      ...rows.map(({ shop, people, gross, pf, pension, insurance, esi, total }) => [shop?.name ?? 'No shop', people, ...[gross, pf, pension, insurance, esi, total].map(cell)]),
      ...(adminCharge === null ? [] : [['PF admin charge, whole company', '', '', '', '', '', '', cell(adminCharge)]]),
      ['Total', '', '', '', '', '', '', cell(total)],
    ],
  };
}
