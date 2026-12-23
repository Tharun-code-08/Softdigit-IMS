import { afterEach, describe, expect, it } from 'vitest';
import { getRegionalFormat, setRegionalFormat } from '@/lib/regional-format';
import { companyToday, dayBefore, money } from './payroll-format';

const original = getRegionalFormat();
afterEach(() => setRegionalFormat(original));

describe('dayBefore', () => {
  it.each([
    ['2026-11-16', '2026-11-15'],
    ['2026-11-01', '2026-10-31'],
    ['2027-01-01', '2026-12-31'],
    ['2028-03-01', '2028-02-29'],
    ['2026-12-10T00:00:00.000Z', '2026-12-09'],
    // A line stored with a two-digit year must still be one that can be taken out as a mistake.
    ['0020-12-12T00:00:00.000Z', '0020-12-11'],
  ])('%s -> %s', (date, expected) => expect(dayBefore(date)).toBe(expected));
});

it("reads today in the company's time zone, not the browser's", () => {
  const moment = new Date('2026-12-22T20:00:00.000Z');
  setRegionalFormat({ timeZone: 'Asia/Kolkata' });
  expect(companyToday(moment)).toBe('2026-12-23');
  setRegionalFormat({ timeZone: 'America/New_York' });
  expect(companyToday(moment)).toBe('2026-12-22');
});

it('never shows half a decimal', () => {
  expect(money('6400.00')).toBe('6,400');
  expect(money('6400.5')).toBe('6,400.50');
  expect(money(null)).toBe('—');
});
