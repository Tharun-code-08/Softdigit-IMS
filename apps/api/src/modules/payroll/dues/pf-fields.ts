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
 * one and never below 0, and only then are the months added up.
 */
export type PfArrearsPerson = PfMember & PfAmounts;

/** The amounts of a month as they should be now, and as they were filed. */
export type PfCorrection = { now: PfAmounts; filed: PfAmounts };

/** Rounding alone can make a share a rupee lower while the wages go up. Nothing is given back, so that counts as 0. */
export function arrearsOf(months: PfCorrection[]): PfAmounts {
  const added = (key: keyof PfAmounts) =>
    months.reduce((sum, { now, filed }) => sum.add(Prisma.Decimal.max(0, now[key].sub(filed[key]))), new Prisma.Decimal(0));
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
