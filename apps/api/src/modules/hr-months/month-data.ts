import type { HrHolidayKind, HrLeaveKind, Prisma } from '@prisma/client';
import type { Clock } from '../attendance/day-changes';
import type { HandResult } from '../attendance/corrections';
import type { Day, HalfResult } from '../attendance/day-result';
import type { ExtraView, SeenDay } from '../attendance/extra-days';
import { loadExtra } from '../attendance/extra.loader';
import { comparedOf, type Compared, type LockedDay } from '../attendance/locked-days';
import { payDayOf, shiftMinutes, type PayDay } from '../attendance/pay-day';
import { monthOf, type PersonDays } from '../attendance/person-days';
import { workDays } from '../attendance/punch-days';
import { balanceOn, entriesOf } from '../hr-leave/balance';
import { hasBalance } from '../hr-leave/leave-rules';
import { leaveStartOf, loadLeavePeople, readTypes } from '../hr-leave/leave.loader';
import { shopOn } from '../hr-setup/roster-day';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { groupBy } from '../payroll/run-staff';
import { whatBlocks, type BlockingLine } from './blockers';
import { leaveLeftOf, lockedDayOf, type LeaveLeft } from './locked-day';

type Tx = Prisma.TransactionClient;
/** The days of so many people are worked out together: more at once would need much memory. */
const PEOPLE_AT_ONCE = 200;

export type MonthOfPerson = { view: ExtraView; theirs: PersonDays; closed: ReadonlySet<string>; blocking: BlockingLine[]; /** What these days were before HR said how they count. */ found?: ReadonlyMap<string, Compared> };

/**
 * What the days of one month say about these people, and what still has to be settled. In a fixed number of queries for each part of
 * them. `hasPermission`: while it is off, nobody can answer a request for it, so none blocks a month.
 */
export async function loadMonth(db: Tx, companyId: string, employeeIds: string[], month: Date, clock: Clock, { hasPermission }: { hasPermission: boolean }): Promise<Map<string, MonthOfPerson>> {
  const [first, last] = monthOf(month);
  const period = { from: formatDay(first), to: formatDay(last) };
  // An older month that waits to be closed can still change.
  const open: Clock = { ...clock, firstDay: clock.firstDay < period.from ? clock.firstDay : period.from };
  const months = new Map<string, MonthOfPerson>();
  for (let start = 0; start < employeeIds.length; start += PEOPLE_AT_ONCE) {
    const ids = employeeIds.slice(start, start + PEOPLE_AT_ONCE);
    const theirs = { companyId, employeeId: { in: ids } };
    const [found, corrections, requests, phones, copies] = await Promise.all([
      loadExtra(db, { companyId, employeeIds: ids, from: first, to: last, clock: open }),
      db.hrCorrectionRequest.findMany({ where: { ...theirs, status: 'WAITING', date: { gte: first, lte: last } }, select: { id: true, employeeId: true, date: true, askedAt: true } }),
      db.hrRequest.findMany({
        where: { ...theirs, status: 'WAITING', OR: [{ leave: { firstDay: { lte: last }, lastDay: { gte: first } } }, ...(hasPermission ? [{ permission: { date: { gte: first, lte: last } } }] : [])] },
        select: { id: true, employeeId: true, leave: { select: { firstDay: true } }, permission: { select: { date: true } } },
      }),
      db.staffPhone.findMany({ where: { ...theirs, state: 'WAITING', forgottenAt: null }, select: { employeeId: true } }),
      db.hrLockedDay.findMany({ where: { ...theirs, standing: true, date: { gte: first, lte: last } }, select: { employeeId: true, date: true } }),
    ]);
    const [correctionsOf, requestsOf, closedOf] = [groupBy(corrections, (one) => one.employeeId), groupBy(requests, (one) => one.employeeId), groupBy(copies, (one) => one.employeeId)];
    const withPhone = new Set(phones.map(({ employeeId }) => employeeId));
    for (const [id, one] of found) {
      const closed = new Set((closedOf.get(id) ?? []).map(({ date }) => formatDay(date)));
      const ofMonth = (requestsOf.get(id) ?? []).map(({ id: requestId, leave, permission }) => {
        const day = leave?.firstDay ?? permission!.date;
        return { id: requestId, kind: leave ? ('LEAVE' as const) : ('PERMISSION' as const), date: formatDay(day < first ? first : day) };
      });
      months.set(id, { ...one, closed, blocking: whatBlocks({ view: one.view, corrections: correctionsOf.get(id) ?? [], requests: ofMonth, hasWaitingPhone: withPhone.has(id), closed }, period, open) });
    }
  }
  return months;
}

/** The days of a month before `firstDay` that nobody settled: at least one half says nothing. */
export function unsettledBefore({ view, closed }: MonthOfPerson, month: Date, firstDay: string): string[] {
  const [first, last] = monthOf(month).map(formatDay);
  return [...view.days.values()].flatMap(({ day }) =>
    (day.date >= first && day.date <= last && day.date < firstDay && !closed.has(day.date) && day.kind !== 'NOT_WORKING' && day.state !== 'NO_ATTENDANCE' && (day.first === null || day.second === null) ? [day.date] : [])).sort();
}

/** What HR says of days that can no longer be settled one by one. */
export type SaidOfDays = { dates: ReadonlySet<string>; result: HandResult; by: string | null; at: Date };
/** These days as if HR had set the result by hand. A half that is settled stays, and so does one on leave. */
export function settledAs(theirs: MonthOfPerson, { dates, result, by, at }: SaidOfDays): MonthOfPerson {
  const isWorked = result === 'PRESENT';
  const settled = (seen: SeenDay): SeenDay => {
    const { day } = seen;
    const known = (half: 'first' | 'second'): HalfResult | null => day[half] ?? (day.leave?.[half] ? (day.leave[half].paid ? 'LEAVE' : 'UNPAID_LEAVE') : null);
    const [first, second] = [known('first') ?? result, known('second') ?? result];
    const byHand = { id: '', reason: 'Said when the days of this person were closed', by, at: at.toISOString(), first: known('first') ? null : result, second: known('second') ? null : result };
    const corrected = { times: null, lookAgain: null, ...day.corrected, result: byHand } as Day['corrected'];
    return { ...seen, day: { ...day, first, second, state: 'DONE', waitingForHr: false, corrected }, ...(!isWorked && { worked: 0, timed: 0, extraMinutes: 0 }) };
  };
  const found = new Map([...dates].flatMap((date) => { const seen = theirs.view.days.get(date); return seen ? [[date, comparedOf(seen.day)] as const] : []; }));
  return { ...theirs, found, view: { ...theirs.view, days: new Map([...theirs.view.days].map(([date, seen]) => [date, dates.has(date) ? settled(seen) : seen])) } };
}

export type CopiedDay = { date: string; shopId: string | null; day: LockedDay; pay: PayDay };
type Kinds = { holidays: { date: Date; kind: HrHolidayKind; allShops: boolean; shops: { shopId: string }[] }[]; leaveKinds: ReadonlyMap<string, HrLeaveKind> };

export async function loadKinds(db: Pick<Tx, 'hrHoliday' | 'hrLeaveType'>, companyId: string, month: Date): Promise<Kinds> {
  const [first, last] = monthOf(month);
  // The holiday that a day is free for can lie in the month beside it.
  const beside = (day: Date, days: number) => new Date(day.getTime() + days * 24 * 3600_000);
  const [holidays, types] = await Promise.all([
    db.hrHoliday.findMany({ where: { companyId, date: { gte: beside(first, -7), lte: beside(last, 7) } }, select: { date: true, kind: true, allShops: true, shops: { select: { shopId: true } } } }),
    db.hrLeaveType.findMany({ where: { companyId }, select: { id: true, kind: true } }),
  ]);
  return { holidays, leaveKinds: new Map(types.map(({ id, kind }) => [id, kind])) };
}

/** The days of a month on which somebody works here, as they are kept, without those that are closed already. */
export function copyOf({ view, theirs: { person }, closed, found }: MonthOfPerson, month: Date, timeZone: string, { holidays, leaveKinds }: Kinds): CopiedDay[] {
  const [first, last] = monthOf(month).map(formatDay);
  const days = [...view.days.values()].map(({ day }) => day).filter(({ date }) => date >= first && date <= last);
  // Of the usual shift of that day, also on a weekly day off and on a holiday.
  const { person: roster } = person;
  const everyDay = workDays({ ...person, person: { ...roster, days: [], usual: roster.usual.map((line) => ({ ...line, weeklyOffs: [] })) }, holidays: [] }, ...monthOf(month));
  const usualOf = new Map(everyDay.map(({ date, shift }) => [date, shift && shiftMinutes(shift)]));
  return days.filter(({ date, kind }) => kind !== 'NOT_WORKING' && !closed.has(date)).map(({ date }) => {
    const shopId = shopOn(person.person, parseDay(date));
    const holidayKindOf = (day: string) => {
      const ofDay = holidays.filter((one) => formatDay(one.date) === day && (one.allShops || one.shops.some((shop) => shop.shopId === shopId)));
      return ofDay.find(({ kind }) => kind === 'NATIONAL')?.kind ?? ofDay[0]?.kind ?? null;
    };
    return { date, shopId, day: { ...lockedDayOf(view, date), ...(found?.has(date) && { found: found.get(date) }) }, pay: payDayOf(date, { view, timeZone, shopId, holidayKindOf, leaveKindOf: (id) => leaveKinds.get(id) ?? null, usualMinutes: usualOf.get(date) ?? null }) };
  });
}

/** What these people have of each type of leave on the last day of the month. Empty while leave has no first day. */
export async function loadLeaveLeft(tx: Tx, companyId: string, employeeIds: string[], month: Date, today: Date): Promise<Map<string, LeaveLeft[]>> {
  const start = await leaveStartOf(tx, companyId, today);
  if (!start) return new Map();
  const [first, last] = monthOf(month);
  const [types, people] = [await readTypes(tx, companyId), await loadLeavePeople(tx, companyId, employeeIds)];
  return new Map(people.map((person) => {
    const until = person.exitDate && person.exitDate < last ? person.exitDate : last;
    const left = types.filter(({ kind }) => hasBalance(kind)).flatMap((type): LeaveLeft[] => {
      const entries = entriesOf(person, type, start, until).filter(({ day }) => day <= until);
      return entries.length ? [{ typeId: type.id, name: type.name, shortName: type.shortName, kind: type.kind, ...leaveLeftOf(entries, first, balanceOn(entries, type, start, until)) }] : [];
    });
    return [person.id, left];
  }));
}
