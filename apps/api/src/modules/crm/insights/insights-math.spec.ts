import { checkRisk, forecastSales, median, nextMonth, patterns, regulars, stageCheck, worth, type Month, type Purchase } from './insights-math';

const months = (values: number[]): Month[] => values.map((value, i) => ({ month: `${2025 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`, value }));
const buys = (customerId: string, ...days: number[]): Purchase[] => days.map((day) => ({ customerId, day, value: 100 }));
const many = (count: number, make: (i: number) => Purchase[]) => Array.from({ length: count }, (_, i) => make(i)).flat();

describe('the sales of the next month', () => {
  it('is the level of the last three months, moved by the season of a year ago', () => {
    expect(nextMonth([100, 100, 100])).toBe(100);
    // A year ago this month was half as good again as the three before it.
    const year = [100, 100, 100, 150, ...Array.from({ length: 11 }, () => 200)];
    expect(year.at(-12)).toBe(150);
    expect(nextMonth(year)).toBe(300);
    // One odd month does not run away with it.
    expect(nextMonth([10, 10, 10, 900, ...Array.from({ length: 11 }, () => 100)])).toBe(200);
  });

  it('says how far off it would have been, using only the months before each', () => {
    const steady = forecastSales(months(Array.from({ length: 12 }, () => 500)), '2026-01');
    expect(steady).toMatchObject({ enough: true, value: 500, missed: 0, simpleMissed: 0 });
    const jump = forecastSales(months([100, 100, 100, 100, 100, 100, 100, 100, 100, 1000]), '2025-11');
    // The jump was not known before it came.
    expect(jump).toMatchObject({ enough: true, past: expect.arrayContaining([{ month: '2025-10', said: 100, was: 1000 }]) });
  });

  it('says nothing without enough past, and does not count the time before the first sale', () => {
    expect(forecastSales(months([0, 0, 0, 0, 0, 0, 5, 5, 5, 5]), '2025-11')).toEqual({ enough: false, months: 4 });
    expect(forecastSales(months([0, 0]), '2025-03')).toEqual({ enough: false, months: 0 });
  });
});

describe('customers at risk', () => {
  it('are away for more than twice their own usual time', () => {
    const rows = [...buys('monthly', 0, 30, 60, 90), ...buys('fresh', 0, 30, 60, 90, 120, 150), ...buys('few', 0, 30), ...buys('daily', 147, 148, 149, 150), ...buys('gone', 0, 1, 2, 3)];
    expect(regulars(rows, 155).map((one) => [one.customerId, one.atRisk])).toEqual([['monthly', true], ['fresh', false], ['daily', false], ['gone', true]]);
    expect(regulars(rows, 500).map((one) => one.customerId)).not.toContain('gone');
  });

  it('are checked against who really came back', () => {
    // 30 were away too long 90 days ago, a third of them came back; 30 were not, and all came back.
    const rows = [
      ...many(30, (i) => buys(`away${i}`, 0, 20, 40, 60, ...(i % 3 === 0 ? [250] : []))),
      ...many(30, (i) => buys(`here${i}`, 100, 130, 160, 190, 230)),
    ];
    expect(checkRisk(rows, 290)).toEqual({ enough: true, marked: 30, stayedAway: 67, others: 30, othersStayedAway: 0 });
    expect(checkRisk(buys('one', 0, 1, 2, 3), 290)).toMatchObject({ enough: false });
  });
});

describe('what a customer is worth in a year', () => {
  const today = 1_100;
  // Everybody spends 100 at once and 100 after half a year; the older group did so twice.
  const newer = many(25, (i) => buys(`new${i}`, 500, 680));
  const older = many(25, (i) => buys(`old${i}`, 100, 280, 300));

  it('is what the group of the year before last spent, checked by the group before it', () => {
    // The figures go back far enough that nobody's first day is only the first one seen.
    expect(worth([...newer, ...older], today, -400)).toEqual({ enough: true, people: 25, early: 100, year: 200, check: { said: 300, was: 200 } });
  });

  it('takes nobody as new whose earlier purchases may be out of sight', () => {
    expect(worth(newer, today, 200)).toEqual({ enough: false, people: 0 });
    expect(worth(newer, today, 0)).toMatchObject({ enough: true, check: null });
  });
});

describe('patterns and stages', () => {
  it('counts who came back only among those who had the time to', () => {
    const rows = [...many(20, (i) => buys(`a${i}`, 0, ...(i < 10 ? [60] : []))), ...many(5, (i) => buys(`late${i}`, 390))].map((one) => ({ ...one, category: 'Chairs' }));
    expect(patterns(rows, 400)).toEqual([{ category: 'Chairs', customers: 25, again: 50, usualGap: null }]);
    expect(patterns(rows.slice(0, 5), 400)).toEqual([]);
  });

  it('puts the chance of a stage beside what came of it, once there are enough', () => {
    const stages = [{ key: 'new', name: 'New', chance: 10 }, { key: 'quoted', name: 'Quoted', chance: 40 }];
    expect(stageCheck(stages, [{ stageKey: 'new', closed: 40, won: 10 }, { stageKey: 'quoted', closed: 5, won: 5 }])).toEqual([{ ...stages[0], closed: 40, won: 25 }, { ...stages[1], closed: 5, won: null }]);
  });

  it('finds the middle', () => {
    expect([median([3, 1, 2]), median([1, 2, 3, 4])]).toEqual([2, 2.5]);
  });
});
