import { describe, expect, it } from 'vitest';
import { hasRunningPaidPeriod, planChangeKind } from './plan-change';

const NOW = new Date('2027-03-01T00:00:00Z').getTime();
const future = '2027-09-01T00:00:00Z';
const past = '2027-02-01T00:00:00Z';

describe('what choosing a plan does', () => {
  it('a trial, or a plan that has lapsed, starts the new plan at once', () => {
    expect(planChangeKind({ plan: 'TRIAL', subscriptionEndsAt: null }, 'PRO', NOW)).toBe('new');
    expect(planChangeKind({ plan: 'PRO', subscriptionEndsAt: past }, 'PLUS', NOW)).toBe('new');
    expect(planChangeKind({ plan: 'PRO', subscriptionEndsAt: null }, 'PRO', NOW)).toBe('new');
  });

  it('a running paid plan: the same plan renews, a higher one upgrades, a lower one moves down at renewal', () => {
    expect(planChangeKind({ plan: 'PRO', subscriptionEndsAt: future }, 'PRO', NOW)).toBe('renew');
    expect(planChangeKind({ plan: 'PRO', subscriptionEndsAt: future }, 'PLUS', NOW)).toBe('upgrade');
    expect(planChangeKind({ plan: 'PLUS', subscriptionEndsAt: future }, 'PRO', NOW)).toBe('downgrade');
  });

  it('knows a running paid period', () => {
    expect(hasRunningPaidPeriod({ plan: 'PRO', subscriptionEndsAt: future }, NOW)).toBe(true);
    expect(hasRunningPaidPeriod({ plan: 'PRO', subscriptionEndsAt: past }, NOW)).toBe(false);
    expect(hasRunningPaidPeriod({ plan: 'TRIAL', subscriptionEndsAt: future }, NOW)).toBe(false);
  });
});
