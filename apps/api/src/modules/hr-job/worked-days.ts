import type { Prisma } from '@prisma/client';
import { businessDate } from '../../common/utils/business-date';
import { loadPerson, loadPunches } from '../attendance/attendance.loader';
import { standing, type Correction } from '../attendance/corrections';
import { counts } from '../attendance/punch';
import { punchesByDay, workDays } from '../attendance/punch-days';
import { dayAfter, dayBefore, formatDay, parseDay } from '../payroll/pay-lines';
import type { Who } from './job-store';

const DAY_MS = 24 * 3600_000;
/** A check-in belongs to a day by the shifts around it. */
const AROUND = 2 * DAY_MS;

/** HR typed a time of that day or marked a half of it as present. */
function isWorkedByHand(corrections: Correction[]): boolean {
  const { times, result } = standing(corrections);
  return times !== null || result?.first === 'PRESENT' || result?.second === 'PRESENT';
}

/** The days from the first to the last one with a check-in that counts or with work that HR entered by hand, oldest first. */
async function workedDays(tx: Prisma.TransactionClient, who: Who, first: Date, last: Date, timeZone: string): Promise<Date[]> {
  if (last < first) return [];
  const [from, to] = [new Date(first.getTime() - AROUND), new Date(last.getTime() + AROUND)];
  const { punches, corrections } = await loadPunches(tx, who, from, to, timeZone);
  const facts = punches.length ? await loadPerson(tx, who, from, to) : null;
  const placed = facts ? [...punchesByDay(workDays(facts, from, to), { punches, corrections }, timeZone)] : [];
  const worked = new Set([
    ...placed.flatMap(([day, ofDay]) => (ofDay.some(counts) ? [day] : [])),
    ...[...corrections].flatMap(([day, ofDay]) => (isWorkedByHand(ofDay) ? [day] : [])),
  ]);
  return [...worked].filter((day) => day >= formatDay(first) && day <= formatDay(last)).sort().map(parseDay);
}

/** The last day after this one on which the person worked. */
export const workedLastAfter = async (tx: Prisma.TransactionClient, who: Who, day: Date, today: Date, timeZone: string): Promise<Date | null> =>
  (await workedDays(tx, who, dayAfter(day), dayAfter(today), timeZone)).at(-1) ?? null;

/** The first day before this one on which the person worked. */
export async function workedFirstBefore(tx: Prisma.TransactionClient, who: Who, day: Date, timeZone: string): Promise<Date | null> {
  const [punch, correction] = await Promise.all([
    tx.hrPunch.findFirst({ where: who, orderBy: { time: 'asc' }, select: { time: true } }),
    tx.hrDayCorrection.findFirst({ where: { ...who, undoneAt: null }, orderBy: { date: 'asc' }, select: { date: true } }),
  ]);
  // A day earlier: a check-in after midnight can belong to the night shift before.
  const starts = [punch && businessDate(new Date(punch.time.getTime() - DAY_MS), timeZone), correction?.date].flatMap((date) => date ?? []);
  if (!starts.length) return null;
  const first = new Date(Math.min(...starts.map((date) => date.getTime())));
  return (await workedDays(tx, who, first, dayBefore(day), timeZone))[0] ?? null;
}
