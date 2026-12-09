import { BillingCycle, SubscriptionPlan, SubscriptionStatus, type Prisma } from '@prisma/client';
import { subscriptionEndDate, subscriptionPlanTier } from './plan-config';

/**
 * The money and date rules of a subscription order, with no database access. The services work out an order once
 * (quoteOrder) and activate it once (applyPaidPeriod); both call these functions, so a rule lives in one place.
 */

/** Razorpay will not take an order below ₹1, so a coupon or an upgrade credit never brings the price under it. */
export const MIN_ORDER_PAISE = 100;

/** Pricing version stamped on orders made before the pricing switch: every price is final, no tax is added. */
export const LEGACY_PRICING_VERSION = 'catalog-2026-01-tax-zero';
/** Pricing version stamped on orders made under the new rules (credit, GST, bonus months, plan changes). */
export const RULES_PRICING_VERSION = 'rules-2027-v1';

/** legacy: today's rules. now: starts at once (an upgrade). at_renewal: starts when the current paid period ends. */
export type ChangeMode = 'legacy' | 'now' | 'at_renewal';

/**
 * GST on a price, in paise. The CGST and the SGST are each half of the rate and each rounded to the paisa, so the tax
 * is always the sum of two equal halves; an inter-state supply shows that same total as IGST, so the amount charged
 * never depends on the buyer's state.
 */
export function gstOnNet(netPaise: number, percent: number): number {
  if (!(percent > 0) || !(netPaise > 0)) return 0;
  return Math.round((netPaise * percent) / 200) * 2;
}

export type GstSplit = { taxPaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number };

/** CGST + SGST for a supply inside the seller's state, IGST for any other. */
export function splitGst(taxPaise: number, intraState: boolean): GstSplit {
  if (!(taxPaise > 0)) return { taxPaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0 };
  if (!intraState) return { taxPaise, cgstPaise: 0, sgstPaise: 0, igstPaise: taxPaise };
  const cgstPaise = Math.floor(taxPaise / 2);
  return { taxPaise, cgstPaise, sgstPaise: taxPaise - cgstPaise, igstPaise: 0 };
}

/** The supply is inside the seller's state when the states are equal, and when either one is not known. */
export function isIntraStateSupply(sellerState: string | null | undefined, buyerState: string | null | undefined): boolean {
  return !sellerState || !buyerState || sellerState === buyerState;
}

/**
 * The unused part of what was paid for the current period, in paise: the price before GST × days left ÷ days in the
 * period. A period with bonus months is longer, so each day is worth less. Never more than was paid.
 */
export function upgradeCreditPaise(args: { paidNetPaise: number; periodStartsAt: Date; periodEndsAt: Date; now: Date }): number {
  const total = args.periodEndsAt.getTime() - args.periodStartsAt.getTime();
  const left = args.periodEndsAt.getTime() - Math.max(args.now.getTime(), args.periodStartsAt.getTime());
  if (!(total > 0) || !(left > 0) || !(args.paidNetPaise > 0)) return 0;
  // BigInt: paise × milliseconds overflows the exact range of a double.
  const credit = Number((BigInt(args.paidNetPaise) * BigInt(Math.min(left, total))) / BigInt(total));
  return Math.min(args.paidNetPaise, credit);
}

export type OrderTotals = { netPaise: number; creditPaise: number; taxPaise: number; totalPaise: number };

/**
 * The price before GST, the credit that was really applied, the GST, and the total charged. The price never falls
 * under MIN_ORDER_PAISE (or under the price itself when that is lower), as with a coupon.
 */
export function orderTotals(args: { afterDiscountPaise: number; creditPaise: number; gstPercent: number }): OrderTotals {
  const floor = Math.min(args.afterDiscountPaise, MIN_ORDER_PAISE);
  const netPaise = Math.max(floor, args.afterDiscountPaise - Math.max(0, args.creditPaise));
  const taxPaise = gstOnNet(netPaise, args.gstPercent);
  return { netPaise, creditPaise: args.afterDiscountPaise - netPaise, taxPaise, totalPaise: netPaise + taxPaise };
}

export function cycleMonths(cycle: BillingCycle): number {
  return cycle === BillingCycle.YEARLY ? 12 : 1;
}

/** Adds calendar months, keeping the day of the month or the last day of a shorter month (31 Jan + 1 month = 28/29 Feb). */
export function addMonthsClamped(from: Date, months: number): Date {
  const result = new Date(from);
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
}

export type PaidPeriod = {
  startsAt: Date;
  endsAt: Date;
  /** The plan starts later than now, so the workspace stays on its current plan until startsAt. */
  deferred: boolean;
};

type CurrentSubscription = {
  plan: SubscriptionPlan | null | undefined;
  endsAt: Date | null | undefined;
};

function hasRunningPaidPeriod(current: CurrentSubscription, now: Date): boolean {
  return Boolean(current.plan && current.plan !== SubscriptionPlan.TRIAL && current.endsAt && current.endsAt > now);
}

/**
 * The period a payment buys.
 * - legacy: renewing the plan before it lapses adds the period after the time already paid for; any other plan, or a
 *   lapsed one, starts now (today's rule).
 * - now: starts now.
 * - at_renewal: starts when the running paid period ends, on the same plan (the paid time is extended) or another
 *   (deferred: the plan switches then). With no running paid period it starts now.
 * Bonus months lengthen the period at no charge.
 */
export function resolvePaidPeriod(args: {
  now: Date;
  mode: ChangeMode;
  current: CurrentSubscription;
  plan: SubscriptionPlan;
  cycle: BillingCycle;
  bonusMonths: number;
}): PaidPeriod {
  const { now, mode, current, plan, cycle } = args;
  const bonus = Math.max(0, args.bonusMonths);
  let startsAt = now;
  let deferred = false;
  if (mode === 'legacy') {
    if (current.plan === plan && current.endsAt && current.endsAt > now) startsAt = current.endsAt;
  } else if (mode === 'at_renewal' && hasRunningPaidPeriod(current, now)) {
    startsAt = current.endsAt as Date;
    deferred = current.plan !== plan;
  }
  const base = mode === 'legacy' ? subscriptionEndDate(plan, cycle, startsAt) : addMonthsClamped(startsAt, cycleMonths(cycle));
  return { startsAt, endsAt: bonus > 0 ? addMonthsClamped(base, bonus) : base, deferred };
}

/** The company columns a paid period sets. A deferred period leaves the plan alone and records the switch. */
export function companyPeriodData(period: PaidPeriod, plan: SubscriptionPlan, cycle: BillingCycle): Prisma.CompanyUncheckedUpdateInput {
  const common = { subscriptionStatus: SubscriptionStatus.ACTIVE, complimentary: false, trialEndsAt: null, subscriptionEndsAt: period.endsAt };
  if (period.deferred) {
    return { ...common, pendingPlan: plan, pendingBillingCycle: cycle, planSwitchAt: period.startsAt };
  }
  return { ...common, subscriptionPlan: plan, billingCycle: cycle, pendingPlan: null, pendingBillingCycle: null, planSwitchAt: null };
}

export type ChangeModeDecision = { mode: ChangeMode } | { error: string };

/**
 * How an order changes the subscription under the new rules. A workspace with no running paid period (a trial, or a
 * lapsed plan) starts now. A higher plan starts now with a credit, unless the customer asks for it at renewal; the
 * same plan renews after the current period; a lower plan starts only at renewal. One scheduled change at a time.
 */
export function chooseChangeMode(args: {
  newRules: boolean;
  now: Date;
  current: { plan: SubscriptionPlan; endsAt: Date | null; pendingPlan: SubscriptionPlan | null };
  targetPlan: SubscriptionPlan;
  requested?: 'now' | 'at_renewal' | null;
}): ChangeModeDecision {
  if (!args.newRules) return { mode: 'legacy' };
  if (args.current.pendingPlan) {
    return { error: 'A plan change is already scheduled for the end of your current period. Contact support to change it.' };
  }
  if (!hasRunningPaidPeriod({ plan: args.current.plan, endsAt: args.current.endsAt }, args.now)) return { mode: 'now' };
  const target = subscriptionPlanTier(args.targetPlan);
  const have = subscriptionPlanTier(args.current.plan);
  if (target > have) return { mode: args.requested ?? 'now' };
  if (target === have) return { mode: 'at_renewal' };
  if (args.requested === 'now') return { error: 'A lower plan starts when your current period ends.' };
  return { mode: 'at_renewal' };
}

/** What a workspace uses today against what a plan allows (null = no cap). */
export type PlanUsage = { users: number; warehouses: number; skus: number; integrations: number };
export type PlanCaps = { maxUsers: number | null; maxWarehouses: number | null; maxSkus: number | null; maxIntegrations: number | null };

/** The limits a workspace is over on a plan, in words, for the "does it fit" check before a downgrade. */
export function usageOverLimits(usage: PlanUsage, caps: PlanCaps): string[] {
  const over: string[] = [];
  const check = (used: number, max: number | null, singular: string, plural: string) => {
    if (max !== null && used > max) over.push(`${used} ${used === 1 ? singular : plural} (allows ${max})`);
  };
  check(usage.users, caps.maxUsers, 'user', 'users');
  check(usage.warehouses, caps.maxWarehouses, 'shop', 'shops');
  check(usage.skus, caps.maxSkus, 'SKU', 'SKUs');
  check(usage.integrations, caps.maxIntegrations, 'integration', 'integrations');
  return over;
}
