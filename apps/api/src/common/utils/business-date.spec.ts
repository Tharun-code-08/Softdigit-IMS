import { businessDate, calendarDateIn, fiscalYearOf, isValidTimeZone, toDateOnly } from './business-date';

describe('business-date', () => {
  // 02:00 IST on 1 April 2027 is 20:30 UTC on 31 March 2027.
  const earlyIstApril = new Date('2027-03-31T20:30:00.000Z');

  it('dates an instant in the tenant time zone, not UTC', () => {
    expect(calendarDateIn(earlyIstApril, 'Asia/Kolkata')).toEqual({ year: 2027, month: 4, day: 1 });
    expect(calendarDateIn(earlyIstApril, 'UTC')).toEqual({ year: 2027, month: 3, day: 31 });
    expect(businessDate(earlyIstApril, 'Asia/Kolkata').toISOString()).toBe('2027-04-01T00:00:00.000Z');
  });

  it('falls back to the default zone for an unknown one', () => {
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
    expect(isValidTimeZone(undefined)).toBe(false);
    expect(calendarDateIn(earlyIstApril, 'Mars/Olympus')).toEqual({ year: 2027, month: 4, day: 1 });
  });

  it('handles zones behind UTC', () => {
    // 03:00 UTC on 1 Jan is still 31 Dec in New York.
    expect(calendarDateIn(new Date('2027-01-01T03:00:00Z'), 'America/New_York')).toEqual({ year: 2026, month: 12, day: 31 });
  });

  it('places dates in the April-March Indian financial year', () => {
    expect(fiscalYearOf({ year: 2027, month: 3, day: 31 }).label).toBe('2026-27');
    const fy = fiscalYearOf({ year: 2027, month: 4, day: 1 });
    expect(fy.label).toBe('2027-28');
    expect(fy.start.toISOString()).toBe('2027-04-01T00:00:00.000Z');
    expect(fy.end.toISOString()).toBe('2028-03-31T00:00:00.000Z');
  });

  it('supports a January-December fiscal year and other start months', () => {
    const calendar = fiscalYearOf({ year: 2026, month: 12, day: 31 }, 1);
    expect(calendar).toEqual(expect.objectContaining({ startYear: 2026, endYear: 2026, label: '2026' }));
    expect(calendar.end.toISOString()).toBe('2026-12-31T00:00:00.000Z');
    expect(fiscalYearOf({ year: 2026, month: 6, day: 30 }, 7).label).toBe('2025-26');
    expect(fiscalYearOf({ year: 2099, month: 7, day: 1 }, 7).label).toBe('2099-00');
  });

  it('ends a fiscal year starting in March on the last day of February, leap years included', () => {
    expect(fiscalYearOf({ year: 2027, month: 3, day: 1 }, 3).end.toISOString()).toBe('2028-02-29T00:00:00.000Z');
  });

  it('rejects an invalid start month', () => {
    expect(() => fiscalYearOf({ year: 2026, month: 1, day: 1 }, 13)).toThrow(RangeError);
  });

  it('writes a calendar date as UTC midnight', () => {
    expect(toDateOnly({ year: 2026, month: 11, day: 14 }).toISOString()).toBe('2026-11-14T00:00:00.000Z');
  });
});
