import { checkIn, checkOut, INDIA, leave, MAIN, shift } from './attendance.testing';
import { choice, confirmation, full, holiday, on, usual, view, worked, type Given } from './extra.testing';
import { changedPayDay, payDayOf, shiftMinutes, type PayDay } from './pay-day';

const TEN = shift('10:00', '19:00', '14:00', '15:00');
const LATE_REST = shift('10:00', '19:00', '16:00', '17:00');
const payOf = (day: string, given: Given, usualMinutes: number | null = 480): PayDay =>
  payDayOf(full(day), { view: view(given), timeZone: INDIA, shopId: MAIN.id, holidayKindOf: () => 'FESTIVAL', leaveKindOf: () => 'CASUAL', usualMinutes });
const between = (day: string, from: string, to: string) => [checkIn(on(`${day} ${from}`)), checkOut(on(`${day} ${to}`))];
/** So much of the day is not paid, in minutes. */
const cut = ({ unpaidHalfMinutes, overLimitMinutes, missedMinutes }: PayDay) => unpaidHalfMinutes + overLimitMinutes + missedMinutes;

describe('a day for the pay', () => {
  it('worked as planned', () => {
    expect(payOf('12', { punches: worked('12', 8) })).toEqual({
      date: '2027-01-12', employed: true, kind: 'SHIFT', holidayKind: null, unpaidHalves: 0, absentHalves: 0, unpaidHalfMinutes: 0, overLimitMinutes: 0, missedMinutes: 0, dueMinutes: 480,
      leave: false, paidLeaveHalves: 0, leaveKind: null, permissionMinutes: 0, normalMinutes: 480, extraMinutes: 0, holidayHalves: 0, shopId: MAIN.id,
    });
  });

  it('never cuts more than was missed: what lies in an absent half is not counted as late once more', () => {
    const pay = payOf('12', { days: { 12: usual('12', { shift: TEN }) }, punches: between('12', '15:20', '19:00') });
    expect(pay).toMatchObject({ unpaidHalves: 1, absentHalves: 1, unpaidHalfMinutes: 240, missedMinutes: 20, normalMinutes: 220 });
    expect(cut(pay)).toBe(260);
  });

  it('halves can differ: with a late rest the second one has two hours', () => {
    const pay = payOf('12', { days: { 12: usual('12', { shift: LATE_REST }) }, punches: between('12', '10:00', '16:00') });
    expect(pay).toMatchObject({ unpaidHalves: 1, unpaidHalfMinutes: 120, missedMinutes: 0, normalMinutes: 360, dueMinutes: 480 });
  });

  it('late and early in halves that are present', () => {
    expect(payOf('12', { punches: between('12', '09:30', '17:40') })).toMatchObject({ unpaidHalves: 0, missedMinutes: 50, normalMinutes: 430 });
  });

  it('nobody came: no late minutes beside the two halves', () => {
    expect(payOf('12', {})).toMatchObject({ unpaidHalves: 2, absentHalves: 2, unpaidHalfMinutes: 480, missedMinutes: 0, normalMinutes: 0 });
  });

  it('leave: a paid half has its kind, an unpaid one is no absence', () => {
    const day = usual('12', { leave: leave('UNPAID', 'PAID') });
    expect(payOf('12', { days: { 12: day } })).toMatchObject({ unpaidHalves: 1, absentHalves: 0, unpaidHalfMinutes: 240, leave: true, paidLeaveHalves: 1, leaveKind: 'CASUAL' });
  });

  it('extra time only as far as HR confirmed it: the rest is normal work, and no minute is lost', () => {
    const pay = payOf('12', { punches: worked('12', 10), facts: { confirmations: [confirmation('12', 'DAY', 120, 100)] } });
    expect(pay).toMatchObject({ extraMinutes: 100, normalMinutes: 500 });
  });

  it('where no check-in is needed a present half counts with its working minutes', () => {
    expect(payOf('12', { days: { 12: usual('12', { way: 'NOT_NEEDED' }) } })).toMatchObject({ unpaidHalves: 0, normalMinutes: 480 });
  });

  it('a day off, and a paid holiday', () => {
    expect(payOf('10', {})).toMatchObject({ kind: 'OFF', unpaidHalves: 0, normalMinutes: 0, dueMinutes: 480 });
    expect(payOf('14', { days: { 14: holiday('14') } })).toMatchObject({ kind: 'HOLIDAY', holidayKind: 'FESTIVAL', unpaidHalves: 0, normalMinutes: 0 });
    expect(payOf('10', {}, null).dueMinutes).toBe(480);
  });

  it('work on a holiday for double pay is not paid once more as normal work', () => {
    const pay = payOf('14', { days: { 14: holiday('14') }, punches: worked('14', 4), facts: { choices: [choice('14')] } });
    expect(pay).toMatchObject({ kind: 'HOLIDAY', holidayHalves: 2, normalMinutes: 0 });
  });

  it('with another day off the two days change places', () => {
    const given: Given = { days: { 14: holiday('14'), 15: usual('15', { kind: 'OFF', shift: null }) }, punches: worked('14', 4), facts: { choices: [choice('14', '15')] } };
    expect(payOf('14', given)).toMatchObject({ kind: 'SHIFT', holidayKind: null, holidayHalves: 0, normalMinutes: 240 });
    expect(payOf('15', given)).toMatchObject({ kind: 'HOLIDAY', holidayKind: 'FESTIVAL', unpaidHalves: 0, normalMinutes: 0 });
  });

  it('for every kind of day the minutes worked are normal, extra or paid double', () => {
    const cases: [string, Given][] = [['12', { punches: worked('12', 10) }], ['12', { punches: worked('12', 10), facts: { confirmations: [confirmation('12', 'DAY', 120, 120)] } }], ['10', { punches: worked('10', 6) }]];
    for (const [day, given] of cases) {
      const { normalMinutes, extraMinutes } = payOf(day, given);
      expect(normalMinutes + extraMinutes).toBe(view(given).days.get(full(day))!.worked);
    }
  });
});

describe('a change after the month was paid', () => {
  const absent = payOf('12', {});
  it('gives the halves, and what hangs on them', () => {
    expect(changedPayDay(absent, ['PRESENT', 'PRESENT'], null)).toMatchObject({ unpaidHalves: 0, absentHalves: 0, unpaidHalfMinutes: 0, normalMinutes: 480 });
    expect(changedPayDay(absent, ['PRESENT', 'UNPAID_LEAVE'], null)).toMatchObject({ unpaidHalves: 1, absentHalves: 0, unpaidHalfMinutes: 240, normalMinutes: 240 });
    expect(changedPayDay(absent, ['LEAVE', 'LEAVE'], 'SICK')).toMatchObject({ unpaidHalves: 0, leave: true, paidLeaveHalves: 2, leaveKind: 'SICK', normalMinutes: 0 });
  });
});

it('the minutes of a shift, also through the night', () => {
  expect(shiftMinutes({ starts: '10:00', ends: '19:00', restFrom: '14:00', restTo: '15:00' })).toBe(480);
  expect(shiftMinutes({ starts: '22:00', ends: '06:00', restFrom: '01:30', restTo: '02:00' })).toBe(450);
});
