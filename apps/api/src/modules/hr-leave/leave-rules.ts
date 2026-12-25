import type { EmploymentType, HrLeaveCredit, HrLeaveJoining, HrLeaveKind, HrLeaveType } from '@prisma/client';
import { lawOn, TAMIL_NADU, type LawRow } from '../hr-settings/law-values';
import { newestFirst, type FromDay } from '../hr-setup/shift-times';
import { leaveYearOf } from './leave-year';

/**
 * Leave types and their rules by date. No database here: what is stored and what the law says goes in. Every date is a
 * calendar day at UTC midnight, as `@db.Date` columns hold it.
 */
export type LeaveRules = {
  credit: HrLeaveCredit;
  /** A year, in whole or half days. */
  days: number;
  /** The waiting time from the joining day on. */
  afterMonths: number;
  joining: HrLeaveJoining;
  /** So many days go into the next leave year; null: all of them. */
  carryOver: number | null;
  halfDays: boolean;
  /** Empty: everybody. */
  forWhom: EmploymentType[];
  /** HR records it, and nobody asks for it. */
  onlyHr: boolean;
};
export type TypeFacts = Pick<HrLeaveType, 'id' | 'kind' | 'name' | 'shortName' | 'archived' | 'restoredOn'> & { versions: (FromDay & LeaveRules)[] };

/** The two settings that leave hangs on: the month with which the leave year starts, and the first day on which leave is kept here. */
export type LeaveStart = { yearStart: number; from: Date };

/** What the law gives: at least so many days, after at most so many months, and at least so many that can be saved up. */
export type Least = { days: number; afterMonths: number; carryOver: number };

/** `field`: as the body of a request names it. */
export type Wrong = { code: 'BELOW_LAW' | 'RULES_DO_NOT_FIT' | 'CREDIT_WITH_THE_YEAR'; field: keyof LeaveRules | 'validFrom'; message: string };

/** Days of the others are not counted: all of maternity leave is paid, and nothing of leave without pay. */
export const hasBalance = (kind: HrLeaveKind): boolean => kind !== 'MATERNITY' && kind !== 'UNPAID';

/** "1 day", "0.5 days" */
export const inDays = (days: number): string => `${days} ${days === 1 ? 'day' : 'days'}`;

/** Null for a kind that the law gives no number for. */
export function leastOf(law: readonly LawRow[], kind: HrLeaveKind, day: Date): Least | null {
  if (kind === 'EARNED') {
    const [given, limit] = [lawOn(law, 'LEAVE_EARNED', TAMIL_NADU, day), lawOn(law, 'LEAVE_EARNED_LIMIT', TAMIL_NADU, day)];
    return given && limit && { ...given, carryOver: limit.days };
  }
  if (kind !== 'SICK' && kind !== 'CASUAL') return null;
  const given = lawOn(law, kind === 'SICK' ? 'LEAVE_SICK' : 'LEAVE_CASUAL', TAMIL_NADU, day);
  return given && { days: given.days, afterMonths: 0, carryOver: 0 };
}

/** The types that a company has before it changes anything: exactly what the law gives, and leave without pay. */
export function startTypes(law: readonly LawRow[], day: Date): (LeaveRules & Pick<HrLeaveType, 'kind' | 'name' | 'shortName'>)[] {
  const forEverybody = { joining: 'ALL' as const, halfDays: true, forWhom: [], onlyHr: false };
  const byLaw = (kind: HrLeaveKind, name: string, shortName: string) => ({ ...forEverybody, kind, name, shortName, credit: 'YEARLY' as const, ...leastOf(law, kind, day)! });
  return [
    byLaw('EARNED', 'Earned leave', 'Earned'),
    byLaw('SICK', 'Sick leave', 'Sick'),
    byLaw('CASUAL', 'Casual leave', 'Casual'),
    { ...forEverybody, kind: 'UNPAID', name: 'Leave without pay', shortName: 'Unpaid', credit: 'NONE', days: 0, afterMonths: 0, carryOver: 0 },
  ];
}

/** The first thing that is below the law, or that does not fit together. */
export function wrongRules(kind: HrLeaveKind, { credit, days, afterMonths, carryOver, forWhom, onlyHr }: LeaveRules, least: Least | null): Wrong | null {
  const below = (field: Wrong['field'], message: string): Wrong => ({ code: 'BELOW_LAW', field, message });
  const unfit = (field: Wrong['field'], message: string): Wrong => ({ code: 'RULES_DO_NOT_FIT', field, message });
  if (least) {
    if (credit === 'NONE') return below('credit', 'The law gives these days every year.');
    if (days < least.days) return below('days', `The law gives at least ${least.days} days a year.`);
    if (afterMonths > least.afterMonths) {
      return below('afterMonths', least.afterMonths ? `The law gives these days after at most ${least.afterMonths} months.` : 'The law gives these days from the first day on.');
    }
    if (carryOver !== null && carryOver < least.carryOver) return below('carryOver', `The law lets people save up ${least.carryOver} days. Choose ${least.carryOver} or more, or no limit.`);
    if (forWhom.length) return below('forWhom', 'These days are for everybody.');
  }
  if (kind === 'EARNED' && credit === 'MONTHLY' && afterMonths) return unfit('credit', 'By the month only without a waiting time. Otherwise the days come later than the law gives them.');
  if ((kind === 'DAY_OFF_OWED' || !hasBalance(kind)) && credit !== 'NONE') return unfit('credit', 'This kind has no days of its own each year.');
  if (kind === 'DAY_OFF_OWED' && carryOver !== null) return unfit('carryOver', 'A day off that is owed does not lapse.');
  if (kind === 'MATERNITY' && !onlyHr) return unfit('onlyHr', 'Only HR records maternity leave.');
  if (credit !== 'NONE') return days > 0 && days <= 365 && Number.isInteger(days * 2) ? null : unfit('days', 'Type how many days a year, such as 12 or 0.5.');
  if (days) return unfit('days', 'Days that are given by hand have no number a year.');
  return afterMonths ? unfit('afterMonths', 'Days that are given by hand have no waiting time.') : null;
}

/** Allowed with a warning: by the month these days can come later than the law gives them. */
export const isLaterThanLaw = (kind: HrLeaveKind, credit: HrLeaveCredit): boolean => credit === 'MONTHLY' && (kind === 'SICK' || kind === 'CASUAL');

/**
 * What is wrong when the days are given in another way from a day on: by the year, by the month or by hand. Inside a leave
 * year they would come twice, or only a part of them. Up to the first day of leave it is fine: nothing is given before it.
 */
export function wrongSwitch({ kind, versions }: Pick<TypeFacts, 'kind' | 'versions'>, start: LeaveStart | null): Wrong | null {
  if (!start) return null;
  const wrong = (message: string): Wrong => ({ code: 'CREDIT_WITH_THE_YEAR', field: 'validFrom', message });
  const oldestFirst = newestFirst(versions).reverse();
  for (const [place, { credit, validFrom }] of oldestFirst.entries()) {
    const before = oldestFirst[place - 1];
    if (!before || !validFrom || credit === before.credit || validFrom <= start.from) continue;
    if (validFrom > leaveYearOf(validFrom, start.yearStart).from) return wrong('How the days are given can change only on the first day of a leave year.');
    // Whoever is still waiting then would get their days month by month, and later than the law gives them.
    if (kind === 'EARNED' && credit === 'MONTHLY' && before.afterMonths) return wrong('First give earned leave without a waiting time for one leave year.');
  }
  return null;
}
