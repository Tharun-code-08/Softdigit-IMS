import { formatDay, parseDay } from '../payroll/pay-lines';
import { leaveYearOf, leaveYears, monthsInto, type LeaveYear } from './leave-year';

const inDays = ({ year, from, to }: LeaveYear) => [year, formatDay(from), formatDay(to)];

describe('the leave year', () => {
  it.each<[string, number, ReturnType<typeof inDays>]>([
    ['2027-03-31', 1, [2027, '2027-01-01', '2027-12-31']],
    ['2027-03-31', 4, [2026, '2026-04-01', '2027-03-31']],
    ['2027-04-01', 4, [2027, '2027-04-01', '2028-03-31']],
    ['2028-02-29', 3, [2027, '2027-03-01', '2028-02-29']],
  ])('of %s, when it starts with month %i', (day, startMonth, expected) => {
    expect(inDays(leaveYearOf(parseDay(day), startMonth))).toEqual(expected);
  });

  it('counts its months from its first one', () => {
    const year = leaveYearOf(parseDay('2027-04-01'), 4);
    expect(['2027-04-30', '2027-12-01', '2028-01-31', '2028-03-31'].map((day) => monthsInto(parseDay(day), year))).toEqual([0, 8, 9, 11]);
  });

  it('is one of all those from a day to another one', () => {
    const years = (from: string, to: string) => leaveYears(parseDay(from), parseDay(to), 4).map(({ year }) => year);
    expect(years('2027-03-31', '2028-04-01')).toEqual([2026, 2027, 2028]);
    expect(years('2027-04-01', '2028-03-31')).toEqual([2027]);
  });
});
