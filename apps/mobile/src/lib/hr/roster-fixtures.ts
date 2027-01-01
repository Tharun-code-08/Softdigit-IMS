import { addDays } from '@/lib/hr/dates';
import type { RosterDay, RosterRow, Shift, ShiftVersion, UsualShift } from '@/lib/hr/roster-types';

/** A made-up roster for the tests. Today is Wednesday, 23 December 2026. */
export const TODAY = '2026-12-23';
export const MONDAY = '2026-12-21';
export const SUNDAY = '2026-12-27';

export const version = (patch: Partial<ShiftVersion> = {}): ShiftVersion => ({
  id: 'v1', starts: '09:00', ends: '18:00', restFrom: '13:00', restTo: '14:00', graceMinutes: 10, validFrom: null, state: 'CURRENT', overnight: false, workMinutes: 480, warnings: [], ...patch,
});
export const shift = (id: string, name: string, patch: Partial<ShiftVersion> = {}, more: Partial<Shift> = {}): Shift => ({ id, name, archived: false, versions: [version({ id: `${id}-1`, ...patch })], ...more });

export const general = { id: 'g', name: 'General', starts: '09:00', ends: '18:00' };
export const night = { id: 'n', name: 'Night', starts: '21:00', ends: '07:00' };

/** `index`: 0 is the Monday. */
export const rosterDay = (index: number, patch: Partial<RosterDay> = {}): RosterDay => ({ date: addDays(MONDAY, index), kind: 'SHIFT', shift: general, holiday: null, changed: false, ...patch });
export const dayOff = (index: number, patch: Partial<RosterDay> = {}): RosterDay => rosterDay(index, { kind: 'OFF', shift: null, ...patch });

export const usual: UsualShift = { id: 'u1', from: '2026-01-01', shift: general, weeklyOffs: [0] };
export const later: UsualShift = { id: 'u2', from: '2027-01-04', shift: night, weeklyOffs: [6, 0] };
export const ashaWeek: RosterRow = {
  employeeId: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', designation: 'Cashier', shop: { id: 's1', name: 'Main shop' }, usual, coming: [later],
  days: [rosterDay(0), rosterDay(1), rosterDay(2, { shift: night, changed: true }), dayOff(3, { changed: true }), rosterDay(4, { kind: 'HOLIDAY', shift: null, holiday: 'Christmas' }), rosterDay(5), dayOff(6)],
};
/** Nobody has given him a usual shift, and he works here only from Tuesday on. */
export const raviWeek: RosterRow = {
  employeeId: 'e2', name: 'Ravi', employeeCode: 'EMP-2', designation: null, shop: null, usual: null, coming: [],
  days: [rosterDay(0, { kind: 'NOT_WORKING', shift: null }), ...[1, 2, 3].map((index) => rosterDay(index, { kind: 'NO_SHIFT', shift: null })), rosterDay(4, { holiday: 'Christmas', changed: true }), ...[5, 6].map((index) => rosterDay(index, { kind: 'NO_SHIFT', shift: null }))],
};
