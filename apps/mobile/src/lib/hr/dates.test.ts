import { describe, expect, it } from 'vitest';
import { addDays, formatDay, formatDayShort, formatLength, formatRange, weekdayOf } from './dates';

describe('dates', () => {
  it('does the arithmetic over the end of a month and a year', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(weekdayOf('2026-12-27')).toBe(0);
  });

  it('writes them the way the website does', () => {
    expect(formatDay('2026-12-23')).toBe('Wed 23 Dec 2026');
    expect(formatDayShort('2026-12-03')).toBe('Thu 3 Dec');
    expect(formatRange('2026-12-24', '2026-12-26')).toBe('24 to 26 Dec');
    expect(formatRange('2026-12-28', '2027-01-03')).toBe('28 Dec to 3 Jan');
    expect(formatRange('2026-12-31', '2026-12-31')).toBe('31 Dec');
    expect([90, 60, 5, 0].map(formatLength)).toEqual(['1 h 30 min', '1 h', '5 min', '0 min']);
  });
});
