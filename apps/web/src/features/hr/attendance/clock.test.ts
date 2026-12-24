import { afterEach, describe, expect, it } from 'vitest';
import { getRegionalFormat, setRegionalFormat } from '@/lib/regional-format';
import { dayIn, minutesInto, monthIn, stampText, timeOn } from './clock';

const zone = getRegionalFormat().timeZone;
afterEach(() => setRegionalFormat({ timeZone: zone }));

describe('times in the zone of the company', () => {
  it('has the date only when it is another day', () => {
    expect(timeOn('2026-12-23', '2026-12-23T03:28:59.900Z')).toBe('08:58');
    expect(timeOn('2026-12-23', '2026-12-24T00:35:00Z')).toBe('06:05, 24 Dec');
    // The day before in UTC, and midnight is 00:00, not 24:00.
    expect(timeOn('2026-12-23', '2026-12-22T18:30:00Z')).toBe('00:00');
    expect(stampText('2026-12-22T18:30:00Z')).toBe('23 Dec 2026, 00:00');
  });

  it('follows the zone of the company', () => {
    setRegionalFormat({ timeZone: 'Asia/Dubai' });
    expect(timeOn('2026-12-23', '2026-12-23T03:28:00Z')).toBe('07:28');
  });

  it('counts the minutes of a night shift on past midnight', () => {
    expect(minutesInto('2026-12-23', '2026-12-23T03:30:00Z')).toBe(9 * 60);
    expect(minutesInto('2026-12-23', '2026-12-24T00:30:00Z')).toBe(30 * 60);
  });
});

describe('the address', () => {
  const today = '2026-12-23';
  it.each([['2026-12-01', '2026-12-01'], ['2026-12-24', today], ['', today], ['soon', today], ['2026-02-30', today], ['0002-01-01', today]])('takes the day "%s" as %s', (address, day) => {
    expect(dayIn(address, today)).toBe(day);
  });
  it.each([['2026-11', '2026-11'], ['2027-01', '2026-12'], ['2026-13', '2026-12'], ['', '2026-12']])('takes the month "%s" as %s', (address, month) => {
    expect(monthIn(address, today)).toBe(month);
  });
});
