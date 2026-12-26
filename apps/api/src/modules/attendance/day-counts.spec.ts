import { accepted, at, byHand, checkIn, checkOut, confirmedAt, dayOf, GENERAL, INDIA, NIGHT, rejected, typed, workDay } from './attendance.testing';
import { countDays, forgotCheckOut, isWaiting, monthDay } from './day-counts';
import { attendanceDays } from './day-result';
import type { PunchFacts } from './punch';
import type { WorkDay } from './punch-days';

type What = Parameters<typeof workDay>[1];
type More = Parameters<typeof dayOf>[4] & { day?: Partial<WorkDay>; now?: string };
const day = (what: What, punches: PunchFacts[], { now = '26 12:00', day: more, ...rest }: More = {}) =>
  dayOf('24', [workDay('23', 'OFF'), workDay('24', what, more), workDay('25', 'OFF')], punches, now, rest);
const [IN, OUT] = [checkIn('24 09:00'), checkOut('24 18:00')];

describe('the month page', () => {
  it('shows a day without its check-ins', () => {
    expect(monthDay(day(GENERAL, [checkIn('24 09:10'), OUT]))).toEqual({
      date: '2026-12-24', state: 'DONE', first: 'PRESENT', second: 'PRESENT', kind: 'SHIFT', holiday: null, checkIn: at('24 09:10').toISOString(), checkOut: at('24 18:00').toISOString(), closedAt: null,
      lateMinutes: 10, workedMinutes: 470, leave: null, waiting: false, corrected: false,
    });
    expect(monthDay(day(GENERAL, [], { corrections: [byHand('PRESENT')] }))).toMatchObject({ corrected: true, waiting: false });
    // Refused at the door: only HR can see that somebody was there.
    expect(monthDay(day(GENERAL, [checkIn('24 09:00', { refused: true })], { now: '24 12:00' }))).toMatchObject({ state: 'NOT_IN', waiting: true });
  });

  it('counts the days that wait, the days they came late, and half a day for each half absent', () => {
    const days = [
      day(GENERAL, []), day(GENERAL, [checkIn('24 09:10'), OUT]), day(GENERAL, [checkIn('24 14:30'), OUT]), day('OFF', []),
      day(GENERAL, [], { corrections: [byHand('UNPAID_LEAVE')] }), day(GENERAL, [IN]), day(GENERAL, [], { now: '24 12:00' }),
    ];
    expect(countDays(days.map(monthDay))).toEqual({ waiting: 3, late: 2, absent: 1.5, leave: 0, unpaidLeave: 1 });
    expect(countDays([])).toEqual({ waiting: 0, late: 0, absent: 0, leave: 0, unpaidLeave: 0 });
  });
});

describe('what waits', () => {
  const refused = checkIn('24 09:00', { refused: true, marks: ['OUTSIDE'] });

  it('a day that waits for HR', () => {
    expect(isWaiting(day(GENERAL, []))).toBe(true);
    expect(isWaiting(day(GENERAL, [IN, OUT]))).toBe(false);
    expect(isWaiting(day('OFF', []))).toBe(false);
  });

  it('somebody refused at the door, until HR has decided', () => {
    const morning = day(GENERAL, [refused], { now: '24 10:00' });
    expect(morning).toMatchObject({ state: 'NOT_IN', waitingForHr: false });
    expect(isWaiting(morning)).toBe(true);
    for (const decided of [accepted('24 09:30'), rejected('24 09:30')]) expect(isWaiting(day(GENERAL, [{ ...refused, ...decided }], { now: '24 10:00' }))).toBe(false);
  });

  it('a refused one that nobody decided about, also after a correction', () => {
    for (const correction of [typed('24 09:00', '24 18:00'), byHand('PRESENT')]) {
      expect(day(GENERAL, [refused], { corrections: [correction] }).waitingForHr).toBe(false);
      expect(isWaiting(day(GENERAL, [refused], { corrections: [correction] }))).toBe(true);
    }
  });

  it('never a day without attendance', () => {
    expect(isWaiting(day(GENERAL, [refused], { day: { attendance: false } }))).toBe(false);
  });
});

describe('a forgotten check-out', () => {
  const forgot = (what: What, punches: PunchFacts[], more: More = {}) => {
    const now = more.now ?? '26 12:00';
    return forgotCheckOut(day(what, punches, more), { now: at(now), timeZone: INDIA });
  };

  it('counts once the last time for it is over', () => {
    expect(forgot(GENERAL, [IN], { now: '24 22:00' })).toBe(false);
    expect(forgot(GENERAL, [IN], { now: '24 22:00:00.001' })).toBe(true);
    expect(forgot(NIGHT, [checkIn('24 22:00')], { now: '25 10:00' })).toBe(false);
    expect(forgot(NIGHT, [checkIn('24 22:00')], { now: '25 10:01' })).toBe(true);
  });

  it('came at or after the end of the shift: 12 hours after the check-in', () => {
    expect(forgot(GENERAL, [checkIn('24 18:30')], { now: '25 06:30' })).toBe(false);
    expect(forgot(GENERAL, [checkIn('24 18:30')], { now: '25 06:31' })).toBe(true);
  });

  it('the last check-in decides', () => {
    expect(forgot(GENERAL, [IN, checkOut('24 13:00'), checkIn('24 14:00')])).toBe(true);
    expect(forgot(GENERAL, [IN, checkIn('24 14:00'), OUT])).toBe(false);
    expect(forgot(GENERAL, [IN, checkOut('24 13:00'), checkIn('24 14:00', rejected('25 09:00'))])).toBe(false);
    expect(forgot(GENERAL, [IN, checkOut('24 13:00'), checkIn('24 14:00', { refused: true })])).toBe(false);
  });

  it('came back after the shift without a check-out before: forgotten, whatever follows', () => {
    const [back, home] = [checkIn('24 22:30'), checkOut('25 01:05')];
    expect(forgot(GENERAL, [IN, back, home])).toBe(true);
    expect(forgot(GENERAL, [IN, back], { now: '24 23:00' })).toBe(true);
    expect(forgot(GENERAL, [IN, checkIn('24 18:00'), checkOut('24 20:00')])).toBe(true);
    expect(forgot(GENERAL, [IN, checkIn('24 17:59'), checkOut('24 20:00')])).toBe(false);
    expect(forgot(GENERAL, [IN, OUT, back, home])).toBe(false);
    // The check-out before was refused or rejected, or the check-in after it does not count.
    for (const more of [{ refused: true }, rejected('25 09:00')]) expect(forgot(GENERAL, [IN, checkOut('24 18:00', more), back, home])).toBe(false);
    expect(forgot(GENERAL, [IN, { ...back, ...rejected('25 09:00') }, home])).toBe(false);
    // Both after the shift.
    expect(forgot(GENERAL, [checkIn('24 18:30'), back, home])).toBe(false);
  });

  it('a check-out that came late, is to check, was refused or was rejected is not forgotten', () => {
    for (const more of [{ receivedAt: at('26 11:00') }, { marks: ['OUTSIDE' as const] }, { refused: true }, rejected('25 09:00')]) expect(forgot(GENERAL, [IN, checkOut('24 18:00', more)])).toBe(false);
    expect(forgot(GENERAL, [IN, checkOut('24 22:30')])).toBe(false);
  });

  it('a typed or confirmed time and a result by hand change nothing', () => {
    expect(forgot(GENERAL, [IN], { confirmed: confirmedAt('24 18:00', '25 09:00') })).toBe(true);
    for (const correction of [typed(null, '24 18:00'), typed('24 18:30', null), typed('24 09:00', '24 18:00'), byHand('PRESENT')]) expect(forgot(GENERAL, [IN], { corrections: [correction] })).toBe(true);
    // Nobody checked in by phone.
    expect(forgot(GENERAL, [], { corrections: [typed('24 09:00', null)] })).toBe(false);
  });

  it('only a day with a shift on which the person checks in by phone', () => {
    for (const what of ['OFF', 'HOLIDAY', 'NO_SHIFT'] as const) expect(forgot(what, [IN])).toBe(false);
    for (const way of ['HR_MARKS', 'NOT_NEEDED'] as const) expect(forgot(GENERAL, [IN], { day: { way } })).toBe(false);
    expect(forgot(GENERAL, [IN], { day: { attendance: false } })).toBe(false);
    expect(forgot(GENERAL, [])).toBe(false);
    expect(forgot(GENERAL, [OUT])).toBe(false);
  });

  it('the days of a month, one by one', () => {
    const days = ['20', '21', '22', '23', '24', '25'].map((date) => workDay(date, date === '22' ? 'OFF' : GENERAL));
    const punches = ['20', '21', '22', '23', '24', '25'].map((date) => checkIn(`${date} 09:00`));
    const asked = { now: at('25 12:00'), timeZone: INDIA };
    const month = attendanceDays({ days, punches: [...punches, checkOut('21 18:00')], confirmed: new Map(), corrections: new Map(), kept: new Map() }, { from: '2026-12-20', to: '2026-12-25', forHr: true, ...asked });
    expect(month.filter((one) => forgotCheckOut(one, asked)).map(({ date }) => date.slice(8))).toEqual(['20', '23', '24']);
    // The 22nd is not complete.
    expect(month.filter(isWaiting).map(({ date }) => date.slice(8))).toEqual(['20', '22', '23', '24']);
  });
});
