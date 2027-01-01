import { describe, expect, it } from 'vitest';
import { addDays, addMonths, eachDay, firstOpenDay, formatDay, formatDayShort, formatLength, formatLongDay, formatMonth, formatRange, formatWeek, longDate, longDayText, minutesOf, mondayOf, monthsBetween, monthsText, weekdayOf } from './dates';

describe('dates', () => {
  it('does the arithmetic over the end of a month and a year', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(weekdayOf('2026-12-27')).toBe(0);
    expect([addMonths('2026-12', 1), addMonths('2027-01', -1)]).toEqual(['2027-01', '2026-12']);
    expect([firstOpenDay('2027-01-31'), firstOpenDay('2027-03-31')]).toEqual(['2026-12-01', '2027-02-01']);
    expect(minutesOf('09:30')).toBe(570);
    expect(monthsBetween('2026-11', '2027-01')).toEqual(['2027-01', '2026-12', '2026-11']);
    expect(monthsBetween('2027-02', '2027-01')).toEqual([]);
  });

  it('knows the week of a day, from Monday on', () => {
    expect(['2026-12-21', '2026-12-23', '2026-12-27', '2027-01-01'].map(mondayOf)).toEqual(['2026-12-21', '2026-12-21', '2026-12-21', '2026-12-28']);
    expect(eachDay('2026-12-30', '2027-01-02')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    expect([eachDay('2026-12-30', '2026-12-30'), eachDay('2026-12-30', '2026-12-29')]).toEqual([['2026-12-30'], []]);
    expect(['2026-12-21', '2026-12-28'].map(formatWeek)).toEqual(['21 to 27 Dec 2026', '28 Dec to 3 Jan 2027']);
  });

  it('writes them the way the website does', () => {
    expect(formatDay('2026-12-23')).toBe('Wed 23 Dec 2026');
    expect(formatDayShort('2026-12-03')).toBe('Thu 3 Dec');
    expect(formatMonth('2026-12')).toBe('December 2026');
    expect([formatLongDay('2026-12-03'), longDate('2026-12-03'), longDayText('2026-12-13')]).toEqual(['Thursday, 3 December 2026', '3 December 2026', 'Sunday 13 December 2026']);
    expect([monthsText('2026-09', '2026-11'), monthsText('2026-11', '2027-01'), monthsText('2026-11', '2026-11')]).toEqual(['September to November 2026', 'November 2026 to January 2027', 'November 2026']);
    expect(formatRange('2026-12-24', '2026-12-26')).toBe('24 to 26 Dec');
    expect(formatRange('2026-12-28', '2027-01-03')).toBe('28 Dec to 3 Jan');
    expect(formatRange('2026-12-31', '2026-12-31')).toBe('31 Dec');
    expect([90, 60, 5, 0].map(formatLength)).toEqual(['1 h 30 min', '1 h', '5 min', '0 min']);
  });
});
