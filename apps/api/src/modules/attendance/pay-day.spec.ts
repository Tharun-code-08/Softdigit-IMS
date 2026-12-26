import { byHand, checkIn, checkOut, INDIA, leave, MAIN, shift, workDay } from './attendance.testing';
import { choice, confirmation, full, holiday, on, usual, view, worked, type Given } from './extra.testing';
import { changedPayDay, payDayOf, shiftMinutes, type PayDay } from './pay-day';

const TEN = shift('10:00', '19:00', '14:00', '15:00');
const LATE_REST = shift('10:00', '19:00', '16:00', '17:00');
const payOf = (day: string, given: Given, usualMinutes: number | null = 480): PayDay =>
  payDayOf(full(day), { view: view(given), timeZone: INDIA, shopId: MAIN.id, holidayKindOf: () => 'FESTIVAL', leaveKindOf: () => 'CASUAL', usualMinutes });
const between = (day: string, from: string, to: string) => [checkIn(on(`${day} ${from}`)), checkOut(on(`${day} ${to}`))];
const NOTHING = { due: 240, unpaid: 0, overLimit: 0, missed: 0, permission: 0, normal: 0 };
/** So much of the day is not paid, in minutes. */
const cut = ({ unpaidHalfMinutes, overLimitMinutes, missedMinutes }: PayDay) => unpaidHalfMinutes + overLimitMinutes + missedMinutes;

describe('a day for the pay', () => {
  it('worked as planned', () => {
    expect(payOf('12', { punches: worked('12', 8) })).toEqual({
      date: '2027-01-12', employed: true, kind: 'SHIFT', holidayKind: null, unpaidHalves: 0, absentHalves: 0, unpaidHalfMinutes: 0, overLimitMinutes: 0, missedMinutes: 0, dueMinutes: 480,
      leave: false, paidLeaveHalves: 0, leaveKind: null, permissionMinutes: 0, normalMinutes: 480, extraMinutes: 0, weekMinutes: 0, holidayHalves: 0, shopId: MAIN.id,
      halves: [{ ...NOTHING, normal: 240 }, { ...NOTHING, normal: 240 }],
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
    const oneHalf = (first: 'PRESENT' | 'ABSENT', second: 'PRESENT' | 'ABSENT'): [string, Given] =>
      ['12', { days: { 12: usual('12', { shift: LATE_REST }) }, punches: between('12', '10:00', '19:00'), corrections: { 12: [byHand(first, second, '25 10:00') as never] } }];
    expect([oneHalf('PRESENT', 'ABSENT'), oneHalf('ABSENT', 'PRESENT')].map(([day, given]) => payOf(day, given).normalMinutes)).toEqual([360, 120]);
    const cases: [string, Given][] = [oneHalf('PRESENT', 'ABSENT'), oneHalf('ABSENT', 'PRESENT'), ['12', { punches: worked('12', 10) }], ['12', { punches: worked('12', 10), facts: { confirmations: [confirmation('12', 'DAY', 120, 120)] } }], ['10', { punches: worked('10', 6) }]];
    for (const [day, given] of cases) {
      const { normalMinutes, extraMinutes } = payOf(day, given);
      expect(normalMinutes + extraMinutes).toBe(view(given).days.get(full(day))!.worked);
    }
  });
});

describe('no minute is cut or paid twice', () => {
  const at15 = between('12', '15:20', '19:00');
  const of = (more: object, given: Given = {}) => payOf('12', { ...given, days: { 12: usual('12', { shift: TEN, ...more }) } });
  const byHr = (first: 'PRESENT' | 'ABSENT' | 'UNPAID_LEAVE', second: 'PRESENT' | 'ABSENT' | 'UNPAID_LEAVE') => ({ corrections: { 12: [byHand(first, second, '25 10:00') as never] } });

  it('a half that HR sets to absent or unpaid leave is cut once, and the time before it is not late', () => {
    for (const result of ['UNPAID_LEAVE', 'ABSENT'] as const) {
      expect(of({}, { punches: at15, ...byHr(result, 'PRESENT') })).toMatchObject({ unpaidHalfMinutes: 240, missedMinutes: 0, normalMinutes: 220 });
      expect(of({}, { punches: between('12', '10:00', '14:40'), ...byHr('PRESENT', result) })).toMatchObject({ unpaidHalfMinutes: 240, missedMinutes: 0 });
    }
  });

  it('where HR says that nobody worked, the check-ins of a day pay nothing', () => {
    expect(of({}, { punches: between('12', '10:00', '19:00'), ...byHr('ABSENT', 'ABSENT') })).toMatchObject({ unpaidHalves: 2, unpaidHalfMinutes: 480, normalMinutes: 0 });
  });

  it('extra time that is not found any more is not confirmed either', () => {
    expect(payOf('12', { punches: worked('12', 8), facts: { confirmations: [confirmation('12', 'DAY', 120, 120)] } })).toMatchObject({ extraMinutes: 0, normalMinutes: 480 });
  });

  it('permission that fills a half was not worked, and is taken off a half without check-ins', () => {
    const allowed = (from: string, to: string, paidMinutes: number) => ({ permissions: [{ requestId: 'p', from, to, paidMinutes }] });
    const late = { shift: shift('10:00', '19:00', '16:00', '17:00') };
    const punches = between('12', '10:00', '16:00');
    expect(of({ ...late, ...allowed('17:00', '19:00', 120) }, { punches })).toMatchObject({ normalMinutes: 360, permissionMinutes: 120, overLimitMinutes: 0, missedMinutes: 0 });
    expect(of({ ...late, ...allowed('17:00', '19:00', 0) }, { punches })).toMatchObject({ normalMinutes: 360, permissionMinutes: 0, overLimitMinutes: 120 });
    expect(of({ way: 'NOT_NEEDED', leave: leave(null, 'PAID'), ...allowed('10:00', '11:00', 60) })).toMatchObject({ normalMinutes: 180, permissionMinutes: 60, paidLeaveHalves: 1 });
  });

  it('leaving early on a holiday that is worked for another day off is no missed time', () => {
    const given: Given = { days: { 14: usual('14', { shift: TEN, holiday: 'Pongal' }), 15: usual('15', { kind: 'OFF', shift: null }) }, punches: between('14', '10:00', '14:00'), facts: { choices: [choice('14', '15')] } };
    expect(payOf('14', given)).toMatchObject({ kind: 'SHIFT', unpaidHalves: 0, missedMinutes: 0, normalMinutes: 240 });
  });
});

describe('a day without a shift', () => {
  const none = { days: { 12: workDay(full('12'), 'NO_SHIFT') } };
  const byHr = (first: 'PRESENT' | 'ABSENT' | 'UNPAID_LEAVE', second: 'PRESENT' | 'ABSENT' | 'UNPAID_LEAVE') => ({ corrections: { 12: [byHand(first, second, '25 10:00') as never] } });
  const without = (more: Given) => payOf('12', { ...none, ...more }, null);

  it('is cut where HR says absent, and pays its minutes where HR says present', () => {
    expect(without(byHr('ABSENT', 'ABSENT'))).toMatchObject({ kind: 'SHIFT', unpaidHalves: 2, unpaidHalfMinutes: 480, dueMinutes: 480, normalMinutes: 0 });
    expect(without(byHr('UNPAID_LEAVE', 'UNPAID_LEAVE'))).toMatchObject({ absentHalves: 0, unpaidHalfMinutes: 480 });
    expect(without(byHr('PRESENT', 'PRESENT'))).toMatchObject({ unpaidHalfMinutes: 0, normalMinutes: 480 });
    expect(without(byHr('PRESENT', 'ABSENT'))).toMatchObject({ unpaidHalfMinutes: 240, normalMinutes: 240 });
  });

  it('has the work of its check-ins in the halves that are not taken', () => {
    const day = without({ punches: between('12', '10:00', '18:00'), ...byHr('PRESENT', 'PRESENT') });
    expect(day).toMatchObject({ unpaidHalfMinutes: 0, normalMinutes: 480 });
    expect(changedPayDay(day, ['PRESENT', 'PRESENT'], ['PRESENT', 'ABSENT'])).toMatchObject({ unpaidHalfMinutes: 240, normalMinutes: 240 });
    expect(without({ punches: between('12', '10:00', '18:00'), ...byHr('ABSENT', 'PRESENT') })).toMatchObject({ unpaidHalfMinutes: 240, normalMinutes: 240 });
  });

  it('work fills no half on leave, and a day with check-ins gets no half by word', () => {
    const onLeave = { days: { 12: workDay(full('12'), 'NO_SHIFT', { leave: leave('PAID', null) }) } };
    const afternoon = { punches: between('12', '14:00', '18:00'), corrections: { 12: [{ ...byHand('PRESENT', 'PRESENT', '25 10:00'), first: null } as never] } };
    const day = payOf('12', { ...onLeave, ...afternoon }, null);
    expect(day).toMatchObject({ paidLeaveHalves: 1, unpaidHalfMinutes: 0, normalMinutes: 240 });
    expect(changedPayDay(day, ['LEAVE', 'PRESENT'], ['LEAVE', 'ABSENT'])).toMatchObject({ unpaidHalfMinutes: 240, normalMinutes: 0 });
    for (const [until, minutes] of [['13:20', 200], ['14:00', 240], ['14:30', 270]] as const) {
      expect(without({ punches: between('12', '10:00', until), ...byHr('PRESENT', 'PRESENT') }).normalMinutes).toBe(minutes);
    }
  });

  it('a holiday worked for another day off is not paid beside its halves once more', () => {
    const given: Given = { days: { 14: holiday('14'), 15: usual('15', { kind: 'OFF', shift: null }) }, punches: worked('14', 4), facts: { choices: [choice('14', '15')] } };
    expect(changedPayDay(payOf('14', given), ['HOLIDAY', 'HOLIDAY'], ['PRESENT', 'PRESENT'])).toMatchObject({ normalMinutes: 480 });
  });
});

it('a paid holiday counts with the usual shift, also with a short one in the roster', () => {
  const short = usual('14', { shift: shift('10:00', '14:00', null, null), holiday: 'Pongal' });
  expect(payOf('14', { days: { 14: short } })).toMatchObject({ kind: 'HOLIDAY', dueMinutes: 480 });
});

describe('a change after the month was paid', () => {
  it('starts from the copy each time, so a half that goes back has its own numbers again', () => {
    const day = payOf('12', { punches: worked('12', 10), facts: { confirmations: [confirmation('12', 'DAY', 120, 120)] } });
    expect(changedPayDay(day, ['PRESENT', 'PRESENT'], ['PRESENT', 'PRESENT'])).toEqual(day);
  });

  it('takes back everything that was worked, also on a Saturday that has the minutes of the week', () => {
    const saturday = { ...payOf('16', { punches: worked('16', 8) }), extraMinutes: 240, weekMinutes: 240, normalMinutes: 240 };
    expect(changedPayDay(saturday, ['PRESENT', 'PRESENT'], ['ABSENT', 'ABSENT'])).toMatchObject({ extraMinutes: 240, normalMinutes: -240, unpaidHalfMinutes: 480 });
  });

  it('gives the halves, and what hangs on them', () => {
    const absent = payOf('12', {});
    expect(changedPayDay(absent, ['ABSENT', 'ABSENT'], ['PRESENT', 'PRESENT'])).toMatchObject({ unpaidHalves: 0, absentHalves: 0, unpaidHalfMinutes: 0, normalMinutes: 480 });
    expect(changedPayDay(absent, ['ABSENT', 'ABSENT'], ['PRESENT', 'UNPAID_LEAVE'])).toMatchObject({ unpaidHalves: 1, absentHalves: 0, unpaidHalfMinutes: 240, normalMinutes: 240 });
  });

  it('a half counts with its own length, and the other one stays as it was', () => {
    const lateRest = payOf('12', { days: { 12: usual('12', { shift: LATE_REST }) }, punches: between('12', '10:00', '19:00') });
    expect(changedPayDay(lateRest, ['PRESENT', 'PRESENT'], ['PRESENT', 'ABSENT'])).toMatchObject({ unpaidHalfMinutes: 120, normalMinutes: 360 });
    const early = payOf('12', { days: { 12: usual('12', { shift: TEN }) }, punches: between('12', '10:00', '13:00') });
    expect(early).toMatchObject({ normalMinutes: 180, unpaidHalfMinutes: 240, missedMinutes: 60 });
    expect(changedPayDay(early, ['PRESENT', 'ABSENT'], ['PRESENT', 'UNPAID_LEAVE'])).toMatchObject({ normalMinutes: 180, unpaidHalfMinutes: 240, missedMinutes: 60, absentHalves: 0 });
  });

  it('what a week adds stays on its Saturday, and extra time of the day goes with a half', () => {
    const day = { ...payOf('12', { punches: worked('12', 10), facts: { confirmations: [confirmation('12', 'DAY', 120, 120)] } }) };
    expect(changedPayDay(day, ['PRESENT', 'PRESENT'], ['PRESENT', 'ABSENT'])).toMatchObject({ extraMinutes: 0, normalMinutes: 240 });
    const saturday = { ...payOf('16', { punches: worked('16', 8) }), extraMinutes: 240, weekMinutes: 240, normalMinutes: 240 };
    expect(changedPayDay(saturday, ['PRESENT', 'PRESENT'], ['PRESENT', 'ABSENT'])).toMatchObject({ extraMinutes: 240, normalMinutes: 0, unpaidHalfMinutes: 240 });
  });
});

it('the minutes of a shift, also through the night', () => {
  expect(shiftMinutes({ starts: '10:00', ends: '19:00', restFrom: '14:00', restTo: '15:00' })).toBe(480);
  expect(shiftMinutes({ starts: '22:00', ends: '06:00', restFrom: '01:30', restTo: '02:00' })).toBe(450);
});
