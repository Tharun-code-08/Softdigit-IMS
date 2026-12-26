import { Prisma } from '@prisma/client';
import { monthOf, type PayMonth } from '../month-pay';
import { amountsOn, type PricedLine, type PricedPart } from '../pay-amounts';
import { monthsLater } from '../pay-months';
import { type MarkedPart, taxMarks } from '../setup/pay-parts';
import { taxYearStart } from './half-years';
import { isPaidIn, type TaxPerson, totalsOf } from './professional-tax';
import { HOURS_OF_A_MONTH } from './wages';

/** What somebody is expected to be paid in a tax year. No database here. */

/** The taxable pay of a whole month, as it is on a day. */
export function fullTaxablePay(lines: readonly PricedLine[], parts: ReadonlyMap<string, PricedPart & MarkedPart>, day: Date): Prisma.Decimal {
  const paid = amountsOn(lines, parts, day).filter(({ part }) => taxMarks(parts.get(part.id)!).taxable);
  return paid.reduce((sum, { amount, payType }) => sum.plus(payType === 'HOURLY' ? amount.times(HOURS_OF_A_MONTH) : amount), new Prisma.Decimal(0));
}

/**
 * The taxable pay of the tax year of a month: what was paid before the first month, the finished payslips, `now` for this month, and
 * `fullMonth` for every other month in which the person works here, also an earlier one that is still a draft.
 */
export function expectedYearPay(person: TaxPerson, firstMonth: Date, month: PayMonth, now: Prisma.Decimal, fullMonth: Prisma.Decimal): Prisma.Decimal {
  const start = taxYearStart(month.start);
  const next = monthsLater(start, 12);
  let pay = now;
  if (firstMonth > start && firstMonth < next) pay = pay.plus(totalsOf(person, firstMonth)?.pay ?? 0);
  for (let day = firstMonth > start ? firstMonth : start; day < next; day = monthsLater(day, 1)) {
    if (day.getTime() === month.start.getTime()) continue;
    const finished = person.finishedTax.find((one) => one.month.getTime() === day.getTime());
    if (finished && !finished.ofOwner) pay = pay.plus(finished.taxablePay);
    else if (isPaidIn(person, monthOf(day))) pay = pay.plus(fullMonth);
  }
  return pay;
}
