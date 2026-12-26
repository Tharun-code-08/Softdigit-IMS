import { Prisma } from '@prisma/client';
import { lawOn, TAMIL_NADU, type LawRow } from '../../hr-settings/law-values';
import { amountsOn, type Parts, type PricedLine, type PricedPart } from '../pay-amounts';

/** The hours of a full month. Only for limits and for what HR should look at: it pays nobody. */
export const HOURS_OF_A_MONTH = 8 * 26;

/**
 * The wages that count for PF and ESI. Allowances count only with what is above so many percent of all pay. `full` and
 * `allowance`: the sums of the parts with these groups; a part that never counts is in neither.
 */
export function statutoryWages(full: Prisma.Decimal, allowance: Prisma.Decimal, percent: number): Prisma.Decimal {
  const above = allowance.minus(full.plus(allowance).times(percent).div(100));
  return full.plus(Prisma.Decimal.max(0, above));
}

const earningsOn = (lines: readonly PricedLine[], parts: Parts, day: Date) => amountsOn(lines, parts, day).filter(({ part }) => part.type === 'EARNING');

/** The earnings of a day that have no kind yet, so nobody knows how they count. */
export const withoutKind = (lines: readonly PricedLine[], parts: Parts, day: Date): PricedPart[] =>
  earningsOn(lines, parts, day).map(({ part }) => part).filter(({ wageGroup }) => !wageGroup);

const forAMonth = ({ amount, payType }: { amount: Prisma.Decimal; payType: PricedLine['payType'] }) => (payType === 'HOURLY' ? amount.times(HOURS_OF_A_MONTH) : amount);

/** The pay of a day for a whole month without the parts that never count, such as refunded bills. Null: no pay is set for the day, or a part has no kind yet. */
export function countedMonth(lines: readonly PricedLine[], parts: Parts, day: Date): Prisma.Decimal | null {
  const earnings = earningsOn(lines, parts, day);
  if (!earnings.length || earnings.some(({ part }) => !part.wageGroup)) return null;
  return earnings.filter(({ part }) => part.wageGroup !== 'NEVER').reduce((sum, earning) => sum.plus(forAMonth(earning)), new Prisma.Decimal(0));
}

/**
 * The pay of a day for a whole month: all earnings, and the wages in them. Days off without pay, extra time and typed amounts
 * play no part, so they change nobody's cover. NO_KIND: an earning has no kind yet. `wages` is null when the law says
 * nothing for the day. `hours`: of how many, when something is paid per hour.
 */
export function wholeMonth(lines: readonly PricedLine[], parts: Parts, law: readonly LawRow[], day: Date): { pay: Prisma.Decimal; wages: Prisma.Decimal | null; hours: number | null } | 'NO_PAY' | 'NO_KIND' {
  const earnings = earningsOn(lines, parts, day);
  if (!earnings.length) return 'NO_PAY';
  if (earnings.some(({ part }) => !part.wageGroup)) return 'NO_KIND';
  const sumOf = (some: typeof earnings) => some.reduce((sum, earning) => sum.plus(forAMonth(earning)), new Prisma.Decimal(0));
  const ofGroup = (group: PricedPart['wageGroup']) => sumOf(earnings.filter(({ part }) => part.wageGroup === group));
  const allowances = lawOn(law, 'WAGES_ALLOWANCES', TAMIL_NADU, day);
  const hours = earnings.some(({ payType }) => payType === 'HOURLY') ? HOURS_OF_A_MONTH : null;
  return { pay: sumOf(earnings), wages: allowances && statutoryWages(ofGroup('FULL'), ofGroup('ALLOWANCE'), allowances.percent), hours };
}
