import { BillingCycle, SubscriptionPlan } from '@prisma/client';
import { LEGACY_PRICING_VERSION, RULES_PRICING_VERSION } from './billing-quote';
import { listPriceMrrInr, mrrForCompany, paidMrrPaise, type PaidPaymentRow } from './mrr';
import { PLAN_PRICING } from './plan-config';

describe('mrrForCompany (old list)', () => {
  it('counts trials as 0, monthly at the monthly price and yearly at the per-month yearly price', () => {
    expect(mrrForCompany(SubscriptionPlan.TRIAL, BillingCycle.MONTHLY)).toBe(0);
    expect(mrrForCompany(SubscriptionPlan.PRO, BillingCycle.MONTHLY)).toBe(PLAN_PRICING.pro.monthly.display);
    expect(mrrForCompany(SubscriptionPlan.PRO, null)).toBe(PLAN_PRICING.pro.monthly.display);
    expect(mrrForCompany(SubscriptionPlan.PRO, BillingCycle.YEARLY)).toBe(PLAN_PRICING.pro.yearly.displayPerMonth);
    expect(mrrForCompany(SubscriptionPlan.PLUS, BillingCycle.YEARLY)).toBe(PLAN_PRICING.plus.yearly.displayPerMonth);
  });
});

describe('listPriceMrrInr', () => {
  const base = { plan: SubscriptionPlan.PRO, cycle: BillingCycle.YEARLY, agreedYearlyPaise: null, complimentary: false } as const;

  it('uses the old list for the default catalog and for a shop that never paid', () => {
    expect(listPriceMrrInr({ ...base, pricingVersion: LEGACY_PRICING_VERSION })).toBe(349);
    expect(listPriceMrrInr({ ...base, pricingVersion: null })).toBe(349);
  });

  it('uses the 2027 list for a Starter yearly customer who paid under the new rules (the ₹349 vs ₹2,500 bug)', () => {
    expect(listPriceMrrInr({ ...base, pricingVersion: RULES_PRICING_VERSION })).toBe(2_500);
    expect(listPriceMrrInr({ ...base, plan: SubscriptionPlan.PLUS, pricingVersion: RULES_PRICING_VERSION })).toBe(5_000);
  });

  it('uses the agreed Enterprise price on Growth', () => {
    expect(listPriceMrrInr({ ...base, plan: SubscriptionPlan.PLUS, pricingVersion: RULES_PRICING_VERSION, agreedYearlyPaise: 1_200_000_00 })).toBe(100_000);
  });

  it('counts complimentary and trial shops as 0', () => {
    expect(listPriceMrrInr({ ...base, pricingVersion: RULES_PRICING_VERSION, complimentary: true })).toBe(0);
    expect(listPriceMrrInr({ ...base, plan: SubscriptionPlan.TRIAL, pricingVersion: null })).toBe(0);
  });
});

describe('paidMrrPaise', () => {
  const now = new Date('2027-03-01T00:00:00Z');
  const yearly: PaidPaymentRow = {
    netPaise: 30_000_00,
    amountPaise: 35_400_00, // 18% GST
    taxPaise: 5_400_00,
    creditPaise: 0,
    refundedPaise: 0,
    billingCycle: BillingCycle.YEARLY,
    periodStartsAt: new Date('2027-01-01T00:00:00Z'),
    periodEndsAt: new Date('2028-01-01T00:00:00Z'),
  };

  it('spreads the price before GST over the paid period', () => {
    expect(paidMrrPaise(yearly, now)).toBe(2_500_00);
  });

  it('takes off the refunded share before GST on a partial refund', () => {
    expect(paidMrrPaise({ ...yearly, refundedPaise: 17_700_00 }, now)).toBe(1_250_00);
  });

  it('is 0 after a full refund', () => {
    expect(paidMrrPaise({ ...yearly, refundedPaise: 35_400_00 }, now)).toBe(0);
  });

  it('adds back the upgrade credit and reads old payments without a net figure', () => {
    expect(paidMrrPaise({ ...yearly, netPaise: null, creditPaise: 1_200_00 }, now)).toBe(2_600_00);
  });

  it('is 0 outside the period and null when no period was recorded', () => {
    expect(paidMrrPaise(yearly, new Date('2028-02-01T00:00:00Z'))).toBe(0);
    expect(paidMrrPaise({ ...yearly, periodStartsAt: null, periodEndsAt: null }, now)).toBeNull();
  });
});
