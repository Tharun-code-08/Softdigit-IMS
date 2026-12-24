import { businessDate, calendarDateIn, fiscalYearOf, instantIn, instantsIn, isValidTimeZone, startOfDayIn, toDateOnly } from './business-date';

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

  it('finds the instant at which the clocks of a zone show a time', () => {
    expect(instantIn('2026-12-24', 9 * 60 + 30, 'Asia/Kolkata').toISOString()).toBe('2026-12-24T04:00:00.000Z');
    expect(instantIn('2026-12-24', 60, 'Asia/Kolkata').toISOString()).toBe('2026-12-23T19:30:00.000Z');
    expect(instantIn('2026-12-24', 22 * 60, 'America/New_York').toISOString()).toBe('2026-12-25T03:00:00.000Z');
    expect(startOfDayIn('2026-12-24', 'Asia/Kolkata').toISOString()).toBe('2026-12-23T18:30:00.000Z');
  });

  it('follows the clocks on the days they change', () => {
    // Berlin: 02:00 becomes 03:00 on 29 March 2026, and 03:00 becomes 02:00 on 25 October 2026.
    const berlin = (day: string, hour: number) => instantIn(day, hour * 60, 'Europe/Berlin').toISOString().slice(5, 16);
    expect([0, 1, 3, 6].map((hour) => berlin('2026-03-29', hour))).toEqual(['03-28T23:00', '03-29T00:00', '03-29T01:00', '03-29T04:00']);
    expect([0, 1, 3, 6].map((hour) => berlin('2026-10-25', hour))).toEqual(['10-24T22:00', '10-24T23:00', '10-25T02:00', '10-25T05:00']);
  });

  it('finds both instants of a time that the clocks show twice, and one of every other time', () => {
    const found = (day: string, minutes: number, zone: string) => instantsIn(day, minutes, zone).map((instant) => instant.toISOString().slice(5, 16));
    expect(found('2026-10-25', 150, 'Europe/Berlin')).toEqual(['10-25T00:30', '10-25T01:30']);
    expect(found('2026-11-01', 90, 'America/New_York')).toEqual(['11-01T05:30', '11-01T06:30']);
    expect(found('2026-10-25', 60, 'Europe/Berlin')).toEqual(['10-24T23:00']);
    expect(found('2026-10-25', 180, 'Europe/Berlin')).toEqual(['10-25T02:00']);
    // Skipped: as much later.
    expect(found('2026-03-29', 150, 'Europe/Berlin')).toEqual(['03-29T01:30']);
    expect(found('2026-12-24', 570, 'Asia/Kolkata')).toEqual(['12-24T04:00']);
  });

  it('moves a time that the clocks skip forward, east and west of Greenwich', () => {
    // 02:30 is skipped in both: 03:30 there.
    expect(instantIn('2026-03-29', 150, 'Europe/Berlin').toISOString()).toBe('2026-03-29T01:30:00.000Z');
    expect(instantIn('2026-03-08', 150, 'America/New_York').toISOString()).toBe('2026-03-08T07:30:00.000Z');
    expect([60, 180].map((minutes) => instantIn('2026-03-08', minutes, 'America/New_York').toISOString().slice(11, 16))).toEqual(['06:00', '07:00']);
    // Here midnight itself is skipped, and the day begins at 01:00.
    expect(startOfDayIn('2026-03-08', 'America/Havana').toISOString()).toBe('2026-03-08T05:00:00.000Z');
  });
});
