import type { HrJobLine, HrLeaveLine } from '@prisma/client';
import { addMonthsClamped } from '../../common/plans/billing-quote';
import { workingPeriod, type Employment } from '../hr-setup/roster-day';
import { versionOn, type FromDay } from '../hr-setup/shift-times';
import { dayBefore, formatDay } from '../payroll/pay-lines';
import type { LeaveRules, LeaveStart, TypeFacts } from './leave-rules';
import { leaveYearOf, leaveYears, monthsInto, type LeaveYear } from './leave-year';

/**
 * Which days of leave somebody gets, and when. No database here: the job that writes them, the balance and the check of a
 * file with opening balances need the same answer.
 */
export type LineFacts = Omit<HrLeaveLine, 'companyId' | 'employeeId' | 'days'> & { days: number };
export type Worker = Employment & {
  /** Never empty, and one of them holds from any day. */
  jobLines: (FromDay & Pick<HrJobLine, 'employmentType'>)[];
};
export type LeavePerson = Worker & {
  /** Everything in the ledger, of every type. */
  lines: LineFacts[];
};
/** `key`: nobody gets it twice, whoever writes it. */
export type Credit = { key: string; day: Date; days: number };

const isSameDay = (a: Date | null, b: Date) => a?.getTime() === b.getTime();

/** The rules of a type on a day on which it is for the person: they work here, and the type has started. */
function rulesFor(person: Worker, type: TypeFacts, day: Date): LeaveRules | null {
  const rules = versionOn(type.versions, day);
  if (!rules || (type.restoredOn && day < type.restoredOn) || !workingPeriod(person, day, day)) return null;
  return !rules.forWhom.length || rules.forWhom.includes(versionOn(person.jobLines, day)!.employmentType) ? rules : null;
}
export const isFor = (person: Worker, type: TypeFacts, day: Date): boolean => rulesFor(person, type, day) !== null;

/** The joining day itself when there is no waiting time. Null without a joining day: then nobody waits. */
const waitingEnds = ({ joiningDate }: LeavePerson, { afterMonths }: LeaveRules) => joiningDate && addMonthsClamped(joiningDate, afterMonths);

type Right = { day: Date; rules: LeaveRules };

/** The first day of a period on which the type is for the person and their waiting time is over. That can begin only on these days. */
function firstRight(person: LeavePerson, type: TypeFacts, from: Date, to: Date): Right | null {
  const begins = [from, type.restoredOn, ...person.jobLines.map(({ validFrom }) => validFrom), ...type.versions.flatMap((version) => [version.validFrom, waitingEnds(person, version)])];
  const days = begins.filter((day): day is Date => !!day && day >= from && day <= to).sort((a, b) => a.getTime() - b.getTime());
  for (const day of days) {
    const rules = rulesFor(person, type, day);
    if (rules && (waitingEnds(person, rules) ?? day) <= day) return { day, rules };
  }
  return null;
}

/** All days of the year, or the share for the months that are left: up to the next half day, and the month of the first day counts whole. */
function yearlyDays(person: LeavePerson, type: TypeFacts, { day, rules }: Right, year: LeaveYear): number {
  const isWhole =
    rules.joining === 'ALL' ||
    // The waiting time ends. The law gives all days of earned leave then, and other leave does the same.
    (rules.afterMonths > 0 && isSameDay(waitingEnds(person, rules), day)) ||
    // New rules of earned leave begin: a share could be less than the law gives.
    (type.kind === 'EARNED' && type.versions.some(({ validFrom }) => isSameDay(validFrom, day)));
  return isWhole ? rules.days : Math.ceil((rules.days * (12 - monthsInto(day, year))) / 6) / 2;
}

/** The part of the n-th month. Rounded so that the parts of a whole year are exactly its days. */
function monthlyDays({ days }: LeaveRules, n: number): number {
  const until = (months: number) => Math.round((days * 100 * months) / 12);
  return (until(n) - until(n - 1)) / 100;
}

/**
 * Every credit until a day, from the first day of leave on. What was written plays no part, so the same question always has
 * the same answer.
 */
export function creditsOf(person: LeavePerson, type: TypeFacts, start: LeaveStart, until: Date): Credit[] {
  if (type.archived) return [];
  const credits: Credit[] = [];
  // From the first day of the leave year on, also when leave starts inside it: the share of a month counts from there.
  for (const year of leaveYears(start.from, until, start.yearStart)) {
    const first = firstRight(person, type, year.from, year.to);
    if (!first) continue;
    if (first.rules.credit === 'YEARLY') credits.push({ key: `YEAR:${year.year}`, day: first.day, days: yearlyDays(person, type, first, year) });
    const firstMonth = monthsInto(first.day, year);
    for (let month = firstMonth; month < 12; month += 1) {
      const from = addMonthsClamped(year.from, month);
      const right = firstRight(person, type, from, dayBefore(addMonthsClamped(from, 1)));
      if (right?.rules.credit === 'MONTHLY') credits.push({ key: `MONTH:${formatDay(from).slice(0, 7)}`, day: right.day, days: monthlyDays(right.rules, month - firstMonth + 1) });
    }
  }
  return credits.filter(({ day }) => day >= start.from && day <= until);
}

/**
 * What today's joining day gives in place of a written credit: the same, other days, or nothing. The credit itself when that
 * day allows it and something else has changed since, such as the job or the rules: people keep what was given.
 */
export function byJoiningDay(person: LeavePerson, type: TypeFacts, start: LeaveStart, written: LineFacts): Pick<Credit, 'day' | 'days'> | undefined {
  const { key, day, days } = written;
  const year = leaveYearOf(day, start.yearStart);
  const rules = versionOn(type.versions, day)!;
  // Of the whole leave year, also when leave started inside it: days that were due before that are not lost.
  const given = (joiningDate: Date | null) =>
    creditsOf({ ...person, joiningDate }, { ...type, restoredOn: null }, { ...start, from: year.from }, year.to).find((credit) => credit.key === key);

  if ((waitingEnds(person, rules) ?? day) <= day) {
    // Nobody knows since when the type was in the archive, and so what it gave before it came back.
    const wasAway = !!type.restoredOn && type.restoredOn > year.from;
    // Somebody whose waiting time ends on that day, or the day before, still gets it: then only the joining day is another one.
    const ends = addMonthsClamped(day, -rules.afterMonths);
    const isStillGiven = [ends, dayBefore(ends)].map(given).some((credit) => credit && isSameDay(credit.day, day) && credit.days === days);
    if (wasAway || !isStillGiven) return written;
  }
  const now = given(person.joiningDate);
  // The parts of two months can differ by a hundredth. That is nothing to put right.
  return now && Math.abs(now.days - days) < 0.02 ? { day: now.day, days } : now;
}
