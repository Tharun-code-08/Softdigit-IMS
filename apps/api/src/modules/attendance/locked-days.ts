import type { Prisma } from '@prisma/client';
import { formatDay } from '../payroll/pay-lines';
import type { HandResult } from './corrections';
import type { Day, HalfResult } from './day-result';
import { seenOf } from './day-changes';
import type { PayDay } from './pay-day';
import type { PersonDays } from './person-days';

/** Days whose month is closed: they show as they were then. */
type Tx = Prisma.TransactionClient;
type Theirs = Pick<PersonDays, 'facts'>;

const COMPARED = ['first', 'second', 'workedMinutes', 'lateMinutes', 'earlyMinutes', 'extraMinutes', 'permissionMinutes', 'unpaidMinutes'] as const;
/** By what of it a day is another one. */
export type Compared = Pick<Day, (typeof COMPARED)[number]>;
export const comparedOf = (day: Day): Compared => Object.fromEntries(COMPARED.map((field) => [field, day[field]])) as Compared;

/** A day as it was when its month was closed, with everything HR saw of it but the check-ins themselves, which stand beside it. */
export type LockedDay = Omit<Day, 'punches' | 'locked'> & {
  /** What HR confirmed of extra time, of the day and of the week that ends with it. */
  extra: { day: { found: number; minutes: number } | null; week: { found: number; minutes: number } | null };
  holidayWork: { minutes: number; choice: 'DOUBLE_PAY' | 'OTHER_DAY'; otherDay: string | null } | null;
  /** The holiday that this day is free for. */
  standsFor: string | null;
  /** What nobody had settled before HR said how the day counts, for one person closed alone. Later days are compared with this. */
  found?: Compared;
};
/** `changed`: by what came or changed since, the day would be another one now, and HR has not kept it as it was. */
export type Locked = { month: string; changed: boolean };
export type Copy = { lockId: string; month: string; lockedAt: Date; day: LockedDay; pay: PayDay; /** What HR changed after the month was paid, and when. */ change: { first: HalfResult; second: HalfResult; pay: PayDay; at: Date } | null };

/**
 * The copies that stand, by the person and the day, in two queries. A change belongs to the copy that stood when it was entered: once the
 * month was opened and closed again it does not count any more. `at`: with the changes that counted at that moment, not those of now.
 */
export async function loadCopies(db: Pick<Tx, 'hrLockedDay' | 'hrPaidDayChange'>, companyId: string, employeeIds: string[], from: Date, to: Date, at?: Date): Promise<Map<string, Map<string, Copy>>> {
  const theirs = { companyId, employeeId: { in: employeeIds }, date: { gte: from, lte: to } };
  const rows = await db.hrLockedDay.findMany({ where: { ...theirs, standing: true }, select: { lockId: true, employeeId: true, date: true, day: true, pay: true, lock: { select: { month: true, lockedAt: true } } } });
  if (!rows.length) return new Map();
  const changes = await db.hrPaidDayChange.findMany({ where: { ...theirs, ...(at ? { enteredAt: { lte: at }, OR: [{ takenBackAt: null }, { takenBackAt: { gt: at } }] } : { takenBackAt: null }) }, orderBy: [{ enteredAt: 'asc' }, { id: 'asc' }], select: { employeeId: true, date: true, first: true, second: true, pay: true, enteredAt: true } });
  // The last one of a day wins.
  const changeOf = new Map(changes.map(({ employeeId, date, first, second, pay, enteredAt }) => [`${employeeId} ${formatDay(date)}`, { first: first as HalfResult, second: second as HalfResult, pay: pay as unknown as PayDay, at: enteredAt }]));
  const copies = new Map<string, Map<string, Copy>>();
  for (const { lockId, employeeId, date: day_, day, pay, lock } of rows) {
    const date = formatDay(day_);
    const ofPerson = copies.get(employeeId) ?? new Map<string, Copy>();
    const change = changeOf.get(`${employeeId} ${date}`);
    ofPerson.set(date, { lockId, month: formatDay(lock.month).slice(0, 7), lockedAt: lock.lockedAt, day: day as unknown as LockedDay, pay: pay as unknown as PayDay, change: change && change.at >= lock.lockedAt ? change : null });
    copies.set(employeeId, ofPerson);
  }
  return copies;
}

/**
 * Whether something came or changed since: the day of now is not the copy, nor what HR made of it after the month was paid. Also a
 * check-in beside a result by hand, which stays as it is: HR did not know of it when they set it.
 */
export function isAnotherDay(now: Day, { day, lockedAt, change }: Copy): boolean {
  if (now.corrected?.lookAgain === 'NEW_CHECK_IN' && now.punches.some(({ receivedAt }) => new Date(receivedAt) > (change?.at ?? lockedAt))) return true;
  const differs = (then: Compared) => COMPARED.some((field) => (now[field] ?? 0) !== (then[field] ?? 0));
  // HR heard of the halves they set, but not of other minutes in them.
  return differs(day.found ?? day) && (!change || now.first !== change.first || now.second !== change.second || now.workedMinutes !== change.pay.normalMinutes + change.pay.extraMinutes);
}

/** Whether HR still has to look at what came or changed since: they have not kept the copy beside just this. The one answer for the list, the drawer and the app. */
export const isToLookAt = (now: Day, copy: Copy, theirs: Theirs): boolean => isAnotherDay(now, copy) && !isCopyKept(theirs.facts.kept.get(now.date) ?? [], seenNow(theirs, now));

/** The copy in place of the day of now. Its check-ins are all that came, also since then. */
export function asLocked(now: Day, copy: Copy, theirs: Theirs): Day {
  const { extra: _extra, holidayWork: _work, standsFor: _for, endOpen: _open, cameOnLeave: _came, kept: _kept, found: _found, ...then } = copy.day;
  // The two for HR alone stand only where the day of now has them.
  const ofHr = 'endOpen' in now ? { endOpen: false, cameOnLeave: false, kept: copy.day.kept ?? null } : {};
  return { ...then, ...ofHr, ...(copy.change && { first: copy.change.first, second: copy.change.second }), punches: now.punches, waitingForHr: false, locked: { month: copy.month, changed: isToLookAt(now, copy, theirs) } };
}

/**
 * The same for extra time and its week, which read what HR set by hand and not the two halves: so a change after the month was paid
 * stands there as if HR had set it. A half on leave, paid or not, that the change left as it was they did not set. With the time of
 * closing, because check-ins that came later add no work to the day.
 */
export function asLockedForExtra(now: Day, copy: Copy, theirs: Theirs): Day {
  const locked = asLocked(now, copy, theirs);
  const day: Day = { ...locked, locked: { ...locked.locked!, at: copy.lockedAt } };
  const { change } = copy;
  if (!change) return day;
  const byHand = (half: 'first' | 'second') => (copy.day.leave?.[half] && change[half] === copy.day[half] ? (copy.day.corrected?.result?.[half] ?? null) : change[half]) as HandResult | null;
  const result = { id: '', reason: '', by: null, at: copy.lockedAt.toISOString(), first: byHand('first'), second: byHand('second') };
  return { ...day, corrected: { times: null, lookAgain: null, ...day.corrected, result } };
}

/**
 * Closed days before `before` that can be another one now: something came from a phone since, the person does not work here on them
 * any more, or they were closed for this person alone, whom a holiday for everybody does not wait for. Everything else about such a
 * day is refused, so only these are worked out again. Up to a year back, by the month, so that many people are read at once.
 */
export function olderDaysToLookAt(db: Pick<Tx, '$queryRaw'>, companyId: string, before: Date): Promise<{ employeeId: string; month: Date }[]> {
  return db.$queryRaw`
    SELECT DISTINCT k.employee_id AS "employeeId", l.month
    FROM hr_locked_days k JOIN hr_month_locks l ON l.id = k.lock_id JOIN employees e ON e.id = k.employee_id
    WHERE k.company_id = ${companyId}::uuid AND k.standing AND k.date < ${before}::date AND k.date >= ${before}::date - interval '12 months'
      AND (l.employee_id IS NOT NULL OR e.joining_date > k.date OR e.exit_date < k.date OR EXISTS (
        SELECT 1 FROM hr_punches p WHERE p.employee_id = k.employee_id AND p.received_at > l.locked_at AND p.time >= k.date - interval '1 day' AND p.time < k.date + interval '3 days'
      ))
    ORDER BY l.month, k.employee_id`;
}

/** Only a company that closes its months has such a setting, so the others cost no query. */
export const mayHaveCopies = (settings: readonly { key: string }[]): boolean => settings.some(({ key }) => key === 'CLOSE_FROM');

/** The days of these people as everybody sees them. `shown`: how a closed one shows. */
export async function withCopies<T extends Theirs & { days: Day[] }>(db: Pick<Tx, 'hrLockedDay' | 'hrPaidDayChange'>, companyId: string, people: Map<string, T & { person: { settings: readonly { key: string }[] } }>, from: Date, to: Date, shown = asLocked): Promise<Map<string, T & { person: { settings: readonly { key: string }[] } }>> {
  const [first] = people.values();
  if (!first || !mayHaveCopies(first.person.settings)) return people;
  const copies = await loadCopies(db, companyId, [...people.keys()], from, to);
  if (!copies.size) return people;
  return new Map([...people].map(([id, theirs]) => {
    const ofPerson = copies.get(id);
    return [id, ofPerson ? { ...theirs, days: theirs.days.map((day) => { const copy = ofPerson.get(day.date); return copy ? shown(day, copy, theirs) : day; }) } : theirs];
  }));
}

/** Beside what made the day of now, when HR kept its copy: the day looked like this then. */
export const COPY_KEPT = 'lockedSeen';
/**
 * The day as it is now, without what HR said when they kept it: that must not make it another one. The day of the app does not say
 * when HR decided about a check-in, so that is taken from the facts: it is the same text for everybody.
 */
export function seenNow(theirs: Theirs, day: Day): string {
  const decisionOf = new Map(theirs.facts.punches.map(({ id, decision }) => [id, decision && { by: decision.by, at: decision.at.toISOString(), reason: decision.reason }]));
  return seenOf(theirs, { ...day, kept: null, punches: day.punches.map((punch) => ({ ...punch, decision: decisionOf.get(punch.id) ?? null })) });
}
/** Whether HR has kept the copy of a closed day, for the day as it is now. `seen`: of seenNow. */
export const isCopyKept = (kept: readonly { basis: object }[], seen: string): boolean => kept.some(({ basis }) => (basis as Record<string, unknown>)[COPY_KEPT] === seen);
