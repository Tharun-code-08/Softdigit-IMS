import { type Payslip, type PayslipLine, type PayslipLineKind, type PayslipStatutory, type PayrollRun, Prisma } from '@prisma/client';
import type { LineDetail } from '../month/month-lines';
import { monthText } from '../pay-months';
import type { Printed } from '../run/printed';
import { money } from '../statutory/pay-view';
import type { PaidHours, PrintedLine, PrintedPayslip } from './printed-payslip';

/** What is kept of a payslip that is given out, made from what the review has frozen. No database here. */

/** The whole payslip without the logo. Of the PF and the ESI number it has only the last digits. */
export type KeptPayslip = PrintedPayslip;

/** `month`: the earlier one that the line settles. */
type Line = Pick<PayslipLine, 'name' | 'type' | 'kind' | 'amount'> & { month?: Date | null; detail: Prisma.JsonValue };
export type FrozenPayslip = Pick<Payslip, 'gross' | 'deductions' | 'net'> & {
  /** The first day of the salary month. */
  month: Date;
  printed: Printed;
  lines: Line[];
  statutory: Pick<PayslipStatutory, 'month' | 'pfEmployer' | 'pension' | 'insurance' | 'esiEmployer' | 'welfareEmployer'>[];
};

/** The PF line is called "PF" on the pages, and by its full name on paper. */
const PF = 'Provident fund';
/** The month is written behind each of these, so the name does not say it. */
const NAMES: Partial<Record<PayslipLineKind, string>> = { PF, PF_MISSED: PF, ESI: 'ESI', ARREARS: 'Arrears', OVERPAID: 'Overpaid' };

/** An hour of extra time: the pay of the month divided by its hours, and what is paid per hour. */
function extraRate({ pay, rate, hours }: Extract<LineDetail, { of: 'EXTRA' }>): string {
  const perMonth = Number(hours) ? new Prisma.Decimal(pay).div(hours) : new Prisma.Decimal(0);
  return perMonth.plus(rate).toDecimalPlaces(4).toString();
}

function hoursOf(detail: LineDetail | null): PaidHours[] {
  if (detail?.of === 'EXTRA') return [{ hours: detail.extraHours, rate: extraRate(detail), double: true }];
  if (detail?.of === 'DAY_OFF') return [{ hours: detail.hours, rate: detail.rate, double: false }];
  if (detail?.of !== 'HOURS') return [];
  const free = new Prisma.Decimal(detail.freeDays).times(detail.freeDayHours).toString();
  return [detail.hours, free].filter((hours) => Number(hours)).map((hours) => ({ hours, rate: detail.rate, double: false }));
}

function printedLine({ name, kind, amount, month: settles, detail: stored }: Line): PrintedLine {
  const detail = stored as LineDetail | null;
  const hours = hoursOf(detail);
  const days = detail?.of === 'HOLIDAY' ? { count: detail.days, rate: detail.dayPay } : null;
  const month = settles ? monthText(settles) : detail?.of === 'PF_MISSED' || detail?.of === 'OWED' || detail?.of === 'OVERPAID' ? detail.month : undefined;
  // Those of pay that was too much add up to all of it, also when this month takes only a part.
  const parts = detail?.of === 'ARREARS' || detail?.of === 'OVERPAID' ? detail.parts.map((part) => ({ name: part.name, amount: part.amount })) : undefined;
  return { name: (kind && NAMES[kind]) ?? name, amount: money(amount), ...(month && { month }), ...(parts && { parts }), ...(hours.length && { hours }), ...(days && { days }), ...(detail?.of === 'DAY_OFF' && { dayOff: detail.date }) };
}

/** What the company pays on top. The part for another month names it. */
function paidByCompany({ month, lines, statutory }: FrozenPayslip): PrintedLine[] {
  const ofMonth = statutory.flatMap((row) => {
    const other = row.month.getTime() === month.getTime() ? {} : { month: monthText(row.month) };
    return ([[PF, row.pfEmployer], ['Pension', row.pension], ['Insurance', row.insurance], ['ESI', row.esiEmployer], ['Welfare fund', row.welfareEmployer]] as const).map(([name, amount]) => ({ name, amount, ...other }));
  });
  const missed = lines.flatMap(({ detail: stored }) => {
    const detail = stored as LineDetail | null;
    if (detail?.of !== 'PF_MISSED') return [];
    const own = new Prisma.Decimal(detail.employer).plus(detail.paidBy === 'COMPANY' ? detail.employee : 0);
    return ([[PF, own], ['Pension', new Prisma.Decimal(detail.pension)], ['Insurance', new Prisma.Decimal(detail.insurance)]] as const).map(([name, amount]) => ({ name, amount, month: detail.month }));
  });
  return [...ofMonth, ...missed].flatMap(({ amount, ...line }) => (amount && !amount.isZero() ? [{ ...line, amount: money(amount) }] : []));
}

/** All three are null for somebody who is paid by typed hours alone, and on a payslip with nothing but arrears. */
function printedDays({ printed: { days }, lines }: FrozenPayslip): PrintedPayslip['days'] {
  const of = (kind: LineDetail['of']) => lines.some(({ detail }) => (detail as LineDetail | null)?.of === kind);
  if (!days || (of('HOURS') && !of('MONTH'))) return { worked: null, paid: null, unpaid: null };
  const unpaid = Number(days.unpaid);
  return { worked: null, paid: days.employed - unpaid, unpaid };
}

export function keptPayslip(payslip: FrozenPayslip, { type, version, day, companyLines }: { type: PayrollRun['type']; version: number; day: string; companyLines: string[] }): KeptPayslip {
  const { printed, month, lines, gross, deductions, net } = payslip;
  const { account } = printed;
  const [earnings, taken] = (['EARNING', 'DEDUCTION'] as const).map((side) => lines.filter((line) => line.type === side));
  return {
    company: { name: printed.company, lines: companyLines, logo: null },
    month: monthText(month), type, issue: { version, date: day },
    employee: {
      name: printed.name, code: printed.employeeCode, fatherOrHusband: printed.fatherOrHusband,
      designation: printed.designation, department: printed.department, shop: printed.shop, joinedOn: printed.joined,
      uan: printed.uanEnding, esiNumber: printed.esiEnding, accountLastFour: account?.way === 'BANK' ? account.ending : null,
    },
    days: printedDays(payslip),
    rates: printed.rates.map((rate) => ({ ...rate, from: null })),
    earnings: earnings.map(printedLine),
    // Of a deduction that did not fit into the pay nothing was taken.
    deductions: taken.filter(({ amount }) => !amount.isZero()).map(printedLine),
    paidByCompany: paidByCompany(payslip),
    gross: money(gross), totalDeductions: money(deductions), net: money(net),
    leave: printed.leave ?? [],
  };
}

/** The whole number when it still ends as it did at the review, else only its end. */
function numberToPrint(ending: string | null, whole: string | null): string | null {
  if (!ending) return null;
  return whole?.endsWith(ending) ? whole : `Ending in ${ending}`;
}

/** As it goes on paper. The whole numbers are opened for it and kept nowhere but in the encrypted file. */
export const toPrint = (kept: KeptPayslip, { uan, esiNumber, logo }: { uan: string | null; esiNumber: string | null; logo: string | null }): PrintedPayslip => ({
  ...kept,
  company: { ...kept.company, logo },
  employee: { ...kept.employee, uan: numberToPrint(kept.employee.uan, uan), esiNumber: numberToPrint(kept.employee.esiNumber, esiNumber) },
});
