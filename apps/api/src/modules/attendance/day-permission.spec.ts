import { at, byHand, checkIn, checkOut, INDIA, leave, shift, workDay } from './attendance.testing';
import { basisOf, type Correction } from './corrections';
import { attendanceDays, type Day } from './day-result';
import type { PunchFacts } from './punch';
import type { DayPermission, WorkDay } from './punch-days';

const TEN = shift('10:00', '19:00', '14:00', '15:00', 10);
const allowed = (from: string, to: string, paidMinutes: number): DayPermission => ({ requestId: `${from}-${to}`, from, to, paidMinutes });

function dayOf(permissions: DayPermission[], punches: PunchFacts[], { now = '27 12:00', corrections = [], ...more }: Partial<WorkDay> & { now?: string; corrections?: Correction[] } = {}): Day {
  const days = ['22', '23', '24', '25', '26'].map((day) => workDay(day, day === '24' ? TEN : 'OFF', day === '24' ? { permissions, ...more } : {}));
  return attendanceDays({ days, punches, confirmed: new Map(), corrections: new Map([['2026-12-24', corrections]]), kept: new Map() }, { from: '2026-12-24', to: '2026-12-24', now: at(now), timeZone: INDIA, forHr: true })[0];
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

  it('a half without work is present only when permission covers all of it, and nobody who did not come has used any', () => {
    expect(dayOf([allowed('10:00', '15:00', 120)], worked(['15:00', '19:00']))).toMatchObject({ first: 'PRESENT', second: 'PRESENT', permissionMinutes: 120, unpaidMinutes: 120 });
    expect(dayOf([allowed('10:00', '11:30', 90)], [])).toMatchObject({ first: 'ABSENT', second: 'ABSENT', permissionMinutes: 0, unpaidMinutes: 0 });
    // Half an hour was agreed, and the other three and a half were missed: HR hears of it, as without permission.
    expect(dayOf([allowed('10:00', '10:30', 30)], worked(['15:30', '19:00']))).toMatchObject({ first: 'ABSENT', second: 'PRESENT', waitingForHr: true, permissionMinutes: 0 });
    expect(dayOf([allowed('16:00', '16:30', 30)], worked(['10:00', '14:00']))).toMatchObject({ first: 'PRESENT', second: 'ABSENT', waitingForHr: true });
  });

  it('whoever has nothing left to work is not absent', () => {
    const both = { leave: leave(null, 'PAID') };
    expect(dayOf([allowed('10:00', '15:00', 120)], [], both)).toMatchObject({ state: 'DONE', first: 'PRESENT', second: 'LEAVE', waitingForHr: false, permissionMinutes: 120, unpaidMinutes: 120 });
    expect(dayOf([allowed('10:00', '19:00', 120)], [])).toMatchObject({ state: 'DONE', first: 'PRESENT', second: 'PRESENT', waitingForHr: false, permissionMinutes: 120, unpaidMinutes: 360 });
    // Half of the day was agreed, and they did not come for the other one.
    expect(dayOf([allowed('10:00', '15:00', 120)], [])).toMatchObject({ first: 'PRESENT', second: 'ABSENT', waitingForHr: true, permissionMinutes: 120 });
    expect(dayOf([allowed('10:00', '15:00', 120)], [], { now: '24 16:00' })).toMatchObject({ state: 'NOT_IN' });
  });

  it('keeps what lies inside another shift that starts later', () => {
    const later = shift('11:00', '20:00', '14:00', '15:00', 10);
    expect(dayOf([allowed('10:00', '12:00', 120)], worked(['12:00', '20:00']), { shift: later })).toMatchObject({ permissionMinutes: 60, unpaidMinutes: 0, lateMinutes: 0 });
    expect(dayOf([allowed('10:00', '10:45', 45)], worked(['11:00', '20:00']), { shift: later })).toMatchObject({ permissionMinutes: 0, lateMinutes: 0 });
  });

  it('a result by hand: nobody has used permission in an absent half, and permission after it lets HR look again', () => {
    const given = (basis: Partial<WorkDay>) => [{ ...byHand('ABSENT', 'PRESENT', '26 10:00'), basis: basisOf(workDay('24', TEN, basis)) }] as Correction[];
    const permissions = [allowed('10:00', '11:30', 0)];
    const came = worked(['15:00', '19:00']);
    expect(dayOf(permissions, came, { corrections: given({ permissions }) })).toMatchObject({ first: 'ABSENT', second: 'PRESENT', unpaidMinutes: 0, waitingForHr: false });
    expect(dayOf(permissions, came, { corrections: given({}) })).toMatchObject({ waitingForHr: true, corrected: { lookAgain: 'DAY_CHANGED' } });
  });

  it('what an older server kept without the permission is no change when the permission was there before it', () => {
    const permissions = [allowed('10:00', '11:30', 0)];
    const corrections = [{ ...byHand('ABSENT', 'PRESENT', '26 10:00'), basis: basisOf(workDay('24', TEN)) }] as Correction[];
    const again = (since: string) => dayOf(permissions, worked(['15:00', '19:00']), { corrections, permissionSince: at(since) });
    expect(again('26 09:00')).toMatchObject({ waitingForHr: false, corrected: { lookAgain: null } });
    expect(again('26 11:00')).toMatchObject({ waitingForHr: true, corrected: { lookAgain: 'DAY_CHANGED' } });
  });

  it('can cover exactly one half also where the shift has an odd number of minutes', () => {
    const odd = shift('09:30', '18:15');
    expect(dayOf([allowed('09:30', '13:52', 120)], [], { shift: odd, leave: leave(null, 'PAID') })).toMatchObject({ first: 'PRESENT', second: 'LEAVE', waitingForHr: false, permissionMinutes: 120, unpaidMinutes: 142 });
    expect(dayOf([allowed('13:00', '14:30', 120)], worked(['14:30', '18:15']), { shift: odd })).toMatchObject({ first: 'ABSENT', second: 'PRESENT', permissionMinutes: 38, unpaidMinutes: 0 });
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
