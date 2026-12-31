import { describe, expect, it } from 'vitest';
import { PLANS_ON_WEBSITE, planRefusalMessage, READ_ONLY_MESSAGE } from './plan-wording';

const refusal = (code: string, message: string) => ({ success: false, error: { code, message } });

describe('planRefusalMessage', () => {
  it('keeps what was refused and drops the ask to upgrade or subscribe', () => {
    expect(planRefusalMessage(refusal('PLAN_FEATURE_REQUIRED', 'Reports requires the Growth plan. Upgrade from Settings → Upgrade.'))).toBe(
      `Reports requires the Growth plan. ${PLANS_ON_WEBSITE}`,
    );
    expect(planRefusalMessage(refusal('PLAN_LIMIT_REACHED', 'The trial allows up to 50 products. Subscribe to add more.'))).toBe(
      `The trial allows up to 50 products. ${PLANS_ON_WEBSITE}`,
    );
  });

  it('keeps a first sentence that only speaks of payments', () => {
    expect(planRefusalMessage(refusal('PLAN_FEATURE_REQUIRED', 'Payments requires the Starter plan. Upgrade to use it.'))).toBe(`Payments requires the Starter plan. ${PLANS_ON_WEBSITE}`);
  });

  it('says it its own way when the server’s first sentence already asks for money', () => {
    expect(planRefusalMessage({ code: 'PLAN_LIMIT_REACHED', message: 'Upgrade to add more.' })).toBe(`Your plan’s limit is reached. ${PLANS_ON_WEBSITE}`);
    expect(planRefusalMessage({ code: 'PLAN_FEATURE_REQUIRED' })).toBe(`This is not in your workspace’s plan. ${PLANS_ON_WEBSITE}`);
  });

  it('has its own words for a plan that has ended', () => {
    expect(planRefusalMessage(refusal('SUBSCRIPTION_READ_ONLY', 'Renew to go on.'))).toBe(READ_ONLY_MESSAGE);
  });

  it('leaves other errors to their own words', () => {
    expect(planRefusalMessage(refusal('VALIDATION_FAILED', 'Name is required.'))).toBeUndefined();
    expect(planRefusalMessage(undefined)).toBeUndefined();
    expect(planRefusalMessage('Bad gateway')).toBeUndefined();
  });

  it('never carries a web address', () => {
    for (const text of [PLANS_ON_WEBSITE, READ_ONLY_MESSAGE]) expect(text).not.toMatch(/https?:|www\.|\.com/);
  });
});
