import { BillingCycle, SubscriptionPlan } from '@prisma/client';
import { mrrForCompany } from './mrr';
import { PLAN_PRICING } from './plan-config';

describe('mrrForCompany', () => {
  it('counts trials as 0, monthly at the monthly price and yearly at the per-month yearly price', () => {
    expect(mrrForCompany(SubscriptionPlan.TRIAL, BillingCycle.MONTHLY)).toBe(0);
    expect(mrrForCompany(SubscriptionPlan.PRO, BillingCycle.MONTHLY)).toBe(PLAN_PRICING.pro.monthly.display);
    expect(mrrForCompany(SubscriptionPlan.PRO, null)).toBe(PLAN_PRICING.pro.monthly.display);
    expect(mrrForCompany(SubscriptionPlan.PRO, BillingCycle.YEARLY)).toBe(PLAN_PRICING.pro.yearly.displayPerMonth);
    expect(mrrForCompany(SubscriptionPlan.PLUS, BillingCycle.YEARLY)).toBe(PLAN_PRICING.plus.yearly.displayPerMonth);
  });
});
