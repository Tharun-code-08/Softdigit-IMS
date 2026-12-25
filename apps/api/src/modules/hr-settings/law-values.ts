import type { Prisma } from '@prisma/client';
import { versionOn } from '../hr-setup/shift-times';

/** Professional tax for a half-year, by the income of a half-year. The last amount is for everything above the last limit. */
type ProfessionalTax = {
  upTo: number[];
  amounts: number[];
  /** The months whose pay it is taken from, and the last days to pay it to the place, such as 09-30. April to September first. */
  cutMonths: number[];
  payBy: string[];
  /** Towns whose own amounts are not certain: they get none to start with. */
  notFor?: string[];
};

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

  /** Wages of a month up to which PF is taken. */
  PF_CEILING: { monthly: number };
  /** In percent, as every rate here. */
  PF_RATE: { employee: number; employer: number };
  /** Comes out of the share of the employer, until somebody is so old. */
  PF_PENSION: { percent: number; untilAge: number };
  PF_INSURANCE: { percent: number };
  /** For the whole company and month: at least so much, and so much without any member. */
  PF_ADMIN: { percent: number; least: number; leastWithoutMembers: number };
  /** From so many people on a company has to register. Apprentices do not count for PF. */
  PF_PEOPLE: { people: number };
  /** Wages of a month up to which somebody is in ESI. */
  ESI_CEILING: { monthly: number; withDisability: number };
  ESI_RATE: { employee: number; employer: number };
  /** With wages of so much a day or less, a month being so many days, the employee pays nothing. */
  ESI_NO_SHARE: { daily: number; days: number };
  ESI_PEOPLE: { people: number };
  /** So much of all pay can be allowances. What is above counts as wages. */
  WAGES_ALLOWANCES: { percent: number };
  PT_TOWN: ProfessionalTax;
  PT_CHENNAI: ProfessionalTax;
  PT_VILLAGE: ProfessionalTax;
  /** The most that one person pays in a year. */
  PT_LIMIT: { yearly: number };
  /** The labour welfare fund, once a year. */
  LWF_AMOUNT: { employee: number; employer: number };
  /** For companies with so many people, after so many days of employment, and for supervisors up to so much a month. */
  LWF_WHO: { people: number; days: number; supervisorUpTo: number };
  LWF_DATES: { month: number; payBy: string };
  /** Pay of a tax year up to which somebody with nothing but a salary pays no income tax. */
  TAX_FREE_PAY: { yearly: number };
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
