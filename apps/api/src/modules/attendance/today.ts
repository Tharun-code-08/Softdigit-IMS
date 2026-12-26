import type { DayRow } from './attendance.service';
import type { Day } from './day-result';
import { isLeaveAllDay } from './punch-days';

/** Where each person stands on a day, and how many stand where. No database here: the attendance page and Home count with it. */

export const DAY_PLACES = ['IN', 'ON_LEAVE', 'OFF', 'NOT_IN', 'STARTS_LATER', 'NO_SHIFT', 'HR_MARKS'] as const;
export type DayPlace = (typeof DAY_PLACES)[number];
export type PlacedRow = DayRow & { place: DayPlace | null };

/** Every day stands in one place. Null while there is no attendance yet: those people are counted on their own. */
export function placeOf({ state, first, second, leave, checkIn, checkOut, corrected }: Pick<Day, 'state' | 'first' | 'second' | 'leave' | 'checkIn' | 'checkOut' | 'corrected'>): DayPlace | null {
  const halves = [first, second];
  const both = (...wanted: typeof halves) => halves.every((half) => wanted.includes(half));
  const came = checkIn !== null || checkOut !== null;
  // Paid or not, today and on a day still to come. A result by hand stands above leave that came later.
  if (isLeaveAllDay(leave) && !came && state !== 'NO_ATTENDANCE' && !corrected?.result) return 'ON_LEAVE';
  switch (state) {
    case 'NO_ATTENDANCE':
      return null;
    case 'TO_BE_MARKED':
      return 'HR_MARKS';
    case 'NO_SHIFT':
      return 'NO_SHIFT';
    case 'WORKING':
    case 'NOT_CHECKED_OUT':
    case 'NOT_COMPLETE':
      return 'IN';
    case 'FREE':
      return 'OFF';
    case 'NOT_IN':
      return 'NOT_IN';
    case 'COMING':
    case 'STARTS_LATER':
      // Somebody who need not check in did, before the shift.
      return came ? 'IN' : 'STARTS_LATER';
    case 'DONE': {
      if (halves.includes('PRESENT')) return 'IN';
      // Work on a day off or outside the shift, unless HR has said that the day is absent.
      const isCutByHand = corrected?.result && halves.some((half) => half === 'ABSENT' || half === 'UNPAID_LEAVE');
      if (came && !isCutByHand) return 'IN';
      return both('OFF', 'HOLIDAY') ? 'OFF' : 'NOT_IN';
    }
  }
}

type Row = Pick<PlacedRow, 'shop' | 'place'> & { day: Pick<Day, 'lateMinutes'> };
/** `late` is part of `in`. `onLeave` is null while nobody has leave: the company may not have it yet. */
export type Counts = { in: number; late: number; notIn: number; onLeave: number | null; startsLater: number; off: number; noShift: number; hrMarks: number };
export type TodayCounts = { counts: Counts; /** They work where attendance has not started. */ notStarted: number; shops: ({ shop: Row['shop'] } & Counts)[] };

function countPlaces(rows: readonly Row[]): Counts {
  const at = (place: DayPlace) => rows.filter((row) => row.place === place).length;
  return {
    in: at('IN'), late: rows.filter((row) => row.place === 'IN' && row.day.lateMinutes > 0).length, notIn: at('NOT_IN'), onLeave: at('ON_LEAVE') || null,
    startsLater: at('STARTS_LATER'), off: at('OFF'), noShift: at('NO_SHIFT'), hrMarks: at('HR_MARKS'),
  };
}

/** For everybody, and for each home shop by its name, with the people without a shop at the end. */
export function countToday(rows: readonly Row[]): TodayCounts {
  const started = rows.filter(({ place }) => place !== null);
  const byShop = new Map<string | null, Row[]>();
  for (const row of started) byShop.set(row.shop?.id ?? null, [...(byShop.get(row.shop?.id ?? null) ?? []), row]);
  const shops = [...byShop.values()].map((ofShop) => ({ shop: ofShop[0].shop, ...countPlaces(ofShop) }));
  shops.sort((a, b) => (a.shop && b.shop ? a.shop.name.localeCompare(b.shop.name) || a.shop.id.localeCompare(b.shop.id) : Number(!a.shop) - Number(!b.shop)));
  return { counts: countPlaces(started), notStarted: rows.length - started.length, shops };
}
