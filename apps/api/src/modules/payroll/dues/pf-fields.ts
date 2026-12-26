import { Prisma } from '@prisma/client';
import type { Employment, PayMonth } from '../month-pay';

/** Who and what stands in the two files for PF. No database here. */
export type PfMember = { employeeId: string; name: string; uan: string | null };

/** Whole rupees. */
export type PfAmounts = {
  /** The wages that the share of the employer is worked out on. The employee can pay on more. */
  pfWages: Prisma.Decimal;
  pensionWages: Prisma.Decimal;
  insuranceWages: Prisma.Decimal;
  employeeShare: Prisma.Decimal;
  pensionPart: Prisma.Decimal;
  /** Without the pension part. */
  employerShare: Prisma.Decimal;
};

/** What one person has for a month, all runs together. */
export type PfMonthPerson = PfMember & PfAmounts & Employment & {
  /** All pay of the month, with its paise. */
  gross: Prisma.Decimal;
  /** Only days on which the person was employed, so none before joining. A half day is 0.5. */
  unpaidDays: number;
};

/**
 * What is added to months that were filed before. `arrearsOf` makes it: each amount of each month is the new one less the old
 * one and never below 0, and only then are the months added up. What only went from one share of the employer to the other is not in it.
 */
export type PfArrearsPerson = PfMember & PfAmounts;

/** The amounts of a month as they should be now, and as they were filed. */
export type PfCorrection = { now: PfAmounts; filed: PfAmounts };

const ZERO = new Prisma.Decimal(0);

/** One share of the employer is higher now and the other one lower, by more than the rupee that rounding can make. */
export function isSplitAnew({ now, filed }: PfCorrection): boolean {
  const [pension, own] = [now.pensionPart.sub(filed.pensionPart), now.employerShare.sub(filed.employerShare)];
  return pension.times(own).isNegative() && Prisma.Decimal.min(pension.abs(), own.abs()).gt(1);
}

/**
 * Rounding alone can make a share a rupee lower while the wages go up. Nothing is given back, so that counts as 0. A share that went
 * over to the other one is paid already: only what the employer pays more in all counts then, split as the whole is now.
 */
function addedTo({ now, filed }: PfCorrection): PfAmounts {
  const more = (key: keyof PfAmounts) => Prisma.Decimal.max(0, now[key].sub(filed[key]));
  const added = {
    pfWages: more('pfWages'), pensionWages: more('pensionWages'), insuranceWages: more('insuranceWages'),
    employeeShare: more('employeeShare'), pensionPart: more('pensionPart'), employerShare: more('employerShare'),
  };
  if (!isSplitAnew({ now, filed })) return added;
  const whole = now.pensionPart.add(now.employerShare);
  const real = Prisma.Decimal.max(0, whole.sub(filed.pensionPart).sub(filed.employerShare));
  // Not 0 here: one of the two shares went up.
  const pensionPart = wholeRupees(real.times(now.pensionPart).div(whole));
  return { ...added, pensionWages: Prisma.Decimal.min(added.pensionWages, added.pfWages), pensionPart, employerShare: real.sub(pensionPart) };
}

export function arrearsOf(months: PfCorrection[]): PfAmounts {
  const parts = months.map(addedTo);
  const added = (key: keyof PfAmounts) => parts.reduce((sum, part) => sum.add(part[key]), ZERO);
  return {
    pfWages: added('pfWages'), pensionWages: added('pensionWages'), insuranceWages: added('insuranceWages'),
    employeeShare: added('employeeShare'), pensionPart: added('pensionPart'), employerShare: added('employerShare'),
  };
}

export const wholeRupees = (amount: Prisma.Decimal): Prisma.Decimal => amount.toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP);

/** The file has no half days: a half is cut off. Without wages it wants all days of the month. */
export const unpaidDaysInFile = ({ pfWages, unpaidDays }: Pick<PfMonthPerson, 'pfWages' | 'unpaidDays'>, month: PayMonth): number =>
  (pfWages.isZero() ? month.days : Math.floor(unpaidDays));

/** The nine fields after UAN and name. The last one is the refund of advances, which payroll does not know. */
export const monthFields = (person: PfMonthPerson, month: PayMonth): (Prisma.Decimal | number)[] => [
  wholeRupees(person.gross), person.pfWages, person.pensionWages, person.insuranceWages,
  person.employeeShare, person.pensionPart, person.employerShare, unpaidDaysInFile(person, month), 0,
];

/** The six fields after UAN and name. Here the share of the employer comes before the pension part. */
export const arrearsFields = (person: PfArrearsPerson): Prisma.Decimal[] => [
  person.pfWages, person.pensionWages, person.insuranceWages, person.employeeShare, person.employerShare, person.pensionPart,
];
