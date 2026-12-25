import type { EmploymentType, HrLegalGroup, Prisma } from '@prisma/client';
import { employedDays, payMonth, type Employment, type PayMonth } from '../month-pay';
import { daysInclusive } from '../pay-lines';

/** The head counts for the labour welfare fund, which a company pays once a year. No database here. */
export type WelfarePerson = Employment & {
  employeeId: string;
  /** Empty counts as a worker. */
  legalGroup: HrLegalGroup | null;
  employmentType: EmploymentType;
  apprentice: boolean;
  /** Wages of a whole month, without unpaid days and extra time. */
  fullMonthlyWages: Prisma.Decimal;
  /** The share of the employee was taken from the pay. */
  shareTaken: boolean;
};

export type WelfareLaw = {
  /** The month whose pay it is taken from. Whoever is employed on its last day counts. */
  month: number;
  /** For companies with so many people on a day of the 12 months that end with it, and after so many days of employment in them. */
  people: number;
  days: number;
  /** Full monthly wages up to which a supervisor counts. */
  supervisorUpTo: number;
};

export type LeftOutReason = 'MANAGER' | 'SUPERVISOR' | 'APPRENTICE' | 'PART_TIME' | 'TOO_FEW_DAYS';
export type WelfareCounts = {
  /** Everybody counted who is employed on the last day. The other three add up to it. */
  total: number;
  leftOut: number;
  notRecovered: number;
  recovered: number;
  /** Who is left out, and why. */
  leftOutPeople: { employeeId: string; reason: LeftOutReason }[];
};

const isEmployedOn = (person: Employment, day: Date) => employedDays(person, { start: day, end: day, days: 1 }) !== null;

/** The most people on one day. It is reached on the first day of the period or on a day somebody joins. */
function mostPeople(people: Employment[], period: PayMonth): number {
  const joined = people.flatMap(({ joiningDate }) => (joiningDate && joiningDate > period.start && joiningDate <= period.end ? [joiningDate.getTime()] : []));
  const days = [...new Set([period.start.getTime(), ...joined])].map((day) => new Date(day));
  return Math.max(...days.map((day) => people.filter((person) => isEmployedOn(person, day)).length));
}

/** Why somebody who is employed on the last day has nothing to do with the fund. Null: the fund is for this person. */
function leftOutReason(person: WelfarePerson, period: PayMonth, law: WelfareLaw): LeftOutReason | null {
  if (person.legalGroup === 'MANAGER') return 'MANAGER';
  if (person.legalGroup === 'SUPERVISOR' && person.fullMonthlyWages.gt(law.supervisorUpTo)) return 'SUPERVISOR';
  if (person.apprentice) return 'APPRENTICE';
  if (person.employmentType === 'PART_TIME') return 'PART_TIME';
  const employed = employedDays(person, period);
  return !employed || daysInclusive(employed.from, employed.to) < law.days ? 'TOO_FEW_DAYS' : null;
}

/**
 * The counts for a year. `people`: everybody of the company, all shops together, also those who left during the year. They
 * decide whether the fund is for the company; null when there were never enough. The counts and the list have only those who
 * are `isCounted`, because not everybody may see all people.
 */
export function welfareFundCounts(people: WelfarePerson[], year: number, law: WelfareLaw, isCounted: (person: WelfarePerson) => boolean): WelfareCounts | null {
  // The 12 months up to the last day, that day included.
  const [start, end] = [payMonth(year, law.month - 11).start, payMonth(year, law.month).end];
  const period: PayMonth = { start, end, days: daysInclusive(start, end) };
  if (mostPeople(people, period) < law.people) return null;

  const there = people.filter((person) => isCounted(person) && isEmployedOn(person, end)).map((person) => ({ ...person, reason: leftOutReason(person, period, law) }));
  const covered = there.filter(({ reason }) => !reason);
  const recovered = covered.filter(({ shareTaken }) => shareTaken).length;
  return {
    total: there.length, leftOut: there.length - covered.length, notRecovered: covered.length - recovered, recovered,
    leftOutPeople: there.flatMap(({ employeeId, reason }) => (reason ? [{ employeeId, reason }] : [])),
  };
}
