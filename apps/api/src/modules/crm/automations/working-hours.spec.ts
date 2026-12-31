import { STARTING_HOURS } from './automation.schema';
import { nextWorkingMoment } from './working-hours';

const at = (iso: string) => new Date(iso);
const next = (iso: string, holidays: string[] = []) => nextWorkingMoment(at(iso), { ...STARTING_HOURS, holidays }, 'Asia/Kolkata').toISOString();

describe('working hours', () => {
  // 31 December 2026 is a Thursday.
  it('leaves a moment inside working hours as it is', () => {
    expect(next('2026-12-31T10:00:00+05:30')).toBe(at('2026-12-31T10:00:00+05:30').toISOString());
  });
  it('waits for the opening of the same day, or of the next one', () => {
    expect(next('2026-12-31T06:00:00+05:30')).toBe(at('2026-12-31T09:30:00+05:30').toISOString());
    expect(next('2026-12-31T19:00:00+05:30')).toBe(at('2027-01-01T09:30:00+05:30').toISOString());
  });
  it('passes over holidays and days off', () => {
    // Friday is a holiday, Sunday is a day off.
    expect(next('2026-12-31T20:00:00+05:30', ['2027-01-01'])).toBe(at('2027-01-02T09:30:00+05:30').toISOString());
    expect(next('2027-01-02T20:00:00+05:30')).toBe(at('2027-01-04T09:30:00+05:30').toISOString());
  });
});
