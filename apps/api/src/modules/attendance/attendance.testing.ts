import { instantIn } from '../../common/utils/business-date';
import { attendanceDays, type Asked, type ConfirmedEnd, type Day } from './day-result';
import type { PunchFacts } from './punch';
import type { WorkDay, WorkShift } from './punch-days';

/** Short ways to write days and check-ins for the tests of attendance. 24 December 2026 is a Thursday. */
export const MAIN = { id: 'main', name: 'Main shop' };
export const SECOND = { id: 'second', name: 'Second shop' };
export const INDIA = 'Asia/Kolkata';

const fullDay = (day: string) => (day.length === 2 ? `2026-12-${day}` : day);

/** "24 08:58", "24 08:58:30.500" or "2027-01-01 08:58" as an instant. */
export function at(text: string, timeZone = INDIA): Date {
  const [day, clock] = text.split(' ');
  const [hours, minutes, seconds = '0'] = clock.split(':');
  return new Date(instantIn(fullDay(day), Number(hours) * 60 + Number(minutes), timeZone).getTime() + Math.round(Number(seconds) * 1000));
}

export const shift = (starts: string, ends: string, restFrom: string | null = null, restTo: string | null = null, graceMinutes = 0): WorkShift =>
  ({ id: `${starts}-${ends}`, name: `${starts}-${ends}`, starts, ends, restFrom, restTo, graceMinutes });
/** 8 hours of work, with a rest. */
export const GENERAL = shift('09:00', '18:00', '13:00', '14:00');
export const NIGHT = shift('22:00', '06:00');

/** A day with a shift, or of a kind without one. */
export const workDay = (day: string, what: WorkShift | 'OFF' | 'HOLIDAY' | 'NO_SHIFT' | 'NOT_WORKING', more: Partial<WorkDay> = {}): WorkDay => ({
  date: fullDay(day), kind: typeof what === 'string' ? what : 'SHIFT', holiday: what === 'HOLIDAY' ? 'Pongal' : null,
  shift: typeof what === 'string' ? null : what, shop: MAIN, attendance: true, way: 'PHONE', ...more,
});

/** By default sent five seconds after the tap, at the main shop, with its photo. */
const punch = (kind: 'IN' | 'OUT') => (time: string | Date, more: Partial<PunchFacts> = {}): PunchFacts => {
  const tap = typeof time === 'string' ? at(time) : time;
  return {
    id: `${kind} ${typeof time === 'string' ? time : time.toISOString()}`, kind, time: tap, receivedAt: new Date(tap.getTime() + 5000), refused: false, marks: [], phoneApproved: false,
    photo: 'HERE', place: 'AT_SHOP', shop: MAIN, distance: 12, decision: null, ...more,
  };
};
export const checkIn = punch('IN');
export const checkOut = punch('OUT');

export const accepted = (when: string): Partial<PunchFacts> => ({ decision: { state: 'ACCEPTED', at: at(when), reason: null } });
export const rejected = (when: string, reason = 'Not you'): Partial<PunchFacts> => ({ decision: { state: 'REJECTED', at: at(when), reason } });
export const confirmedAt = (time: string, when: string): ConfirmedEnd => ({ time: at(time), at: at(when) });

/** One day of those given, as it is at `now`. */
export function dayOf(day: string, days: WorkDay[], punches: PunchFacts[], now: string | Date, { confirmed, ...more }: Partial<Omit<Asked, 'now'>> & { confirmed?: ConfirmedEnd } = {}): Day {
  const date = fullDay(day);
  const facts = { days, punches, confirmed: new Map(confirmed ? [[date, confirmed]] : []) };
  return attendanceDays(facts, { from: date, to: date, now: typeof now === 'string' ? at(now) : now, timeZone: INDIA, forHr: false, ...more })[0];
}
