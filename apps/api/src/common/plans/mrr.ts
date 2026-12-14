import { BillingCycle, SubscriptionPlan } from '@prisma/client';
import { LEGACY_PRICING_VERSION } from './billing-quote';
import { PLAN_PRICING, PLAN_PRICING_2027 } from './plan-config';

/**
 * A company's monthly recurring revenue in INR, from the OLD list prices: the monthly price, or for yearly billing the
 * yearly plan's per-month price; trials count 0. Kept for callers that only have a plan and a cycle. The Control
 * Center now reports `listPriceMrrInr` (below) beside the money actually paid; this stays as the legacy price table.
 */
export function mrrForCompany(plan: SubscriptionPlan, cycle: BillingCycle | null): number {
  if (plan === SubscriptionPlan.TRIAL) return 0;
  const pricing = PLAN_PRICING[plan === SubscriptionPlan.PLUS ? 'plus' : 'pro'];
  return cycle === BillingCycle.YEARLY ? pricing.yearly.displayPerMonth : pricing.monthly.display;
}

export interface ListPriceInput {
  plan: SubscriptionPlan;
  cycle: BillingCycle | null;
  /** pricingVersion of the shop's latest paid payment; null when it has never paid. */
  pricingVersion: string | null;
  /** Enterprise: the agreed yearly price before GST, in paise. */
  agreedYearlyPaise: number | null;
  complimentary: boolean;
}

/**
 * Monthly list price in INR for one shop, before GST. 0 for trials and complimentary shops. An agreed Enterprise price
 * wins (yearly paise / 12). Otherwise the price list the shop last paid under decides: the default catalog
 * (catalog-2026-01-tax-zero) is the old list; anything newer is the 2027 list (yearly only, so the per-month figure).
 */
export function listPriceMrrInr(input: ListPriceInput): number {
  if (input.complimentary || input.plan === SubscriptionPlan.TRIAL) return 0;
  if (input.plan === SubscriptionPlan.PLUS && input.agreedYearlyPaise && input.agreedYearlyPaise > 0) {
    return Math.round(input.agreedYearlyPaise / 12 / 100);
  }
  const version = input.pricingVersion ?? LEGACY_PRICING_VERSION;
  if (version === LEGACY_PRICING_VERSION) return mrrForCompany(input.plan, input.cycle);
  return PLAN_PRICING_2027[input.plan === SubscriptionPlan.PLUS ? 'plus' : 'pro'].displayPerMonth;
}

export interface PaidPaymentRow {
  netPaise: number | null;
  amountPaise: number;
  taxPaise: number;
  creditPaise: number;
  refundedPaise: number;
  billingCycle: BillingCycle;
  periodStartsAt: Date | null;
  periodEndsAt: Date | null;
}

/**
 * Paise per month one paid payment contributes at `now`: its price before GST (before upgrade credit), spread over the
 * billing cycle, minus the refunded share. 0 when the period is not running, and null when periods were never recorded
 * (the caller counts those shops as "not counted" instead of guessing). The SQL in platform-billing.service.ts does the
 * same sum across all shops; this is the single-payment definition the tests pin.
 */
export function paidMrrPaise(p: PaidPaymentRow, now: Date): number | null {
  if (!p.periodStartsAt || !p.periodEndsAt) return null;
  if (!(p.periodStartsAt <= now && p.periodEndsAt > now)) return 0;
  const net = p.netPaise ?? p.amountPaise - p.taxPaise;
  const refundedNet = p.amountPaise > 0 ? (p.refundedPaise * net) / p.amountPaise : 0;
  const monthly = (net + p.creditPaise - refundedNet) / (p.billingCycle === BillingCycle.YEARLY ? 12 : 1);
  return Math.max(0, monthly);
}
