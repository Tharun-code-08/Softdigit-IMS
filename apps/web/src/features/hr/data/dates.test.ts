import { describe, expect, it } from 'vitest';
import { addMonths, daysInMonth, formatLength, formatRange, formatRupees, formatWeek, mondayOf } from './dates';

describe('dates and money', () => {
  it('does the month and week arithmetic', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(daysInMonth('2028-02')).toBe(29);
    expect(mondayOf('2026-12-27')).toBe('2026-12-21');
  });

  it('writes them the way the design does', () => {
    expect(formatRange('2026-12-24', '2026-12-26')).toBe('24 to 26 Dec');
    expect(formatRange('2026-12-31', '2026-12-31')).toBe('31 Dec');
    expect(formatWeek('2026-12-28')).toBe('28 Dec to 3 Jan 2027');
    expect(formatLength(90)).toBe('1 h 30 min');
    expect(formatRupees(254400)).toBe('₹2,54,400');
    expect(formatRupees(1200.5)).toBe('₹1,200.50');
  });
});
