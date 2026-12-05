import { BillingCycle, SubscriptionPlan } from '@prisma/client';
import { PLAN_PRICING } from './plan-config';

/**
 * A company's monthly recurring revenue in INR, from list prices: the monthly price, or for yearly billing the yearly
 * plan's per-month price; trials count 0. The one definition used by the subscription dashboard, the Control Center
 * overview and the MRR milestone notifications (docs/platform-admin/metrics.md, "MRR").
 */
export function mrrForCompany(plan: SubscriptionPlan, cycle: BillingCycle | null): number {
  if (plan === SubscriptionPlan.TRIAL) return 0;
  const pricing = PLAN_PRICING[plan === SubscriptionPlan.PLUS ? 'plus' : 'pro'];
  return cycle === BillingCycle.YEARLY ? pricing.yearly.displayPerMonth : pricing.monthly.display;
}
