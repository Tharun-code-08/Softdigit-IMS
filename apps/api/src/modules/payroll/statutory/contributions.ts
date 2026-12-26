import { Prisma } from '@prisma/client';
import { type LawKey, lawOn, type LawRow, TAMIL_NADU } from '../../hr-settings/law-values';
import { wholeRupees } from '../dues/pf-fields';
import type { PfLine } from './covers';

/**
 * What PF and ESI take from the wages of a month, and what the company pays on top. No database here. `lastDay`: the last day of
 * the month, whose rates and limits count.
 */
export type PfCover = Pick<PfLine, 'cover' | 'employeeOn' | 'employerOn'>;
/** Whole rupees. `employer`: without the pension, which comes out of it. */
export type PfAmounts = { employee: Prisma.Decimal; pension: Prisma.Decimal; employer: Prisma.Decimal; insurance: Prisma.Decimal };
/** `wages`: what the employee pays on. */
export type Pf = PfAmounts & { cover: PfCover; wages: Prisma.Decimal; pensionWages: Prisma.Decimal; insuranceWages: Prisma.Decimal };
export type Esi = { wages: Prisma.Decimal; employee: Prisma.Decimal; employer: Prisma.Decimal };

const share = (wages: Prisma.Decimal, percent: number) => wages.times(percent).div(100);
const NONE = new Prisma.Decimal(0);

/** Null for somebody who is not in PF. Unpaid days do not lower the ceiling. */
export function pfOf(wages: Prisma.Decimal, { cover, employeeOn, employerOn }: PfCover, law: readonly LawRow[], lastDay: Date): Pf | null {
  if (cover === 'OUT') return null;
  const lawFor = <K extends LawKey>(key: K) => lawOn(law, key, TAMIL_NADU, lastDay)!;
  const rate = lawFor('PF_RATE');
  const full = wholeRupees(wages);
  const base = Prisma.Decimal.min(full, lawFor('PF_CEILING').monthly);
  const [employeeWages, employerWages] = [employeeOn, employerOn].map((on) => (on === 'FULL_PAY' ? full : base));
  const pensionWages = cover === 'PF_AND_PENSION' ? base : NONE;
  const pension = wholeRupees(share(pensionWages, lawFor('PF_PENSION').percent));
  return {
    cover: { cover, employeeOn, employerOn }, wages: employeeWages, pensionWages, insuranceWages: base,
    employee: wholeRupees(share(employeeWages, rate.employee)), pension, employer: wholeRupees(share(employerWages, rate.employer)).minus(pension),
    insurance: wholeRupees(share(base, lawFor('PF_INSURANCE').percent)),
  };
}

/** For somebody who is in ESI. `fullMonth`: the wages of a whole month, which decide whether the employee pays at all. */
export function esiOf(wages: Prisma.Decimal, fullMonth: Prisma.Decimal, law: readonly LawRow[], lastDay: Date): Esi {
  const rate = lawOn(law, 'ESI_RATE', TAMIL_NADU, lastDay)!;
  const noShare = lawOn(law, 'ESI_NO_SHARE', TAMIL_NADU, lastDay);
  const roundedUp = (percent: number) => share(wages, percent).toDecimalPlaces(0, Prisma.Decimal.ROUND_UP);
  const paysNothing = !!noShare && fullMonth.lte(new Prisma.Decimal(noShare.daily).times(noShare.days));
  return { wages, employee: paysNothing ? NONE : roundedUp(rate.employee), employer: roundedUp(rate.employer) };
}

/** What a registered company pays once a month on the PF wages of everybody together. */
export function pfAdminCharge(pfWages: Prisma.Decimal, law: readonly LawRow[], lastDay: Date): Prisma.Decimal {
  const { percent, least, leastWithoutMembers } = lawOn(law, 'PF_ADMIN', TAMIL_NADU, lastDay)!;
  return pfWages.isZero() ? new Prisma.Decimal(leastWithoutMembers) : Prisma.Decimal.max(least, wholeRupees(share(pfWages, percent)));
}

/**
 * What one of several runs of a month carries of the charge: what is due on the PF wages of all of them together, without what the
 * others carry already. Only for a company that is registered.
 */
export function adminChargeOf(pfWages: Prisma.Decimal, others: readonly { pfWages: Prisma.Decimal; carried: Prisma.Decimal }[], law: readonly LawRow[], lastDay: Date): Prisma.Decimal {
  const all = others.reduce((sum, other) => sum.plus(other.pfWages), pfWages);
  return Prisma.Decimal.max(0, others.reduce((due, { carried }) => due.minus(carried), pfAdminCharge(all, law, lastDay)));
}
