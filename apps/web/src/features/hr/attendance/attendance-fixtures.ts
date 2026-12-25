import type { Day, DayLeave, DayPlace, MonthDay, MonthRow, Person, PersonDay, PlacedRow, Punch, ResultLine, Results } from '@/hooks/use-attendance';

/** Made-up days for the tests. The company is in India: 09:00 there is 03:30 in UTC. */
export const at = (time: string, date = '2026-12-23') => new Date(`${date}T${time}:00+05:30`).toISOString();

const main = { id: 's1', name: 'Main shop' };
export const general = { id: 'g', name: 'General', starts: '09:00', ends: '18:00', restFrom: '13:00', restTo: '14:00' };
export const night = { id: 'n', name: 'Night', starts: '21:00', ends: '06:00', restFrom: null, restTo: null };

export const punch = (patch: Partial<Punch> = {}): Punch => ({
  id: 'p1', kind: 'IN', time: at('08:58'), receivedAt: at('08:58'), state: 'COUNTED', marks: [], shop: main, place: 'AT_SHOP', distance: 40, photo: 'HERE', reason: null, decision: null, ...patch,
});
export const day = (patch: Partial<Day> = {}): Day => ({
  date: '2026-12-23', state: 'DONE', first: 'PRESENT', second: 'PRESENT', kind: 'SHIFT', shift: general, holiday: null, leave: null, shop: main, way: 'PHONE',
  checkIn: at('08:58'), checkOut: at('18:04'), checkOutUntil: at('22:00'), closedAt: null, waitingForHr: false, workedMinutes: 486, lateMinutes: 0, earlyMinutes: 0, extraMinutes: 6, endOpen: false,
  punches: [punch(), punch({ id: 'p2', kind: 'OUT', time: at('18:04'), receivedAt: at('18:04') })], corrected: null, cameOnLeave: false, kept: null, ...patch,
});
export const onLeave = (patch: Partial<DayLeave> = {}): DayLeave => ({ requestId: 'l1', type: { id: 'casual', name: 'Casual leave', shortName: 'Casual' }, paid: true, ...patch });
/** Nobody has come, or there is nothing to come to. */
export const empty = { first: null, second: null, checkIn: null, checkOut: null, checkOutUntil: null, workedMinutes: 0, extraMinutes: 0, punches: [] } satisfies Partial<Day>;
export const closed = (patch: Partial<Day> = {}): Day => day({ checkOut: null, closedAt: at('18:00'), waitingForHr: true, endOpen: true, extraMinutes: 0, punches: [punch()], ...patch });

export const asha: Person = { employeeId: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', designation: 'Cashier', shop: main };
export const ravi: Person = { employeeId: 'e2', name: 'Ravi', employeeCode: 'EMP-2', designation: null, shop: null };
/** `place` comes from the server, which works it out from the day. */
export const row = (person: Person, one: Day, place: DayPlace | null = 'IN', waiting = one.waitingForHr): PlacedRow => ({ ...person, day: one, waiting, place });
export const personDay = (one: Day, patch: Partial<PersonDay> = {}): PersonDay => ({ ...asha, day: one, waiting: one.waitingForHr, request: null, forgottenThisMonth: 0, canChange: true, mayOpenPhotos: true, seen: 'as-seen', ...patch });

export const monthDay = (date: string, patch: Partial<MonthDay> = {}): MonthDay => ({
  date, state: 'DONE', first: 'PRESENT', second: 'PRESENT', kind: 'SHIFT', holiday: null, leave: null, checkIn: at('08:58', date), checkOut: at('18:04', date), closedAt: null, lateMinutes: 0, workedMinutes: 486, waiting: false, corrected: false, ...patch,
});
/** A whole month, with some of its days in another way. Days after today are still to come. */
export function monthRow(person: Person, month: string, days: Record<number, Partial<MonthDay>> = {}, today = '2026-12-23'): MonthRow {
  const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
  const all = Array.from({ length: last }, (_, index) => {
    const date = `${month}-${String(index + 1).padStart(2, '0')}`;
    const coming: Partial<MonthDay> = date > today ? { state: 'COMING', first: null, second: null, checkIn: null, checkOut: null, workedMinutes: 0 } : {};
    return monthDay(date, { ...coming, ...days[index + 1] });
  });
  return { ...person, waiting: all.filter((one) => one.waiting).length, late: 1, absent: 0.5, leave: 0, unpaidLeave: 0, days: all };
}

export const line = (patch: Partial<ResultLine> = {}): ResultLine => ({ employeeId: 'e1', name: 'Asha Rao', date: '2026-12-23', ok: true, problem: null, before: null, after: null, ...patch });
export const results = (...lines: ResultLine[]): Results => ({ done: lines.filter((one) => one.ok).length, results: lines });
