import { STARTING_HOURS } from './automation.schema';
import { afterWorkingMinutes, nextWorkingMoment } from './working-hours';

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
  it('counts only the time the company is at work', () => {
    const ends = (iso: string, hours: number, holidays: string[] = []) => afterWorkingMinutes(at(iso), hours * 60, { ...STARTING_HOURS, holidays }, 'Asia/Kolkata').toISOString();
    expect(ends('2026-12-31T10:00:00+05:30', 4)).toBe(at('2026-12-31T14:00:00+05:30').toISOString());
    // Until closing time there is one hour left; the other three are on Saturday, because Friday is a holiday.
    expect(ends('2026-12-31T18:00:00+05:30', 4, ['2027-01-01'])).toBe(at('2027-01-02T12:30:00+05:30').toISOString());
    // Written down on a Sunday: it counts from Monday morning. A whole day ends at closing time, not the next morning.
    expect(ends('2027-01-03T12:00:00+05:30', 9.5)).toBe(at('2027-01-04T19:00:00+05:30').toISOString());
    expect(ends('2027-01-04T09:30:00+05:30', 45)).toBe(at('2027-01-08T16:30:00+05:30').toISOString());
  });
});
