import type { Prisma } from '@prisma/client';
import { versionOn } from '../hr-setup/shift-times';

/**
 * Rates and limits of the law, the same for every company. A new value is a new row with its first day, and only a
 * migration writes one. Nobody asks for a number of the law anywhere else.
 */
export type LawValues = {
  /** Earned leave: days a year, once somebody has worked for so many months. */
  LEAVE_EARNED: { days: number; afterMonths: number };
  LEAVE_SICK: { days: number };
  LEAVE_CASUAL: { days: number };
  /** So many days of earned leave can be saved up. */
  LEAVE_EARNED_LIMIT: { days: number };
  /** Shops with 10 or more workers: a day for every so many worked, once so many are worked in the calendar year. */
  LEAVE_WORKED: { every: number; everyUnder18: number; after: number };
};
export type LawKey = keyof LawValues;
export type LawRow = { state: string; key: string; validFrom: Date; value: unknown };

/** The states with rows of their own. Until a shop says its state, it counts as Tamil Nadu. */
export const TAMIL_NADU = 'TN';

/** What the law says on a day: for the state, else for all India. Null when it says nothing. */
export function lawOn<K extends LawKey>(rows: readonly LawRow[], key: K, state: string, day: Date): LawValues[K] | null {
  const of = (place: string) => versionOn(rows.filter((row) => row.key === key && row.state === place), day);
  return ((of(state) ?? of(''))?.value ?? null) as LawValues[K] | null;
}

/** What lawOn needs, also the rows that start later. */
export const loadLawValues = (db: Pick<Prisma.TransactionClient, 'hrLawValue'>): Promise<LawRow[]> =>
  db.hrLawValue.findMany({ select: { state: true, key: true, validFrom: true, value: true } });
