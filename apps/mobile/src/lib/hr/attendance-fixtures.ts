import type { Day, DayLeave, MonthDay, Person, PersonDay, Punch, ResultLine } from '@/lib/hr/attendance-types';

/** Made-up days for the tests. The company is in India: 09:00 there is 03:30 in UTC. */
export const at = (time: string, date = '2026-12-23') => new Date(`${date}T${time}:00+05:30`).toISOString();

const main = { id: 's1', name: 'Main shop' };
const general = { id: 'g', name: 'General', starts: '09:00', ends: '18:00', restFrom: '13:00', restTo: '14:00' };
export const night = { id: 'n', name: 'Night', starts: '21:00', ends: '06:00', restFrom: null, restTo: null };

export const punch = (patch: Partial<Punch> = {}): Punch => ({
  id: 'p1', kind: 'IN', time: at('08:58'), receivedAt: at('08:58'), state: 'COUNTED', marks: [], shop: main, place: 'AT_SHOP', distance: 40, photo: 'HERE', reason: null, decision: null, ...patch,
});
export const day = (patch: Partial<Day> = {}): Day => ({
  date: '2026-12-23', state: 'DONE', first: 'PRESENT', second: 'PRESENT', kind: 'SHIFT', shift: general, holiday: null, shop: main, way: 'PHONE',
  checkIn: at('08:58'), checkOut: at('18:04'), checkOutUntil: at('22:00'), closedAt: null, waitingForHr: false, workedMinutes: 486, lateMinutes: 0, earlyMinutes: 0, extraMinutes: 6, endOpen: false,
  punches: [punch(), punch({ id: 'p2', kind: 'OUT', time: at('18:04'), receivedAt: at('18:04') })], corrected: null, ...patch,
});
/** Nobody has come, or there is nothing to come to. */
export const empty = { first: null, second: null, checkIn: null, checkOut: null, checkOutUntil: null, workedMinutes: 0, extraMinutes: 0, punches: [] } satisfies Partial<Day>;
export const closed = (patch: Partial<Day> = {}): Day => day({ checkOut: null, closedAt: at('18:00'), waitingForHr: true, endOpen: true, extraMinutes: 0, punches: [punch()], ...patch });

/** One half of a day on leave. */
export const onLeave = (patch: Partial<DayLeave> = {}): DayLeave => ({ requestId: 'r1', type: { id: 'casual', name: 'Casual leave', shortName: 'Casual' }, paid: true, ...patch });

export const asha: Person = { employeeId: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', designation: 'Cashier', shop: main };
export const ravi: Person = { employeeId: 'e2', name: 'Ravi', employeeCode: 'EMP-2', designation: null, shop: null };

export const personDay = (one: Day, patch: Partial<PersonDay> = {}): PersonDay => ({ ...asha, day: one, waiting: one.waitingForHr, request: null, forgottenThisMonth: 0, canChange: true, isOwn: false, mayOpenPhotos: true, seen: 'as-seen', extra: null, ...patch });

export const monthDay = (patch: Partial<MonthDay> = {}): MonthDay => ({
  date: '2026-12-23', state: 'DONE', first: 'PRESENT', second: 'PRESENT', kind: 'SHIFT', holiday: null, checkIn: at('08:58'), checkOut: at('18:04'), closedAt: null, lateMinutes: 0, workedMinutes: 486, waiting: false, corrected: false, ...patch,
});
export const resultLine = (patch: Partial<ResultLine> = {}): ResultLine => ({ employeeId: 'e1', name: 'Asha Rao', date: '2026-12-23', ok: true, problem: null, before: null, after: null, ...patch });
