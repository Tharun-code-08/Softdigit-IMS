import { dateWords, periodDates } from './date-words';

describe('periodDates', () => {
  it('gives the dates of a period by its name, over the turn of a year too', () => {
    const on = (today: string) => (period: string) => periodDates(period, today);
    expect(['this month', 'last month', 'last week', 'last quarter', 'november', 'january', 'february'].map(on('2027-01-05'))).toEqual([
      '2027-01-01 to 2027-01-05',
      '2026-12-01 to 2026-12-31',
      '2026-12-28 to 2027-01-03',
      '2026-10-01 to 2026-12-31',
      '2026-11-01 to 2026-11-30',
      '2027-01-01 to 2027-01-05',
      '2026-02-01 to 2026-02-28',
    ]);
  });
  it('gives none for what could mean two things, or is no period', () => {
    expect(['last year', 'this year', 'yesterday', 'Pune', 'toString'].map((period) => periodDates(period, '2027-01-05'))).toEqual([null, null, null, null, null]);
  });
});

describe('dateWords', () => {
  const words = dateWords('2026-12-19'); // a Saturday

  it('works out the days and weeks, Monday to Sunday', () => {
    expect(words).toContain('a Saturday');
    expect(words).toContain('aaj / today / indru = 2026-12-19');
    expect(words).toContain('kal / yesterday = 2026-12-18');
    expect(words).toContain('tomorrow = 2026-12-20');
    expect(words).toContain('parso = 2026-12-17');
    expect(words).toContain('this week = 2026-12-14 to 2026-12-19');
    expect(words).toContain('last week = 2026-12-07 to 2026-12-13');
    expect(words).toContain('last 7 days = 2026-12-13 to 2026-12-19');
  });

  it('works out the months, the quarter and the April-to-March financial year', () => {
    expect(words).toContain('this month = 2026-12-01 to 2026-12-19');
    expect(words).toContain('last month = 2026-11-01 to 2026-11-30');
    expect(words).toContain('this quarter = 2026-10-01 to 2026-12-19');
    expect(words).toContain('last quarter = 2026-07-01 to 2026-09-30');
    expect(words).toContain('this financial year (April to March) = 2026-04-01 to 2026-12-19');
    expect(words).toContain('last financial year = 2025-04-01 to 2026-03-31');
    expect(words).toContain('november = 2026-11-01 to 2026-11-30');
  });

  it('crosses a year end: January looks back to December and to last year\'s quarter and financial year', () => {
    const jan = dateWords('2027-01-05'); // a Tuesday
    expect(jan).toContain('last month = 2026-12-01 to 2026-12-31');
    expect(jan).toContain('last quarter = 2026-10-01 to 2026-12-31');
    expect(jan).toContain('this financial year (April to March) = 2026-04-01 to 2027-01-05');
    expect(jan).toContain('this week = 2027-01-04 to 2027-01-05');
    expect(jan).toContain('last week = 2026-12-28 to 2027-01-03');
    expect(jan).toContain('november = 2026-11-01 to 2026-11-30');
  });

  it('puts a month that has not come yet in the year before (february asked in January)', () => {
    expect(dateWords('2027-01-05')).not.toContain('november = 2027');
    expect(dateWords('2026-03-10')).toContain('november = 2025-11-01 to 2025-11-30');
  });

  it('January of the financial year: April to March starts in the year before', () => {
    expect(dateWords('2026-02-10')).toContain('this financial year (April to March) = 2025-04-01 to 2026-02-10');
  });
});
