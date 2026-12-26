import type { Prisma } from '@prisma/client';
import { formatDay } from '../payroll/pay-lines';
import type { Day, HalfResult } from './day-result';
import type { PayDay } from './pay-day';

/** Days whose month is closed: they show as they were then. */
type Tx = Prisma.TransactionClient;

/** A day as it was when its month was closed, with everything HR saw of it but the check-ins themselves, which stand beside it. */
export type LockedDay = Omit<Day, 'punches' | 'locked'> & {
  /** What HR confirmed of extra time, of the day and of the week that ends with it. */
  extra: { day: { found: number; minutes: number } | null; week: { found: number; minutes: number } | null };
  holidayWork: { minutes: number; choice: 'DOUBLE_PAY' | 'OTHER_DAY'; otherDay: string | null } | null;
  /** The holiday that this day is free for. */
  standsFor: string | null;
};
/** `changed`: by what came or changed since, the day would be another one now. */
export type Locked = { month: string; changed: boolean };
export type Copy = { lockId: string; month: string; lockedAt: Date; day: LockedDay; pay: PayDay; /** What HR changed after the month was paid. */ change: { first: HalfResult; second: HalfResult; pay: PayDay } | null };

/** The copies that stand, by the person and the day, in two queries. */
export async function loadCopies(db: Pick<Tx, 'hrLockedDay' | 'hrPaidDayChange'>, companyId: string, employeeIds: string[], from: Date, to: Date): Promise<Map<string, Map<string, Copy>>> {
  const theirs = { companyId, employeeId: { in: employeeIds }, date: { gte: from, lte: to } };
  const rows = await db.hrLockedDay.findMany({ where: { ...theirs, standing: true }, select: { lockId: true, employeeId: true, date: true, day: true, pay: true, lock: { select: { month: true, lockedAt: true } } } });
  if (!rows.length) return new Map();
  const changes = await db.hrPaidDayChange.findMany({ where: { ...theirs, takenBackAt: null }, orderBy: [{ enteredAt: 'asc' }, { id: 'asc' }], select: { employeeId: true, date: true, first: true, second: true, pay: true } });
  // The last one of a day wins.
  const changeOf = new Map(changes.map(({ employeeId, date, first, second, pay }) => [`${employeeId} ${formatDay(date)}`, { first: first as HalfResult, second: second as HalfResult, pay: pay as unknown as PayDay }]));
  const copies = new Map<string, Map<string, Copy>>();
  for (const { lockId, employeeId, date: day_, day, pay, lock } of rows) {
    const date = formatDay(day_);
    const ofPerson = copies.get(employeeId) ?? new Map<string, Copy>();
    ofPerson.set(date, { lockId, month: formatDay(lock.month).slice(0, 7), lockedAt: lock.lockedAt, day: day as unknown as LockedDay, pay: pay as unknown as PayDay, change: changeOf.get(`${employeeId} ${date}`) ?? null });
    copies.set(employeeId, ofPerson);
  }
  return copies;
}

const COMPARED = ['first', 'second', 'workedMinutes', 'lateMinutes', 'earlyMinutes', 'extraMinutes', 'permissionMinutes', 'unpaidMinutes'] as const;
/** Whether the day of now is another one than the copy, with what HR has changed about it since. */
export function isAnotherDay(now: Day, { day, change }: Copy): boolean {
  const then = change ? { ...day, first: change.first, second: change.second } : day;
  return COMPARED.some((field) => (now[field] ?? 0) !== (then[field] ?? 0));
}

/** The copy in place of the day of now. Its check-ins are all that came, also since then. */
export function asLocked(now: Day, copy: Copy): Day {
  const { extra: _extra, holidayWork: _work, standsFor: _for, endOpen: _open, cameOnLeave: _came, kept: _kept, ...then } = copy.day;
  // The two for HR alone stand only where the day of now has them.
  const ofHr = 'endOpen' in now ? { endOpen: false, cameOnLeave: false, kept: copy.day.kept ?? null } : {};
  return { ...then, ...ofHr, ...(copy.change && { first: copy.change.first, second: copy.change.second }), punches: now.punches, waitingForHr: false, locked: { month: copy.month, changed: isAnotherDay(now, copy) } };
}

/** Only a company that closes its months has such a setting, so the others cost no query. */
export const mayHaveCopies = (settings: readonly { key: string }[]): boolean => settings.some(({ key }) => key === 'CLOSE_FROM');

/** The days of these people as everybody sees them. */
export async function withCopies<T extends { days: Day[] }>(db: Pick<Tx, 'hrLockedDay' | 'hrPaidDayChange'>, companyId: string, people: Map<string, T & { person: { settings: readonly { key: string }[] } }>, from: Date, to: Date): Promise<Map<string, T & { person: { settings: readonly { key: string }[] } }>> {
  const [first] = people.values();
  if (!first || !mayHaveCopies(first.person.settings)) return people;
  const copies = await loadCopies(db, companyId, [...people.keys()], from, to);
  if (!copies.size) return people;
  return new Map([...people].map(([id, theirs]) => {
    const ofPerson = copies.get(id);
    return [id, ofPerson ? { ...theirs, days: theirs.days.map((day) => { const copy = ofPerson.get(day.date); return copy ? asLocked(day, copy) : day; }) } : theirs];
  }));
}

/** Beside what made the day of now, when HR kept its copy: the day looked like this then. */
export const COPY_KEPT = 'lockedSeen';
/** Whether HR has kept the copy of a closed day, for the day as it is now. `seen`: of seenOf. */
export const isCopyKept = (kept: readonly { basis: object }[], seen: string): boolean => kept.some(({ basis }) => (basis as Record<string, unknown>)[COPY_KEPT] === seen);
