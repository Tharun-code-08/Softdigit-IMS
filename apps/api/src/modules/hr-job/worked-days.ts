import type { Prisma } from '@prisma/client';
import { businessDate } from '../../common/utils/business-date';
import { loadPerson, loadPunches } from '../attendance/attendance.loader';
import { counts } from '../attendance/punch';
import { punchesByDay, workDays } from '../attendance/punch-days';
import { dayAfter, dayBefore, formatDay, parseDay } from '../payroll/pay-lines';
import type { Who } from './job-store';

const DAY_MS = 24 * 3600_000;
/** A check-in belongs to a day by the shifts around it. */
const AROUND = 2 * DAY_MS;

/** The days from the first to the last one on which this person has a check-in that counts, oldest first. */
async function workedDays(tx: Prisma.TransactionClient, who: Who, first: Date, last: Date, timeZone: string): Promise<Date[]> {
  if (last < first) return [];
  const [from, to] = [new Date(first.getTime() - AROUND), new Date(last.getTime() + AROUND)];
  const { punches } = await loadPunches(tx, who, from, to, timeZone);
  const facts = punches.length ? await loadPerson(tx, who, from, to) : null;
  if (!facts) return [];
  return [...punchesByDay(workDays(facts, from, to), punches, timeZone)]
    .filter(([day, placed]) => day >= formatDay(first) && day <= formatDay(last) && placed.some(counts))
    .map(([day]) => parseDay(day))
    .sort((a, b) => a.getTime() - b.getTime());
}

/** The last day after this one on which the person worked, by their check-ins. */
export const workedLastAfter = async (tx: Prisma.TransactionClient, who: Who, day: Date, today: Date, timeZone: string): Promise<Date | null> =>
  (await workedDays(tx, who, dayAfter(day), dayAfter(today), timeZone)).at(-1) ?? null;

/** The first day before this one on which the person worked, by their check-ins. */
export async function workedFirstBefore(tx: Prisma.TransactionClient, who: Who, day: Date, timeZone: string): Promise<Date | null> {
  const first = await tx.hrPunch.findFirst({ where: who, orderBy: { time: 'asc' }, select: { time: true } });
  // A day earlier: a check-in after midnight can belong to the night shift before.
  return first && ((await workedDays(tx, who, businessDate(new Date(first.time.getTime() - DAY_MS), timeZone), dayBefore(day), timeZone))[0] ?? null);
}
