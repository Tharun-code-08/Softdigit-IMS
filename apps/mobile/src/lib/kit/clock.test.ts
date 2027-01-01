import { afterEach, describe, expect, it } from 'vitest';
import { anyDayIn, companyToday, dayIn, minutesInto, setCompanyZone, stampText, timeOn } from './clock';

afterEach(() => {
  setCompanyZone('Asia/Kolkata');
});

describe('times in the zone of the company', () => {
  it('has the date only when it is another day', () => {
    expect(timeOn('2026-12-23', '2026-12-23T03:28:59.900Z')).toBe('08:58');
    expect(timeOn('2026-12-23', '2026-12-24T00:35:00Z')).toBe('06:05, 24 Dec');
    // The day before in UTC, and midnight is 00:00, not 24:00.
    expect(timeOn('2026-12-23', '2026-12-22T18:30:00Z')).toBe('00:00');
    expect(stampText('2026-12-22T18:30:00Z')).toBe('23 Dec 2026, 00:00');
  });

  it('has today by the company, whatever the day is elsewhere', () => {
    expect(companyToday(new Date('2026-12-22T18:29:00Z'))).toBe('2026-12-22');
    expect(companyToday(new Date('2026-12-22T18:30:00Z'))).toBe('2026-12-23');
  });

  it('counts the minutes of a night shift on past midnight', () => {
    expect(minutesInto('2026-12-23', '2026-12-23T03:30:00Z')).toBe(9 * 60);
    expect(minutesInto('2026-12-23', '2026-12-24T00:30:00Z')).toBe(30 * 60);
  });

  it('follows the zone of the company', () => {
    expect(setCompanyZone('Asia/Dubai')).toBe('Asia/Dubai');
    expect(timeOn('2026-12-23', '2026-12-23T03:28:00Z')).toBe('07:28');
  });

  it.each([undefined, null, '', 'Mars/Olympus'])('takes the clocks of India for the zone "%s"', (zone) => {
    setCompanyZone('Asia/Dubai');
    expect(setCompanyZone(zone)).toBe('Asia/Kolkata');
    expect(timeOn('2026-12-23', '2026-12-23T03:28:00Z')).toBe('08:58');
  });
});

describe('the day in an address', () => {
  const today = '2026-12-23';
  it.each([['2026-12-01', '2026-12-01'], ['2026-12-24', today], ['', today], [undefined, today], ['soon', today], ['2026-02-30', today], ['0002-01-01', today]])('"%s" is %s', (address, day) => {
    expect(dayIn(address, today)).toBe(day);
  });
  it('can be one still to come where the page shows those too', () => {
    expect([anyDayIn('2026-12-24', today), anyDayIn('soon', today)]).toEqual(['2026-12-24', today]);
  });
});
