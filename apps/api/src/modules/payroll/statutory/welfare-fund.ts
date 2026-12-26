import { type HrJobLine, Prisma } from '@prisma/client';
import { lawOn, type LawRow, TAMIL_NADU } from '../../hr-settings/law-values';
import { type Employment, workingPeriod } from '../../hr-setup/roster-day';
import type { PayMonth } from '../month-pay';
import { dayAfter, daysInclusive } from '../pay-lines';
import { monthsLater } from '../pay-months';

/** The labour welfare fund, once a year with the pay of one month. No database here. */
export type JobFacts = Pick<HrJobLine, 'legalGroup' | 'employmentType' | 'apprentice'>;
/** `job`: on the last day of the month. `monthWages`: the wages of a full month. `gross`: what the month itself pays. */
type FundPerson = Employment & { isInTamilNadu: boolean; job: JobFacts | undefined; monthWages: Prisma.Decimal; gross: Prisma.Decimal };
export type FundShares = { employee: Prisma.Decimal; employer: Prisma.Decimal };

/** The first day of the 12 months that end with this one. */
export const twelveMonthsTo = (month: PayMonth): Date => monthsLater(month.start, -11);

/** Whether the fund is paid with this month. */
export const isFundMonth = (law: readonly LawRow[], month: PayMonth): boolean => lawOn(law, 'LWF_DATES', TAMIL_NADU, month.end)?.month === month.start.getUTCMonth() + 1;

/** How many people worked here on the day with the most of them. */
export function mostPeople(everybody: readonly Employment[], from: Date, to: Date): number {
  const changes = new Map<number, number>();
  const add = (day: Date, people: number) => changes.set(day.getTime(), (changes.get(day.getTime()) ?? 0) + people);
  for (const person of everybody) {
    const works = workingPeriod(person, from, to);
    if (!works) continue;
    add(works.first, 1);
    add(dayAfter(works.last!), -1);
  }
  let [now, most] = [0, 0];
  for (const [, people] of [...changes].sort(([a], [b]) => a - b)) {
    now += people;
    most = Math.max(most, now);
  }
  return most;
}

/** What the person and the company pay with a month; null: nothing. `people`: mostPeople of the 12 months that end with it. */
export function welfareFund(person: FundPerson, people: number, law: readonly LawRow[], month: PayMonth): FundShares | null {
  if (!isFundMonth(law, month)) return null;
  const [who, amount] = [lawOn(law, 'LWF_WHO', TAMIL_NADU, month.end), lawOn(law, 'LWF_AMOUNT', TAMIL_NADU, month.end)];
  if (!who || !amount || people < who.people || !person.isInTamilNadu) return null;
  const works = workingPeriod(person, twelveMonthsTo(month), month.end);
  if (!works || works.last! < month.end || daysInclusive(works.first, works.last!) < who.days) return null;
  const { job, monthWages, gross } = person;
  if (job?.apprentice || job?.employmentType === 'PART_TIME' || job?.legalGroup === 'MANAGER') return null;
  if (job?.legalGroup === 'SUPERVISOR' && monthWages.gt(who.supervisorUpTo)) return null;
  return { employee: new Prisma.Decimal(gross.gt(0) ? amount.employee : 0), employer: new Prisma.Decimal(amount.employer) };
}
