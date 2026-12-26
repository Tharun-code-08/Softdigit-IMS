import { INDIA, leave, MAIN, workDay } from '../attendance/attendance.testing';
import { full, view } from '../attendance/extra.testing';
import { payDayOf } from '../attendance/pay-day';
import { settledAs, unsettledBefore, type MonthOfPerson } from './month-data';

/** Days of somebody who was added late: nobody can settle them any more, so HR says how they count. */
describe('what HR says of days that nobody settled', () => {
  const month = { view: view({ days: { 12: workDay(full('12'), 'NO_SHIFT', { leave: leave(null, 'PAID') }), 13: workDay(full('13'), 'NO_SHIFT') } }), closed: new Set<string>() } as unknown as MonthOfPerson;
  const said = (result: 'PRESENT' | 'ABSENT') => settledAs(month, { dates: new Set([full('12'), full('13')]), result, by: 'The Owner', at: new Date('2027-03-05T04:30:00Z') });
  const payOf = (of: MonthOfPerson, day: string) => payDayOf(full(day), { view: of.view, timeZone: INDIA, shopId: MAIN.id, holidayKindOf: () => null, leaveKindOf: () => 'CASUAL', usualMinutes: null });

  it('names only the days that say nothing', () => {
    expect(unsettledBefore(month, new Date('2027-01-01'), full('20'))).toEqual([full('12'), full('13')]);
    expect(unsettledBefore(month, new Date('2027-01-01'), full('13'))).toEqual([full('12')]);
  });

  it('never takes a half that is on paid leave', () => {
    const absent = said('ABSENT');
    expect(payOf(absent, '12')).toMatchObject({ absentHalves: 1, unpaidHalfMinutes: 240, paidLeaveHalves: 1, normalMinutes: 0 });
    expect(payOf(absent, '13')).toMatchObject({ absentHalves: 2, unpaidHalfMinutes: 480 });
    expect(payOf(said('PRESENT'), '12')).toMatchObject({ unpaidHalfMinutes: 0, paidLeaveHalves: 1, normalMinutes: 240 });
  });

  it('keeps what the days were before, so they do not count as changed', () => {
    expect(said('ABSENT').found!.get(full('13'))).toMatchObject({ first: null, second: null, workedMinutes: 0 });
  });
});
