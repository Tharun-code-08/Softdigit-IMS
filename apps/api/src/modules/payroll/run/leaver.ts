import { Prisma } from '@prisma/client';
import { roundMoney } from '../../../common/utils/money';
import type { Named } from '../../hr-setup-list/setup-facts';
import { type Employment, holidayOn, type RosterHoliday, workingPeriod } from '../../hr-setup/roster-day';
import type { LineDetail, MonthLine } from '../month/month-lines';
import { monthOf } from '../month-pay';
import { monthsInWords } from '../opening/totals-span';
import { dayAfter } from '../pay-lines';
import { monthInWords, monthsLater, monthText } from '../pay-months';
import { money } from '../statutory/pay-view';

/** The last pay of somebody who leaves: when it is due, and what the unused leave is worth. No database here. */

/**
 * The day on which the last pay is due: so many working days after the last one. Each day that is no holiday of the home shop counts, a
 * Sunday too. `shopId`: null for somebody without a shop, for whom only the holidays of all shops count.
 */
export function leaverDue(lastDay: Date, workingDays: number, holidays: readonly RosterHoliday[], shopId: string | null): Date {
  let day = lastDay;
  for (let left = workingDays; left > 0;) {
    day = dayAfter(day);
    if (!holidayOn(holidays, shopId, day)) left -= 1;
  }
  return day;
}

/** The months whose pay a day of leave goes by, the oldest first: those of the ones before the last month in which the person worked here. None: the last month. */
export function leaveMonths(lastDay: Date, person: Employment, months: number): Date[] {
  const last = monthsLater(lastDay, 0);
  const before = Array.from({ length: months }, (_, at) => monthsLater(last, at - months));
  const worked = before.filter((start) => workingPeriod({ ...person, exitDate: lastDay }, start, monthOf(start).end));
  return worked.length ? worked : [last];
}

/** The pay of a month that counts for a day of leave: without extra time, and without what never counts. */
export const leaveWages = (earnings: readonly (Pick<MonthLine, 'type' | 'wageGroup' | 'amount'> & { kind: MonthLine['kind'] | null })[]): Prisma.Decimal =>
  earnings.filter(({ type, kind, wageGroup }) => type === 'EARNING' && kind !== 'EXTRA_TIME' && wageGroup !== 'NEVER').reduce((sum, { amount }) => sum.plus(amount), new Prisma.Decimal(0));

/**
 * Null: nobody has typed it. `payBefore`: the pay of all months before the first one of the new payroll together. `earlier…`: of the last
 * month with work before those that count, for somebody who worked on no day of them.
 */
export type LeaveTyped = Record<'leaveDays' | 'daysWorked' | 'payBefore' | 'earlierDays' | 'earlierPay', Prisma.Decimal | null>;
/** `pay`: null for a month before the first one of the new payroll. */
export type LeaveMonth = { month: Date; pay: Prisma.Decimal | null };
export type LeaveWorth = { days: Prisma.Decimal; pay: Prisma.Decimal; worked: Prisma.Decimal; amount: Prisma.Decimal; isEarlier: boolean };
export type LeavePay = LeaveWorth | { missing: 'LEAVE_DAYS' | 'DAYS_WORKED' | 'PAY_BEFORE' | 'EARLIER_DAYS' | 'EARLIER_PAY' };

/** What the unused leave is worth: divided once and rounded once. Null: no day is left, and nothing else is asked. */
export function leavePay({ leaveDays: days, daysWorked: worked, payBefore, earlierDays, earlierPay }: LeaveTyped, months: readonly LeaveMonth[]): LeavePay | null {
  if (!days) return { missing: 'LEAVE_DAYS' };
  if (days.isZero()) return null;
  const worth = (pay: Prisma.Decimal, by: Prisma.Decimal, isEarlier: boolean): LeaveWorth => ({ days, pay, worked: by, amount: roundMoney(pay.times(days).div(by)), isEarlier });
  if (!worked) return { missing: 'DAYS_WORKED' };
  if (worked.isZero()) {
    if (!earlierDays) return { missing: 'EARLIER_DAYS' };
    return earlierPay ? worth(earlierPay, earlierDays, true) : { missing: 'EARLIER_PAY' };
  }
  if (!payBefore && months.some(({ pay }) => pay === null)) return { missing: 'PAY_BEFORE' };
  const known = months.reduce((sum, { pay }) => sum.plus(pay ?? 0), new Prisma.Decimal(0));
  // What was typed for months that the new payroll knows by now does not count.
  return worth(months.some(({ pay }) => pay === null) ? known.plus(payBefore!) : known, worked, false);
}

/** The line of the payslip. It counts for no wages, and for both taxes. `inputId`: of the days. */
export function leaveLine(inputId: string, { days, pay, worked, amount, isEarlier }: LeaveWorth, months: readonly LeaveMonth[]): MonthLine {
  const [from, to] = isEarlier ? [null, null] : [monthText(months[0].month), monthText(months.at(-1)!.month)];
  const detail: LineDetail = { of: 'LEAVE', days: days.toString(), pay: money(pay), worked: worked.toString(), from, to };
  return { kind: 'LEAVE_PAID_OUT', source: 'INPUT', componentId: null, inputId, owedId: null, name: 'Unused leave', type: 'EARNING', wageGroup: 'NEVER', countsForPt: true, taxable: true, amount, detail };
}

/** The last month of a leaver run with pay: the one that says which professional tax is moved past the run. Undefined: none of them has pay. `pay`: as payOf gives it. */
export const runEndOf = (months: readonly { month: Date; pay: Prisma.Decimal }[]): Date | undefined =>
  months.filter(({ pay }) => pay.gt(0)).map(({ month }) => month).sort((a, b) => b.getTime() - a.getTime())[0];

const spanOf = (months: readonly LeaveMonth[]) => monthsInWords(months[0].month, months.at(-1)!.month);
/** "from September to November 2026", "in December 2026" */
const during = (months: readonly LeaveMonth[]) => (months.length === 1 ? `in ${monthInWords(months[0].month)}` : `from ${spanOf(months)}`);

/** What somebody has to type before the unused leave can be worked out. */
export function leaveQuestion({ name }: Pick<Named, 'name'>, { missing }: Extract<LeavePay, { missing: string }>, months: readonly LeaveMonth[]): string {
  if (missing === 'LEAVE_DAYS') return 'Type how many days of earned leave are left. 0 when none are.';
  if (missing === 'DAYS_WORKED') return `Type on how many days ${name} worked ${during(months)}.`;
  if (missing === 'EARLIER_DAYS') return `${name} worked on no day ${during(months)}. Type on how many days in the last month before that with work.`;
  if (missing === 'EARLIER_PAY') return 'Type the pay of the month whose days worked you typed, without extra time.';
  const before = months.filter(({ pay }) => pay === null);
  return `Type the pay ${before.length === 1 ? 'of' : 'from'} ${spanOf(before)}, without extra time.`;
}
