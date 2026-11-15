import { RecurringFrequency } from '@prisma/client';
import { datesDue, MAX_DATES_PER_RUN, nextOccurrence, occurrence, occurrenceOnOrAfter, upcoming, type Schedule } from './recurring-dates';

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const iso = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : null);
const s = (frequency: RecurringFrequency, start: string, more: Partial<Schedule> = {}): Schedule => ({ frequency, startDate: d(start), ...more });

describe('recurring journal dates', () => {
  it('keeps the day of the month, or the last day of a shorter month', () => {
    const monthly = s(RecurringFrequency.MONTHLY, '2026-01-31');
    expect([0, 1, 2, 3, 13].map((n) => iso(occurrence(monthly, n)))).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2027-02-28']);
    expect(iso(occurrence(s(RecurringFrequency.MONTHLY, '2027-12-31'), 2))).toBe('2028-02-29');
  });

  it('can always fall on the last day of the month', () => {
    const lastDay = s(RecurringFrequency.MONTHLY, '2026-04-10', { repeatOnLastDay: true });
    expect([0, 1, 2].map((n) => iso(occurrence(lastDay, n)))).toEqual(['2026-04-30', '2026-05-31', '2026-06-30']);
    expect([0, 1, 2, 3].map((n) => iso(occurrence(s(RecurringFrequency.QUARTERLY, '2026-01-31'), n)))).toEqual(['2026-01-31', '2026-04-30', '2026-07-31', '2026-10-31']);
  });

  it('steps by days, weeks, half-years and years', () => {
    expect(iso(occurrence(s(RecurringFrequency.DAILY, '2026-12-30'), 3))).toBe('2027-01-02');
    expect(iso(occurrence(s(RecurringFrequency.WEEKLY, '2026-11-16'), 2))).toBe('2026-11-30');
    expect(iso(occurrence(s(RecurringFrequency.HALF_YEARLY, '2026-08-31'), 1))).toBe('2027-02-28');
    expect(iso(occurrence(s(RecurringFrequency.YEARLY, '2028-02-29'), 1))).toBe('2029-02-28');
  });

  it('finds the next date after one, and stops at the end date', () => {
    const monthly = s(RecurringFrequency.MONTHLY, '2026-04-01', { endDate: d('2026-07-15') });
    expect(iso(nextOccurrence(monthly, null))).toBe('2026-04-01');
    expect(iso(nextOccurrence(monthly, d('2026-04-01')))).toBe('2026-05-01');
    expect(iso(nextOccurrence(monthly, d('2026-05-20')))).toBe('2026-06-01');
    expect(iso(nextOccurrence(monthly, d('2026-07-01')))).toBeNull();
    // A date before the start: the start.
    expect(iso(nextOccurrence(monthly, d('2025-01-01')))).toBe('2026-04-01');
    expect(iso(occurrenceOnOrAfter(monthly, d('2026-06-01')))).toBe('2026-06-01');
    expect(iso(occurrenceOnOrAfter(s(RecurringFrequency.WEEKLY, '2026-11-02'), d('2026-11-17')))).toBe('2026-11-23');
  });

  it('lists what is due up to a day, within the end date and a cap', () => {
    const monthly = s(RecurringFrequency.MONTHLY, '2026-08-31', { endDate: d('2026-12-31') });
    expect(datesDue(monthly, d('2026-08-31'), d('2026-11-16')).map(iso)).toEqual(['2026-08-31', '2026-09-30', '2026-10-31']);
    expect(datesDue(monthly, d('2026-08-31'), d('2027-06-30')).map(iso)).toEqual(['2026-08-31', '2026-09-30', '2026-10-31', '2026-11-30', '2026-12-31']);
    expect(datesDue(monthly, d('2026-12-31'), d('2026-12-30'))).toEqual([]);
    const daily = s(RecurringFrequency.DAILY, '2024-01-01');
    expect(datesDue(daily, d('2024-01-01'), d('2026-11-16'))).toHaveLength(MAX_DATES_PER_RUN);
    expect(upcoming(monthly, d('2026-10-31'), 3).map(iso)).toEqual(['2026-10-31', '2026-11-30', '2026-12-31']);
  });
});
