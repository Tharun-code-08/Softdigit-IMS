import { type PayrollRunType, Prisma, type SalaryComponentType } from '@prisma/client';
import { type Table, withNotes } from '../../../common/spreadsheets/table-file';
import { money } from '../statutory/pay-view';

/** The salary register and the cost of each shop, from the payslips of approved runs. No database here. */

export const PAY_REPORTS = ['salary-register', 'cost-by-shop'] as const;
export type PayReport = (typeof PAY_REPORTS)[number];
export const PAY_TITLES: Record<PayReport, string> = { 'salary-register': 'Salary register', 'cost-by-shop': 'Cost by shop' };

type Named = { id: string; name: string };
/** What the company pays on top. */
const PARTS = ['pf', 'pension', 'insurance', 'esi', 'welfareFund'] as const;
export type CompanyPart = Record<(typeof PARTS)[number], Prisma.Decimal>;
export type ReportSlip = {
  id: string; employeeId: string; name: string; employeeCode: string; month: string; type: PayrollRunType;
  /** The home shop on the last day of the month on which the person worked, as the payslip has it. */
  shop: Named | null;
  lines: { name: string; type: SalaryComponentType; amount: Prisma.Decimal }[];
  gross: Prisma.Decimal; deductions: Prisma.Decimal; net: Prisma.Decimal;
  /** Of the deductions: pay of an earlier month that was too much. It was a cost then, and comes back now. */
  takenBack: Prisma.Decimal;
  /** Null for a month of the older payroll, which keeps nothing of it. */
  company: CompanyPart | null;
};

const ZERO = new Prisma.Decimal(0);
const sum = (amounts: Prisma.Decimal[]) => amounts.reduce((all, amount) => all.plus(amount), ZERO);
export const NO_COMPANY_PART: CompanyPart = { pf: ZERO, pension: ZERO, insurance: ZERO, esi: ZERO, welfareFund: ZERO };
export const addParts = (parts: CompanyPart[]) => Object.fromEntries(PARTS.map((key) => [key, sum(parts.map((part) => part[key]))])) as CompanyPart;
/** Of those that are known; null when none is. */
const knownParts = (slips: readonly Pick<ReportSlip, 'company'>[]) => {
  const known = slips.flatMap(({ company }) => company ?? []);
  return known.length ? addParts(known) : null;
};
const allOf = (company: CompanyPart) => sum(PARTS.map((key) => company[key]));

/** Two lines with one name on a payslip are one amount in the register. */
type Column = { type: SalaryComponentType; name: string };
export type RegisterRow = Pick<ReportSlip, 'employeeId' | 'name' | 'employeeCode' | 'month' | 'type' | 'shop'> & { id: string; amounts: (string | null)[]; gross: string; deductions: string; net: string; company: string | null };
/** `withoutCompanyPart`: payslips of the older payroll, for which nobody knows what the company paid on top. */
export type Register = { columns: Column[]; rows: RegisterRow[]; withoutCompanyPart: number; totals: Pick<RegisterRow, 'amounts' | 'gross' | 'deductions' | 'net' | 'company'> };

/** A row for each payslip, and a column for each line that one of them has: earnings first, in the order in which they come. */
export function registerOf(slips: readonly ReportSlip[]): Register {
  const parts = knownParts(slips);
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
    rows: slips.map(({ lines, gross, deductions, net, company, takenBack: _takenBack, ...slip }) => ({
      ...slip, amounts: inOrder.map((key) => amountOf(lines, key)).map((amount) => amount && money(amount)), gross: money(gross), deductions: money(deductions), net: money(net), company: company && money(allOf(company)),
    })),
    totals: {
      amounts: inOrder.map((key) => money(sum(slips.map(({ lines }) => amountOf(lines, key) ?? ZERO)))),
      gross: money(sum(slips.map(({ gross }) => gross))), deductions: money(sum(slips.map(({ deductions }) => deductions))), net: money(sum(slips.map(({ net }) => net))), company: parts && money(allOf(parts)),
    },
    withoutCompanyPart: slips.filter(({ company }) => !company).length,
  };
}

export type ShopCost = { shop: Named | null; people: number; gross: string; takenBack: string; pf: string | null; pension: string | null; insurance: string | null; esi: string | null; welfareFund: string | null; total: string };
/** `adminCharge`: that for PF, which is worked out for the whole company. Null for one shop, when it would tell what somebody hidden earns, and when only the older payroll paid these months. */
export type Costs = { rows: ShopCost[]; withoutCompanyPart: number; adminCharge: string | null; total: string };

/**
 * What each shop costs: the pay before deductions, less what was paid too much before and is taken back, and what the company pays on top.
 * An advance is none, neither when it is given nor when it is taken off the pay. By name, and people without a shop last.
 */
export function costsOf(slips: readonly ReportSlip[], adminCharge: Prisma.Decimal | null): Costs {
  const shops = new Map<string, ReportSlip[]>();
  for (const slip of slips) shops.set(slip.shop?.id ?? '', [...(shops.get(slip.shop?.id ?? '') ?? []), slip]);
  const totals: Prisma.Decimal[] = [];
  const rows = [...shops.values()].map((ofShop) => {
    const [gross, takenBack, company] = [sum(ofShop.map(({ gross }) => gross)), sum(ofShop.map(({ takenBack }) => takenBack)), knownParts(ofShop)];
    const pay = gross.minus(takenBack);
    const total = company ? pay.plus(allOf(company)) : pay;
    const shown = (amount: Prisma.Decimal | undefined) => (amount ? money(amount) : null);
    totals.push(total);
    return {
      shop: ofShop[0].shop, people: new Set(ofShop.map(({ employeeId }) => employeeId)).size, gross: money(gross), takenBack: money(takenBack),
      pf: shown(company?.pf), pension: shown(company?.pension), insurance: shown(company?.insurance), esi: shown(company?.esi), welfareFund: shown(company?.welfareFund), total: money(total),
    };
  });
  rows.sort((a, b) => Number(!a.shop) - Number(!b.shop) || (a.shop?.name ?? '').localeCompare(b.shop?.name ?? ''));
  return { rows, withoutCompanyPart: slips.filter(({ company }) => !company).length, adminCharge: adminCharge && money(adminCharge), total: money(sum([...totals, adminCharge ?? ZERO])) };
}

/** What the page says beside a report and a file has to say too: whoever gets it does not see the page. `inOwnersRun`: people who are left out. `holdsHidden`: pay is in it that only the Owner sees. */
type About = { inOwnersRun: number; holdsHidden?: boolean };
const hiddenNote = ({ holdsHidden }: About) => (holdsHidden ? ['This file holds pay that only the Owner sees. Do not pass it on.'] : []);
const leftOutNote = ({ inOwnersRun: count }: About) => (count ? [`${count} ${count === 1 ? 'person is' : 'people are'} in the Owner's run and not in this report. Only the Owner sees this pay.`] : []);
const olderNote = (count: number) => (count ? [`${count} ${count === 1 ? 'payslip is' : 'payslips are'} of the payroll of before, which does not know what the company paid on top. So that is not in here.`] : []);

const TYPES: Record<PayrollRunType, string> = { MONTHLY: 'Monthly', LEAVER: 'Final pay', EXTRA: 'Extra pay' };
/** Numbers, so that Excel can add them up. */
const cell = (amount: string | null) => (amount === null ? '' : Number(amount));

/** The words are those of the page. Two parts can have one name, such as an earning and a deduction, so a deduction says so. */
export function registerTable({ columns, rows, totals, withoutCompanyPart }: Register, about: About): Table {
  const names = new Set(columns.filter(({ type }) => type === 'EARNING').map(({ name }) => name));
  const nameOf = ({ type, name }: Column) => (type === 'DEDUCTION' && names.has(name) ? `${name} (deduction)` : name);
  const amountsOf = ({ amounts, gross, deductions, net, company }: Register['totals']) => [...amounts, gross, deductions, net, company].map(cell);
  return withNotes({
    columns: ['Employee number', 'Name', 'Month', 'Kind', 'Shop', ...columns.map(nameOf), 'Gross pay', 'All deductions', 'Net pay', 'Paid by the company'],
    rows: [...rows.map((row) => [row.employeeCode, row.name, row.month, TYPES[row.type], row.shop?.name ?? '', ...amountsOf(row)]), ['', 'Total', '', '', '', ...amountsOf(totals)]],
  }, [...hiddenNote(about), ...leftOutNote(about), ...olderNote(withoutCompanyPart)]);
}

export function costsTable({ rows, adminCharge, total, withoutCompanyPart }: Costs, about: About): Table {
  return withNotes({
    columns: ['Shop', 'People', 'Gross pay', 'Overpaid pay taken back', 'Provident fund', 'Pension', 'Insurance', 'ESI', 'Welfare fund', 'Cost'],
    rows: [
      ...rows.map(({ shop, people, gross, takenBack, pf, pension, insurance, esi, welfareFund, total }) => [shop?.name ?? 'No shop', people, ...[gross, takenBack, pf, pension, insurance, esi, welfareFund, total].map(cell)]),
      ...(adminCharge === null ? [] : [['PF admin charge, whole company', '', '', '', '', '', '', '', '', cell(adminCharge)]]),
      ['Total', '', '', '', '', '', '', '', '', cell(total)],
    ],
  }, [
    'A month of a person counts whole for the home shop at the end of that month, also when they worked in two shops.',
    ...(adminCharge === null ? ['The PF admin charge, which is for the whole company, is not in here.'] : []), ...hiddenNote(about), ...leftOutNote(about), ...olderNote(withoutCompanyPart),
  ]);
}
