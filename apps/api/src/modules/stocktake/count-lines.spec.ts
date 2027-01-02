import { StockCountStatus } from '@prisma/client';
import { countedAt, isFresh, isLate, lineProblem, type CountedLine } from './count-lines';

const now = new Date('2027-01-02T12:00:00.000Z');
const ago = (seconds: number) => new Date(now.getTime() - seconds * 1000);
const DAY = 86_400;

describe('a counted number that arrives', () => {
  const line = (more: Partial<CountedLine> = {}): CountedLine => ({ itemId: 'i', countedQty: 24, ...more });
  const counting = { status: StockCountStatus.COUNTING, rejectedAt: null, isRecount: false };
  const problem = (given: CountedLine, count: Parameters<typeof lineProblem>[2] = counting, item: Parameters<typeof lineProblem>[1] = { recountRequired: false }) => lineProblem(given, item, count, now)?.end ?? null;

  it('was counted so many seconds ago, and never before the count was made', () => {
    const count = { createdAt: ago(3600) };
    expect(countedAt(line(), count, now)).toEqual(now);
    expect(countedAt(line({ secondsAgo: 600 }), count, now)).toEqual(ago(600));
    expect(countedAt(line({ secondsAgo: 3 * DAY }), count, now)).toEqual(ago(3600));
  });

  it('is of now for a minute, and late after ten', () => {
    expect([0, 59, 60].map((secondsAgo) => isFresh(line({ secondsAgo })))).toEqual([true, true, false]);
    expect([600, 601].map((secondsAgo) => isLate(line({ secondsAgo })))).toEqual([false, true]);
    expect([isFresh(line()), isLate(line())]).toEqual([true, false]);
  });

  it('is taken for seven days', () => {
    expect(problem(line({ secondsAgo: 7 * DAY }))).toBeNull();
    expect(problem(line({ secondsAgo: 8 * DAY }))).toBe('again');
  });

  it('must have been counted after the count was sent back, and only on the lines sent back', () => {
    const sentBack = { status: StockCountStatus.REJECTED, rejectedAt: ago(1800), isRecount: true };
    expect(problem(line({ secondsAgo: 600 }), sentBack, { recountRequired: true })).toBeNull();
    expect(problem(line({ secondsAgo: 3600 }), sentBack, { recountRequired: true })).toBe('again');
    expect(problem(line(), sentBack)).toBe('refused');
    // The whole count was sent back: every line may change.
    expect(problem(line({ secondsAgo: 600 }), { ...sentBack, isRecount: false })).toBeNull();
    expect(problem(line({ secondsAgo: 3600 }), { ...sentBack, isRecount: false })).toBe('again');
  });

  it('is refused with more than four decimals, and a line that says nothing too', () => {
    expect(problem(line({ countedQty: 1.2345 }))).toBeNull();
    expect(problem(line({ countedQty: 1.23456 }))).toBe('refused');
    expect(problem({ itemId: 'i', secondsAgo: 5 })).toBe('refused');
  });

  it('lets a note through at any age, and tells of a line that is gone', () => {
    expect(problem({ itemId: 'i', notes: 'behind the rack', secondsAgo: 30 * DAY })).toBeNull();
    expect(lineProblem(line(), undefined, counting, now)?.end).toBe('gone');
  });
});
