import { allowanceLimit, toAllowanceView } from './user-allowance.service';

const USD = 1_000_000;
const now = new Date('2026-12-05T10:00:00Z');

describe('allowanceLimit', () => {
  it('is the platform default for a person with no company', () => {
    expect(allowanceLimit(5 * USD, [], [])).toEqual({ limitMicros: 5 * USD, baseMicros: 5 * USD, topUpMicros: 0 });
  });

  it("uses a company's own default, and the platform default for a company without one", () => {
    expect(allowanceLimit(5 * USD, [20 * USD], []).limitMicros).toBe(20 * USD);
    expect(allowanceLimit(5 * USD, [null], []).limitMicros).toBe(5 * USD);
  });

  it('takes the highest across the person’s companies', () => {
    expect(allowanceLimit(5 * USD, [20 * USD, 10 * USD], []).baseMicros).toBe(20 * USD);
    // A lower company default holds only when no other company gives more.
    expect(allowanceLimit(5 * USD, [2 * USD], []).baseMicros).toBe(2 * USD);
    expect(allowanceLimit(5 * USD, [2 * USD, null], []).baseMicros).toBe(5 * USD);
    expect(allowanceLimit(5 * USD, [0, 0], []).baseMicros).toBe(0);
  });

  it('adds this month’s top-ups on top of the base', () => {
    expect(allowanceLimit(5 * USD, [null], [5 * USD, 10 * USD])).toEqual({ limitMicros: 20 * USD, baseMicros: 5 * USD, topUpMicros: 15 * USD });
    expect(allowanceLimit(5 * USD, [0], [3 * USD]).limitMicros).toBe(3 * USD);
  });
});

describe('toAllowanceView', () => {
  it('shares spending and held turns against the limit', () => {
    expect(toAllowanceView(2 * USD, 0, 10 * USD, now)).toEqual({ percentUsed: 20, state: 'ok', resetsAt: '2026-12-31T18:30:00.000Z' });
    expect(toAllowanceView(7 * USD, 1 * USD, 10 * USD, now)).toMatchObject({ percentUsed: 80, state: 'near' });
    expect(toAllowanceView(10 * USD, 0, 10 * USD, now)).toMatchObject({ percentUsed: 100, state: 'reached' });
  });

  it('drops after a top-up raises the limit', () => {
    expect(toAllowanceView(5 * USD, 0, 5 * USD, now).state).toBe('reached');
    expect(toAllowanceView(5 * USD, 0, 10 * USD, now)).toMatchObject({ percentUsed: 50, state: 'ok' });
  });

  it('reads a limit of nothing as reached instead of dividing by zero', () => {
    expect(toAllowanceView(0, 0, 0, now)).toMatchObject({ percentUsed: 100, state: 'reached' });
  });
});
