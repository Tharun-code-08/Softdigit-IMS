import { SubscriptionPlan } from '@prisma/client';
import { PLAN_LIMITS } from './plan-config';
import { limitsFor } from './plan-override';

const none = { maxUsers: null, maxShops: null, maxSkus: null, maxIntegrations: null };

describe('limitsFor', () => {
  it('is the plan\'s own limits with no override, on every plan', () => {
    for (const plan of Object.values(SubscriptionPlan)) expect(limitsFor(plan)).toEqual(PLAN_LIMITS[plan]);
    expect(limitsFor(SubscriptionPlan.PLUS, null)).toEqual(PLAN_LIMITS.PLUS);
  });

  it('takes an Enterprise number where one is set and the plan\'s where it is not', () => {
    const limits = limitsFor(SubscriptionPlan.PLUS, { ...none, maxUsers: 25, maxSkus: 250_000 });
    expect(limits).toEqual({ ...PLAN_LIMITS.PLUS, maxUsers: 25, maxSkus: 250_000 });
  });

  it('can lower a limit as well as raise it, and an integration limit of 0 is a real limit', () => {
    expect(limitsFor(SubscriptionPlan.PLUS, { ...none, maxUsers: 2, maxIntegrations: 0 })).toMatchObject({ maxUsers: 2, maxIntegrations: 0 });
  });

  it('applies on the Growth plan only: a lower plan or a trial never keeps the Enterprise numbers', () => {
    const big = { maxUsers: 500, maxShops: 500, maxSkus: 5_000_000, maxIntegrations: 50 };
    expect(limitsFor(SubscriptionPlan.PRO, big)).toEqual(PLAN_LIMITS.PRO);
    expect(limitsFor(SubscriptionPlan.TRIAL, big)).toEqual(PLAN_LIMITS.TRIAL);
  });
});
