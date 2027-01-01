import { describe, expect, it } from 'vitest';
import { aiUsageWords, isReadOnlyPlan, longDate, planFacts, readOnlyWords, toAiUsage, type MePlan } from './plan-facts';

const plan = (over: Partial<MePlan> = {}): MePlan => ({ name: 'Growth', priceVersion: '2027', state: 'active', reason: null, validUntil: '2027-03-12T12:00:00Z', ...over });

describe('the plan in words', () => {
  it('names the plan and until when it runs', () => {
    expect(longDate('2027-03-12T12:00:00Z')).toBe('12 March 2027');
    expect(planFacts(plan())).toEqual({ title: 'Plan: Growth', lines: ['Valid until 12 March 2027.'] });
    expect(planFacts(plan({ state: 'trial' })).lines).toEqual(['Free trial until 12 March 2027.']);
    expect(planFacts(plan({ validUntil: null })).lines).toEqual([]);
  });

  it('shows what is used against a limit, and says when there is none', () => {
    const facts = planFacts(plan({ limits: { users: 5, branches: null, products: 500 }, usage: { users: 3, branches: 2, products: 120 } }));
    expect(facts.lines).toEqual(['Valid until 12 March 2027.', 'Users: 3 of 5', 'Branches: 2 (no limit)', 'Products: 120 of 500']);
    expect(planFacts(plan({ usage: { users: 3, branches: 1, products: 1 } })).lines).toEqual(['Valid until 12 March 2027.']);
  });

  it('says why nothing can be saved, without an address or an ask to buy', () => {
    for (const reason of ['TRIAL_ENDED', 'PLAN_ENDED', 'PLAN_SUSPENDED', null] as const) {
      const words = readOnlyWords(reason);
      expect(words).toMatch(/not add or change/);
      expect(words).not.toMatch(/https?:|www\.|\.com|upgrade|subscribe|renew|₹/i);
    }
    expect(isReadOnlyPlan(plan({ state: 'read_only', reason: 'PLAN_ENDED' }))).toBe(true);
    expect(isReadOnlyPlan(plan())).toBe(false);
    expect(isReadOnlyPlan(undefined)).toBe(false);
  });

  it('shows the AI allowance as a share', () => {
    expect(toAiUsage({ percentUsed: 41.6, state: 'ok', resetsAt: '2027-02-01T06:00:00Z' })).toMatchObject({ percentUsed: 42 });
    expect(aiUsageWords(toAiUsage({ percentUsed: 42, state: 'ok', resetsAt: '2027-02-01T06:00:00Z' })!)).toBe('You have used 42% of this month’s AI allowance. It starts again on 1 February 2027.');
    expect(aiUsageWords(toAiUsage({ percentUsed: 100, state: 'reached', resetsAt: '' })!)).toBe('Your AI allowance for this month is used up.');
    expect(toAiUsage({})).toBeNull();
    expect(toAiUsage(null)).toBeNull();
  });
});
