import { at, checkIn, checkOut, INDIA, leave, shift, workDay } from './attendance.testing';
import { attendanceDays, type Day } from './day-result';
import type { PunchFacts } from './punch';
import type { DayPermission, WorkDay } from './punch-days';

const TEN = shift('10:00', '19:00', '14:00', '15:00', 10);
const allowed = (from: string, to: string, paidMinutes: number): DayPermission => ({ requestId: `${from}-${to}`, from, to, paidMinutes });

function dayOf(permissions: DayPermission[], punches: PunchFacts[], { now = '27 12:00', ...more }: Partial<WorkDay> & { now?: string } = {}): Day {
  const days = ['22', '23', '24', '25', '26'].map((day) => workDay(day, day === '24' ? TEN : 'OFF', day === '24' ? { permissions, ...more } : {}));
  return attendanceDays({ days, punches, confirmed: new Map(), corrections: new Map(), kept: new Map() }, { from: '2026-12-24', to: '2026-12-24', now: at(now), timeZone: INDIA, forHr: true })[0];
}
const worked = (...times: [string, string][]) => times.flatMap(([from, to]) => [checkIn(`24 ${from}`), checkOut(`24 ${to}`)]);
const minutes = ({ workedMinutes, permissionMinutes, unpaidMinutes, lateMinutes, earlyMinutes, extraMinutes }: Day) => ({ workedMinutes, permissionMinutes, unpaidMinutes, lateMinutes, earlyMinutes, extraMinutes });
const NOTHING = { lateMinutes: 0, earlyMinutes: 0, extraMinutes: 0 };

describe('permission in the result of a day', () => {
  it('fills the time the person was away, and the rest is neither', () => {
    expect(minutes(dayOf([allowed('14:00', '16:00', 60)], worked(['10:00', '14:00'], ['16:00', '19:00'])))).toEqual({ workedMinutes: 420, permissionMinutes: 60, unpaidMinutes: 0, ...NOTHING });
  });

  it('the paid minutes come first, and who is back earlier uses fewer', () => {
    const long = [allowed('16:00', '18:30', 120)];
    expect(minutes(dayOf(long, worked(['10:00', '16:00'], ['18:30', '19:00'])))).toEqual({ workedMinutes: 330, permissionMinutes: 120, unpaidMinutes: 30, ...NOTHING });
    expect(minutes(dayOf(long, worked(['10:00', '16:00'], ['18:00', '19:00'])))).toMatchObject({ permissionMinutes: 120, unpaidMinutes: 0 });
  });

  it('time that is covered is not late, also when it is unpaid; the work starts after it', () => {
    const day = dayOf([allowed('10:00', '11:30', 0)], worked(['11:30', '19:00']));
    expect(minutes(day)).toEqual({ workedMinutes: 390, permissionMinutes: 0, unpaidMinutes: 90, ...NOTHING });
    expect(day).toMatchObject({ workFrom: at('24 11:30').toISOString(), first: 'PRESENT', second: 'PRESENT', waitingForHr: false });
    expect(dayOf([allowed('10:00', '11:30', 0)], worked(['11:50', '19:00'])).lateMinutes).toBe(20);
    // Not at the start, so what is not covered is late.
    expect(dayOf([allowed('10:30', '11:30', 60)], worked(['11:30', '19:00'])).lateMinutes).toBe(30);
  });

  it('without a check-out the day ends where the permission to the end of the shift starts', () => {
    const day = dayOf([allowed('16:00', '19:00', 120)], [checkIn('24 10:00')]);
    expect(day).toMatchObject({ workTo: at('24 16:00').toISOString(), closedAt: at('24 16:00').toISOString(), checkOutUntil: at('24 23:00').toISOString(), permissionMinutes: 120, unpaidMinutes: 60, earlyMinutes: 0 });
  });

  it('a half without work is present when permission fills some of it, and nobody who did not come has used any', () => {
    expect(dayOf([allowed('10:00', '15:00', 120)], worked(['15:00', '19:00']))).toMatchObject({ first: 'PRESENT', second: 'PRESENT', permissionMinutes: 120, unpaidMinutes: 120 });
    expect(dayOf([allowed('10:00', '11:30', 90)], [])).toMatchObject({ first: 'ABSENT', second: 'ABSENT', permissionMinutes: 0, unpaidMinutes: 0 });
  });

  it('where nobody checks in all of it counts as away', () => {
    expect(dayOf([allowed('16:00', '18:30', 120)], [], { way: 'NOT_NEEDED' })).toMatchObject({ first: 'PRESENT', permissionMinutes: 120, unpaidMinutes: 30 });
    expect(dayOf([allowed('16:00', '18:30', 120)], [], { way: 'HR_MARKS' })).toMatchObject({ state: 'TO_BE_MARKED', permissionMinutes: 0, unpaidMinutes: 0 });
  });

  it('extra time comes only from work', () => {
    expect(minutes(dayOf([allowed('10:00', '11:00', 60)], worked(['11:00', '19:00'])))).toMatchObject({ workedMinutes: 420, permissionMinutes: 60, extraMinutes: 0 });
  });

  it('half a day of leave that was asked for as permission: work beside those times is what was agreed', () => {
    const half = leave(null, 'PAID');
    const asked = { first: null, second: { ...half.second!, asked: { from: '15:30', to: '18:00' } } };
    const punches = worked(['10:00', '15:30'], ['18:00', '19:00']);
    expect(dayOf([], punches, { permissions: undefined, leave: half })).toMatchObject({ cameOnLeave: true, waitingForHr: true });
    expect(dayOf([], punches, { permissions: undefined, leave: asked })).toMatchObject({ cameOnLeave: false, waitingForHr: false, second: 'LEAVE', workedMinutes: 330, workTo: at('24 15:00').toISOString() });
  });

  it('a day without permission says nothing about it', () => {
    const day = dayOf([], worked(['10:00', '19:00']), { permissions: undefined });
    expect('permissionMinutes' in day || 'permissions' in day).toBe(false);
  });
});
