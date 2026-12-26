import { instantIn } from '../../common/utils/business-date';
import { basisOf, type Correction, type HandResult, type Kept, type ResultCorrection, type TimesCorrection } from './corrections';
import { attendanceDays, type Asked, type ConfirmedEnd, type Day } from './day-result';
import type { PunchFacts } from './punch';
import type { DayLeave, LeaveHalves, WorkDay, WorkShift } from './punch-days';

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
  shift: typeof what === 'string' ? null : what, shop: MAIN, attendance: true, way: 'PHONE', forgotten: 'CLOSE', leave: null, ...more,
});

const onLeave = (paid: boolean): DayLeave => ({ requestId: 'leave', type: { id: 'casual', name: 'Casual leave', shortName: 'Casual' }, paid });
/** Which halves are leave, and whether each is paid. */
export const leave = (first: 'PAID' | 'UNPAID' | null, second: 'PAID' | 'UNPAID' | null): LeaveHalves => ({ first: first && onLeave(first === 'PAID'), second: second && onLeave(second === 'PAID') });

/** By default sent five seconds after the tap, at the main shop, with its photo. */
const punch = (kind: 'IN' | 'OUT') => (time: string | Date, more: Partial<PunchFacts> = {}): PunchFacts => {
  const tap = typeof time === 'string' ? at(time) : time;
  return {
    id: `${kind} ${typeof time === 'string' ? time : time.toISOString()}`, kind, time: tap, receivedAt: new Date(tap.getTime() + 5000), refused: false, marks: [], phoneApproved: false,
    photo: 'HERE', place: 'AT_SHOP', shop: MAIN, distance: 12, decision: null, earlier: [], ...more,
  };
};
export const checkIn = punch('IN');
export const checkOut = punch('OUT');

export const accepted = (when: string): Partial<PunchFacts> => ({ decision: { state: 'ACCEPTED', at: at(when), reason: null, by: 'HR person' } });
export const rejected = (when: string, reason = 'Not you'): Partial<PunchFacts> => ({ decision: { state: 'REJECTED', at: at(when), reason, by: 'HR person' } });
export const confirmedAt = (time: string, when: string): ConfirmedEnd => ({ time: at(time), at: at(when) });

/** Without `basis`: made for the day as dayOf gets it. */
type Given = (Omit<TimesCorrection, 'basis'> | Omit<ResultCorrection, 'basis'>) & Partial<Pick<Correction, 'basis'>>;
type More = Partial<Pick<Correction, 'id' | 'reason' | 'by' | 'undoneAt' | 'basis'>>;
const line = (when: string, more: More) => ({ id: when, reason: 'Phone was empty', by: 'HR person', at: at(when), undoneAt: null, ...more });
/** Times HR typed, on 25 December at 10:00 when nothing else is said. */
export const typed = (from: string | Date | null, to: string | Date | null, when = '25 10:00', more: More = {}): Given => {
  const instant = (time: string | Date | null) => (typeof time === 'string' ? at(time) : time);
  return { ...line(when, more), kind: 'TIMES', checkIn: instant(from), checkOut: instant(to) };
};
export const byHand = (first: HandResult | null, second = first, when = '25 10:00', more: More = {}): Given => ({ ...line(when, more), kind: 'RESULT', first, second });

/** HR kept the day, on 25 December at 10:00 when nothing else is said. Without `basis`: as dayOf gets the day. */
type GivenKept = Omit<Kept, 'basis'> & Partial<Pick<Kept, 'basis'>>;
export const keptAt = (when = '25 10:00', more: Partial<Kept> = {}): GivenKept => ({ reason: 'Nobody worked', by: 'HR person', at: at(when), ...more });

/** One day of those given, as it is at `now`. */
export function dayOf(day: string, days: WorkDay[], punches: PunchFacts[], now: string | Date, { confirmed, corrections = [], kept = [], ...more }: Partial<Omit<Asked, 'now'>> & { confirmed?: ConfirmedEnd; corrections?: Given[]; kept?: GivenKept[] } = {}): Day {
  const date = fullDay(day);
  const basis = basisOf(days.find((one) => one.date === date)!);
  const facts = {
    days, punches, confirmed: new Map(confirmed ? [[date, confirmed]] : []),
    corrections: new Map([[date, corrections.map((one): Correction => ({ basis, ...one }))]]),
    kept: new Map([[date, kept.map((one): Kept => ({ basis, ...one }))]]),
  };
  return attendanceDays(facts, { from: date, to: date, now: typeof now === 'string' ? at(now) : now, timeZone: INDIA, forHr: false, ...more })[0];
}
