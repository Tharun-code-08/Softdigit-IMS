import type { Employee } from '@prisma/client';
import { hasLeft } from '../employees/leaving';
import { dayAfter, formatDay } from '../payroll/pay-lines';
import { toTime, versionOn, type FromDay } from './shift-times';

/**
 * What each day of a person is: a shift, a day off, a holiday, no shift, or no working day at all. No database here: the
 * roster, the check-in, the result of a day and the pay need the same answer. loadRoster fetches what goes in. Every
 * date is a calendar day at UTC midnight, as `@db.Date` columns hold it.
 */
export const ROSTER_DAY_KINDS = ['NOT_WORKING', 'SHIFT', 'OFF', 'HOLIDAY', 'NO_SHIFT'] as const;
export type RosterDayKind = (typeof ROSTER_DAY_KINDS)[number];

/** A shift with the times of the version that holds on the day. */
export type RosterShift = { id: string; name: string; starts: string; ends: string };
export type RosterDay = {
  date: string;
  kind: RosterDayKind;
  /** Only for SHIFT. */
  shift: RosterShift | null;
  /** The name, for HOLIDAY and for SHIFT on a holiday. */
  holiday: string | null;
  /** It comes from a roster day. */
  changed: boolean;
};

export type Employment = Pick<Employee, 'joiningDate' | 'exitDate' | 'status' | 'isActive'>;
export type RosterShiftFacts = { id: string; name: string; versions: (FromDay & { starts: number; ends: number })[] };
export type UsualLine = { id: string; validFrom: Date; shift: RosterShiftFacts; weeklyOffs: number[] };
export type RosterPerson = Employment & {
  /** Never empty for somebody the loader answers. */
  homeShops: (FromDay & { shopId: string | null })[];
  usual: UsualLine[];
  /** The roster days; no shift means a day off. */
  days: { date: Date; shift: RosterShiftFacts | null }[];
};
/** The holidays of the company. `shopIds` counts only when the holiday is not for all shops. */
export type RosterHoliday = { date: Date; name: string; allShops: boolean; shopIds: string[] };

/**
 * The first and the last day of a period on which the person works here, null when there is none. Without `to`, or
 * `last` in the answer, there is no end. workingDays in roster.loader.ts says the same in SQL.
 */
export function workingPeriod(person: Employment, from: Date, to: Date | null): { first: Date; last: Date | null } | null {
  // A record from before the server wrote the last day itself: nobody knows until when they worked.
  if (!person.exitDate && hasLeft(person)) return null;
  const first = person.joiningDate && person.joiningDate > from ? person.joiningDate : from;
  const last = person.exitDate && (!to || person.exitDate < to) ? person.exitDate : to;
  return last && last < first ? null : { first, last };
}

/** The home shop that holds on a day. */
export const shopOn = ({ homeShops }: Pick<RosterPerson, 'homeShops'>, day: Date): string | null => versionOn(homeShops, day)?.shopId ?? null;

/** The shift with its times of a day. A shift always has a version that holds from any day. */
export function shiftOn({ id, name, versions }: RosterShiftFacts, day: Date): RosterShift {
  const { starts, ends } = versionOn(versions, day)!;
  return { id, name, starts: toTime(starts), ends: toTime(ends) };
}

/** What each day from `from` to `to` is for one person. */
export function rosterDays(person: RosterPerson, holidays: RosterHoliday[], from: Date, to: Date): RosterDay[] {
  const days: RosterDay[] = [];
  for (let day = from; day <= to; day = dayAfter(day)) days.push({ date: formatDay(day), ...rosterDay(person, holidays, day) });
  return days;
}

/** The holiday of a shop on a day. One for all shops counts without a shop too. */
export const holidayOn = (holidays: readonly RosterHoliday[], shop: string | null, day: Date): RosterHoliday | undefined =>
  holidays.find(({ date, allShops, shopIds }) => date.getTime() === day.getTime() && (allShops || (shop !== null && shopIds.includes(shop))));

/** The first line that fits counts. */
function rosterDay(person: RosterPerson, holidays: RosterHoliday[], day: Date): Omit<RosterDay, 'date'> {
  const nothing = { shift: null, holiday: null, changed: false };
  if (!workingPeriod(person, day, day)) return { ...nothing, kind: 'NOT_WORKING' };

  const holiday = holidayOn(holidays, shopOn(person, day), day)?.name ?? null;
  const own = person.days.find(({ date }) => date.getTime() === day.getTime());
  if (own?.shift) return { kind: 'SHIFT', shift: shiftOn(own.shift, day), holiday, changed: true };
  if (own) return { ...nothing, kind: 'OFF', changed: true };
  if (holiday !== null) return { ...nothing, kind: 'HOLIDAY', holiday };

  const usual = versionOn(person.usual, day);
  if (!usual) return { ...nothing, kind: 'NO_SHIFT' };
  if (usual.weeklyOffs.includes(day.getUTCDay())) return { ...nothing, kind: 'OFF' };
  return { ...nothing, kind: 'SHIFT', shift: shiftOn(usual.shift, day) };
}
