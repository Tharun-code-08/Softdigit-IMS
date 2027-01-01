import { NOTHING, NO_TARGET, addReached, expectedWithin, figures, firstOf, together } from './target-math';

describe('what was reached, beside the target', () => {
  const line = (userId: string, wonValue: number, target: number | null) => ({ userId, reached: { ...NOTHING, wonValue, dealsWon: 1, open: 0.2 }, target: { ...NO_TARGET, wonValue: target } });

  it('adds a team up from its people, and money exactly', () => {
    expect(together([line('a', 0.1, 100), line('b', 0.2, 50)])).toMatchObject({ wonValue: { now: 0.3, target: 150 }, dealsWon: { now: 2, target: null }, forecast: 0.7 });
  });

  it('knows a target of nobody from a target of zero', () => {
    expect(together([line('a', 5, null), line('b', 5, null)]).wonValue).toEqual({ now: 10, target: null });
    expect(together([line('a', 5, null), line('b', 5, 20)]).wonValue).toEqual({ now: 10, target: 20 });
    expect(together([]).wonValue).toEqual({ now: 0, target: null });
  });

  it('puts the calls of today beside the goal of a day, not of the month', () => {
    expect(figures({ reached: addReached(NOTHING, { calls: 40, callsToday: 12 }), target: { ...NO_TARGET, calls: 600, callsADay: 30 } })).toMatchObject({ calls: { now: 40, target: 600 }, callsToday: { now: 12, target: 30 } });
  });

  it('counts late deals for the month that is running, and none for a month that is over', () => {
    const day = (text: string) => new Date(text);
    expect(expectedWithin('2026-12-01', '2026-12-20', '2026-12-15')).toEqual({ lt: day('2027-01-01') });
    expect(expectedWithin('2027-02-01', '2027-02-28', '2026-12-15')).toEqual({ gte: day('2027-02-01'), lt: day('2027-03-01') });
    expect(expectedWithin('2026-10-01', '2026-12-15', '2026-12-15')).toEqual({ lt: day('2027-01-01') });
    expect(expectedWithin('2026-11-01', '2026-11-30', '2026-12-15')).toBeNull();
  });

  it('finds the first of a month, across a new year', () => {
    expect([firstOf('2026-12'), firstOf('2026-12-31', 1), firstOf('2027-01', -1)]).toEqual(['2026-12-01', '2027-01-01', '2026-12-01']);
  });
});
