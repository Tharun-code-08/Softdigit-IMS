import type { Prisma } from '@prisma/client';
import { versionOn } from '../hr-setup/shift-times';
import { formatDay } from '../payroll/pay-lines';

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
 * migration writes one.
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
  /** The day of the month after the salary month until which it is paid and filed. */
  PF_DUE: { day: number };
  ESI_DUE: { day: number };
  /** Of the month after the payment; what is paid in March has a last day of its own, such as 04-30. */
  INCOME_TAX_DUE: { day: number; march: string };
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
  /** So much of the pay of a month can all its deductions take together. */
  DEDUCTIONS_LIMIT: { percent: number };
  /**
   * All open advances of a person together: so many months of pay. An advance is paid back within so many cuts, one a month, and each is
   * at most the pay divided by `part`.
   */
  ADVANCE_LIMITS: { months: number; cuts: number; part: number };
  /** The pay of a month is due on this day of the next one at the latest. */
  PAY_DAY: { latest: number };
  /** Whoever leaves has to be paid within so many working days. */
  LEAVER_PAY: { workingDays: number };
  /** A day of leave is worth the average of a day worked in so many months before the last one. */
  LEAVE_DAY_PAY: { months: number };
  PT_TOWN: ProfessionalTax;
  PT_CHENNAI: ProfessionalTax;
  PT_VILLAGE: ProfessionalTax;
  /** In towns: when there was no pay in the month of the cut, it is paid so many days after the first pay that follows. */
  PT_LATE_CUT: { days: number };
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

export const TAMIL_NADU = 'TN';

function rowOn(rows: readonly LawRow[], key: LawKey, state: string, day: Date): LawRow | undefined {
  const of = (place: string) => versionOn(rows.filter((row) => row.key === key && row.state === place), day);
  return of(state) ?? of('');
}

/** What the law says on a day: for the state, else for all India. Null when it says nothing. */
export const lawOn = <K extends LawKey>(rows: readonly LawRow[], key: K, state: string, day: Date): LawValues[K] | null =>
  (rowOn(rows, key, state, day)?.value ?? null) as LawValues[K] | null;

/** Since when that value holds, for each key that has one: which row was used, in a way that is the same in every database. */
export const lawSince = (rows: readonly LawRow[], keys: readonly LawKey[], state: string, day: Date): Partial<Record<LawKey, string>> =>
  Object.fromEntries(keys.flatMap((key) => {
    const row = rowOn(rows, key, state, day);
    return row ? [[key, formatDay(row.validFrom)]] : [];
  }));

/** What lawOn needs, also the rows that start later. */
export const loadLawValues = (db: Pick<Prisma.TransactionClient, 'hrLawValue'>): Promise<LawRow[]> =>
  db.hrLawValue.findMany({ select: { state: true, key: true, validFrom: true, value: true } });
