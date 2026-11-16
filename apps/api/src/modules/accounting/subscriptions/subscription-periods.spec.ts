import { RecurringFrequency } from '@prisma/client';
import { firstStart, isDue, periodFrom, periodLabel, periodsDue, startAfter, startOnOrAfter, type SubscriptionTerms } from './subscription-periods';

const d = (value: string) => new Date(`${value}T00:00:00.000Z`);
const iso = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : null);
const terms = (over: Partial<SubscriptionTerms> = {}): SubscriptionTerms => ({ frequency: RecurringFrequency.MONTHLY, startDate: d('2026-08-15'), endDate: null, billInAdvance: true, ...over });

describe('subscription periods', () => {
  it('runs each period up to the day before the next one starts', () => {
    expect(periodFrom(terms(), d('2026-08-15'))).toEqual({ start: d('2026-08-15'), end: d('2026-09-14') });
    expect(periodFrom(terms({ frequency: RecurringFrequency.QUARTERLY, startDate: d('2026-04-01') }), d('2026-07-01'))).toEqual({ start: d('2026-07-01'), end: d('2026-09-30') });
    expect(periodFrom(terms({ frequency: RecurringFrequency.YEARLY, startDate: d('2026-04-01') }), d('2026-04-01')).end).toEqual(d('2027-03-31'));
    expect(periodFrom(terms({ frequency: RecurringFrequency.WEEKLY, startDate: d('2026-11-02') }), d('2026-11-09')).end).toEqual(d('2026-11-15'));
    expect(periodFrom(terms({ frequency: RecurringFrequency.DAILY, startDate: d('2026-11-02') }), d('2026-11-05'))).toEqual({ start: d('2026-11-05'), end: d('2026-11-05') });
  });

  it('keeps the day of the month through short months', () => {
    const t = terms({ startDate: d('2026-01-31') });
    expect(iso(startAfter(t, d('2026-01-31')))).toBe('2026-02-28');
    expect(iso(startAfter(t, d('2026-02-28')))).toBe('2026-03-31');
    expect(periodFrom(t, d('2026-02-28'))).toEqual({ start: d('2026-02-28'), end: d('2026-03-30') });
  });

  it('starts no period after the end date', () => {
    const t = terms({ endDate: d('2026-10-15') });
    expect(iso(startAfter(t, d('2026-09-15')))).toBe('2026-10-15');
    expect(startAfter(t, d('2026-10-15'))).toBeNull();
    expect(firstStart(terms({ endDate: d('2026-08-14') }))).toBeNull();
    expect(iso(firstStart(t))).toBe('2026-08-15');
  });

  it('is due when it starts if billed in advance, the day after it ends if in arrears', () => {
    const period = { start: d('2026-11-01'), end: d('2026-11-30') };
    expect(isDue(terms(), period, d('2026-10-31'))).toBe(false);
    expect(isDue(terms(), period, d('2026-11-01'))).toBe(true);
    expect(isDue(terms({ billInAdvance: false }), period, d('2026-11-30'))).toBe(false);
    expect(isDue(terms({ billInAdvance: false }), period, d('2026-12-01'))).toBe(true);
  });

  it('lists the periods due, oldest first, and where the subscription stands afterwards', () => {
    const advance = periodsDue(terms(), d('2026-08-15'), d('2026-11-16'));
    expect(advance.periods.map((p) => iso(p.start))).toEqual(['2026-08-15', '2026-09-15', '2026-10-15', '2026-11-15']);
    expect(iso(advance.next)).toBe('2026-12-15');
    expect(advance.more).toBe(false);

    const arrears = periodsDue(terms({ billInAdvance: false }), d('2026-08-15'), d('2026-11-16'));
    expect(arrears.periods.map((p) => iso(p.end))).toEqual(['2026-09-14', '2026-10-14', '2026-11-14']);
    expect(iso(arrears.next)).toBe('2026-11-15');
  });

  it('has nothing due before the first period, and nothing left after the last', () => {
    expect(periodsDue(terms(), d('2026-08-15'), d('2026-08-14'))).toEqual({ periods: [], next: d('2026-08-15'), more: false });
    const ended = periodsDue(terms({ endDate: d('2026-09-30') }), d('2026-08-15'), d('2026-11-16'));
    expect(ended.periods).toHaveLength(2);
    expect(ended.next).toBeNull();
  });

  it('stops at the limit for one run and says more are due', () => {
    const daily = periodsDue(terms({ frequency: RecurringFrequency.DAILY, startDate: d('2026-11-01') }), d('2026-11-01'), d('2026-11-16'), 5);
    expect(daily.periods).toHaveLength(5);
    expect(iso(daily.next)).toBe('2026-11-06');
    expect(daily.more).toBe(true);
  });

  it('resumes from the first period starting on or after a day', () => {
    expect(iso(startOnOrAfter(terms(), d('2026-11-16')))).toBe('2026-12-15');
    expect(iso(startOnOrAfter(terms(), d('2026-11-15')))).toBe('2026-11-15');
    expect(iso(startOnOrAfter(terms(), d('2026-07-01')))).toBe('2026-08-15');
    expect(startOnOrAfter(terms({ endDate: d('2026-11-30') }), d('2026-11-16'))).toBeNull();
  });

  it('names a period for the invoice line', () => {
    expect(periodLabel({ start: d('2026-12-01'), end: d('2026-12-31') })).toBe('1 Dec 2026 to 31 Dec 2026');
    expect(periodLabel({ start: d('2026-12-05'), end: d('2026-12-05') })).toBe('5 Dec 2026');
  });
});
