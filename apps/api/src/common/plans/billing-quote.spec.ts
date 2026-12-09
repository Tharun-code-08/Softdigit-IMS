import { BillingCycle, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import {
  addMonthsClamped,
  chooseChangeMode,
  companyPeriodData,
  gstOnNet,
  isIntraStateSupply,
  MIN_ORDER_PAISE,
  orderTotals,
  resolvePaidPeriod,
  splitGst,
  upgradeCreditPaise,
  usageOverLimits,
} from './billing-quote';
import { subscriptionEndDate } from './plan-config';

const NOW = new Date('2027-03-10T06:00:00.000Z');
const days = (n: number) => new Date(NOW.getTime() + n * 86_400_000);

describe('GST', () => {
  it('adds 18% to the Starter and Growth prices', () => {
    expect(gstOnNet(3_000_000, 18)).toBe(540_000);
    expect(gstOnNet(6_000_000, 18)).toBe(1_080_000);
    expect(3_000_000 + gstOnNet(3_000_000, 18)).toBe(3_540_000);
  });

  it('is zero when no rate is set or nothing is charged', () => {
    expect(gstOnNet(3_000_000, 0)).toBe(0);
    expect(gstOnNet(0, 18)).toBe(0);
    expect(gstOnNet(-5, 18)).toBe(0);
  });

  it('rounds each half to the paisa, so the tax is the sum of two equal halves', () => {
    // 12,345 × 9% = 1,111.05 → 1,111 each way.
    expect(gstOnNet(12_345, 18)).toBe(2_222);
    // 11,111 × 9% = 999.99 → 1,000 each way.
    expect(gstOnNet(11_111, 18)).toBe(2_000);
    for (const net of [1, 99, 101, 12_345, 2_999_999, 4_321_987]) {
      const tax = gstOnNet(net, 18);
      expect(tax % 2).toBe(0);
      expect(Math.abs(tax - (net * 18) / 100)).toBeLessThanOrEqual(1);
    }
  });

  it('splits into CGST + SGST inside the seller state and into IGST outside it, with the same total', () => {
    const tax = gstOnNet(2_999_999, 18);
    const intra = splitGst(tax, true);
    const inter = splitGst(tax, false);
    expect(intra.cgstPaise + intra.sgstPaise).toBe(tax);
    expect(intra.igstPaise).toBe(0);
    expect(intra.cgstPaise).toBe(intra.sgstPaise);
    expect(inter).toEqual({ taxPaise: tax, cgstPaise: 0, sgstPaise: 0, igstPaise: tax });
    expect(splitGst(0, true)).toEqual({ taxPaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0 });
  });

  it('keeps an odd tax whole when split', () => {
    expect(splitGst(5, true)).toEqual({ taxPaise: 5, cgstPaise: 2, sgstPaise: 3, igstPaise: 0 });
  });

  it('treats the supply as in-state when the states match or either is unknown', () => {
    expect(isIntraStateSupply('29', '29')).toBe(true);
    expect(isIntraStateSupply('29', '27')).toBe(false);
    expect(isIntraStateSupply('29', null)).toBe(true);
    expect(isIntraStateSupply(undefined, '27')).toBe(true);
  });
});

describe('upgradeCreditPaise', () => {
  const start = new Date('2027-01-01T00:00:00.000Z');
  const end = new Date('2028-01-01T00:00:00.000Z');

  it('credits the unused share of what was paid before GST', () => {
    const half = new Date((start.getTime() + end.getTime()) / 2);
    expect(upgradeCreditPaise({ paidNetPaise: 3_000_000, periodStartsAt: start, periodEndsAt: end, now: half })).toBe(1_500_000);
  });

  it('is worth less per day when bonus months lengthen the period', () => {
    const longEnd = new Date('2028-03-01T00:00:00.000Z'); // 14 months
    const now = new Date('2027-07-01T00:00:00.000Z');
    const plain = upgradeCreditPaise({ paidNetPaise: 3_000_000, periodStartsAt: start, periodEndsAt: end, now });
    const bonus = upgradeCreditPaise({ paidNetPaise: 3_000_000, periodStartsAt: start, periodEndsAt: longEnd, now });
    expect(bonus).toBeGreaterThan(plain); // more time is left on the longer period…
    expect(bonus / 3_000_000).toBeLessThan(longEnd.getTime() - now.getTime() > 0 ? 1 : 0); // …but never more than was paid
    expect(bonus).toBeLessThanOrEqual(3_000_000);
  });

  it('is the full amount at the start, nothing at or after the end, and never above what was paid', () => {
    expect(upgradeCreditPaise({ paidNetPaise: 3_000_000, periodStartsAt: start, periodEndsAt: end, now: start })).toBe(3_000_000);
    expect(upgradeCreditPaise({ paidNetPaise: 3_000_000, periodStartsAt: start, periodEndsAt: end, now: new Date('2026-06-01') })).toBe(3_000_000);
    expect(upgradeCreditPaise({ paidNetPaise: 3_000_000, periodStartsAt: start, periodEndsAt: end, now: end })).toBe(0);
    expect(upgradeCreditPaise({ paidNetPaise: 3_000_000, periodStartsAt: start, periodEndsAt: end, now: new Date('2029-01-01') })).toBe(0);
  });

  it('is zero for an empty period or nothing paid, and rounds down', () => {
    expect(upgradeCreditPaise({ paidNetPaise: 3_000_000, periodStartsAt: end, periodEndsAt: start, now: start })).toBe(0);
    expect(upgradeCreditPaise({ paidNetPaise: 0, periodStartsAt: start, periodEndsAt: end, now: start })).toBe(0);
    const third = new Date(start.getTime() + (end.getTime() - start.getTime()) / 3);
    expect(upgradeCreditPaise({ paidNetPaise: 100, periodStartsAt: start, periodEndsAt: end, now: third })).toBe(66);
  });

  it('is exact for large amounts over a year of milliseconds', () => {
    const now = new Date('2027-04-01T00:00:00.000Z');
    const credit = upgradeCreditPaise({ paidNetPaise: 9_999_999, periodStartsAt: start, periodEndsAt: end, now });
    const ratio = (end.getTime() - now.getTime()) / (end.getTime() - start.getTime());
    expect(Math.abs(credit - 9_999_999 * ratio)).toBeLessThan(1.0001);
  });
});

describe('orderTotals', () => {
  it('adds GST on the price after the credit', () => {
    expect(orderTotals({ afterDiscountPaise: 6_000_000, creditPaise: 1_500_000, gstPercent: 18 })).toEqual({
      netPaise: 4_500_000,
      creditPaise: 1_500_000,
      taxPaise: 810_000,
      totalPaise: 5_310_000,
    });
  });

  it('charges the plain price with no credit and no GST (today\'s rule)', () => {
    expect(orderTotals({ afterDiscountPaise: 39_900, creditPaise: 0, gstPercent: 0 })).toEqual({ netPaise: 39_900, creditPaise: 0, taxPaise: 0, totalPaise: 39_900 });
  });

  it('never takes the price below ₹1, and reports the credit really applied', () => {
    const t = orderTotals({ afterDiscountPaise: 3_000_000, creditPaise: 9_000_000, gstPercent: 18 });
    expect(t.netPaise).toBe(MIN_ORDER_PAISE);
    expect(t.creditPaise).toBe(3_000_000 - MIN_ORDER_PAISE);
    expect(t.totalPaise).toBe(t.netPaise + t.taxPaise);
    expect(t.totalPaise).toBeGreaterThan(0);
  });

  it('never goes below a price that is already under ₹1', () => {
    expect(orderTotals({ afterDiscountPaise: 50, creditPaise: 40, gstPercent: 0 }).netPaise).toBe(50);
  });

  it('ignores a negative credit', () => {
    expect(orderTotals({ afterDiscountPaise: 1000, creditPaise: -5, gstPercent: 0 }).netPaise).toBe(1000);
  });
});

describe('addMonthsClamped', () => {
  it('keeps the day, or the last day of a shorter month', () => {
    expect(addMonthsClamped(new Date('2027-01-31T10:00:00Z'), 1).toISOString()).toBe('2027-02-28T10:00:00.000Z');
    expect(addMonthsClamped(new Date('2028-02-29T10:00:00Z'), 12).toISOString()).toBe('2029-02-28T10:00:00.000Z');
    expect(addMonthsClamped(new Date('2027-03-10T06:00:00Z'), 14).toISOString()).toBe('2028-05-10T06:00:00.000Z');
    expect(addMonthsClamped(new Date('2027-11-30T00:00:00Z'), 3).toISOString()).toBe('2028-02-29T00:00:00.000Z');
  });
});

describe('resolvePaidPeriod', () => {
  const PRO = SubscriptionPlan.PRO;
  const PLUS = SubscriptionPlan.PLUS;

  it('legacy: renewing the same plan before it lapses adds the time after what is paid for', () => {
    const endsAt = days(10);
    const p = resolvePaidPeriod({ now: NOW, mode: 'legacy', current: { plan: PRO, endsAt }, plan: PRO, cycle: BillingCycle.MONTHLY, bonusMonths: 0 });
    expect(p.startsAt).toEqual(endsAt);
    expect(p.endsAt).toEqual(subscriptionEndDate(PRO, BillingCycle.MONTHLY, endsAt));
    expect(p.deferred).toBe(false);
  });

  it('legacy: another plan, a lapsed one or a trial starts now', () => {
    for (const current of [{ plan: PRO, endsAt: days(10) }, { plan: PRO, endsAt: days(-3) }, { plan: SubscriptionPlan.TRIAL, endsAt: null }]) {
      const p = resolvePaidPeriod({ now: NOW, mode: 'legacy', current, plan: PLUS, cycle: BillingCycle.YEARLY, bonusMonths: 0 });
      expect(p.startsAt).toEqual(NOW);
      expect(p.endsAt).toEqual(subscriptionEndDate(PLUS, BillingCycle.YEARLY, NOW));
    }
  });

  it('now: starts now whatever is running, for a full period', () => {
    const p = resolvePaidPeriod({ now: NOW, mode: 'now', current: { plan: PRO, endsAt: days(100) }, plan: PLUS, cycle: BillingCycle.YEARLY, bonusMonths: 0 });
    expect(p.startsAt).toEqual(NOW);
    expect(p.endsAt.toISOString()).toBe('2028-03-10T06:00:00.000Z');
    expect(p.deferred).toBe(false);
  });

  it('at_renewal on the same plan extends the paid time without losing a day', () => {
    const endsAt = days(3);
    const p = resolvePaidPeriod({ now: NOW, mode: 'at_renewal', current: { plan: PRO, endsAt }, plan: PRO, cycle: BillingCycle.YEARLY, bonusMonths: 0 });
    expect(p.startsAt).toEqual(endsAt);
    expect(p.endsAt.toISOString()).toBe('2028-03-13T06:00:00.000Z');
    expect(p.deferred).toBe(false);
  });

  it('at_renewal on another plan starts when the running period ends and is deferred', () => {
    const endsAt = days(30);
    const p = resolvePaidPeriod({ now: NOW, mode: 'at_renewal', current: { plan: PLUS, endsAt }, plan: PRO, cycle: BillingCycle.YEARLY, bonusMonths: 0 });
    expect(p.startsAt).toEqual(endsAt);
    expect(p.deferred).toBe(true);
  });

  it('at_renewal with no running paid period starts now and is not deferred', () => {
    for (const current of [{ plan: PRO, endsAt: days(-1) }, { plan: SubscriptionPlan.TRIAL, endsAt: null }, { plan: null, endsAt: null }]) {
      const p = resolvePaidPeriod({ now: NOW, mode: 'at_renewal', current, plan: PRO, cycle: BillingCycle.YEARLY, bonusMonths: 0 });
      expect(p.startsAt).toEqual(NOW);
      expect(p.deferred).toBe(false);
    }
  });

  it('bonus months lengthen the period: 12 + 2 months', () => {
    const p = resolvePaidPeriod({ now: NOW, mode: 'now', current: { plan: SubscriptionPlan.TRIAL, endsAt: null }, plan: PRO, cycle: BillingCycle.YEARLY, bonusMonths: 2 });
    expect(p.endsAt.toISOString()).toBe('2028-05-10T06:00:00.000Z');
  });

  it('bonus months also lengthen a legacy period', () => {
    const p = resolvePaidPeriod({ now: NOW, mode: 'legacy', current: { plan: null, endsAt: null }, plan: PRO, cycle: BillingCycle.YEARLY, bonusMonths: 2 });
    expect(p.endsAt.getTime()).toBeGreaterThan(subscriptionEndDate(PRO, BillingCycle.YEARLY, NOW).getTime());
  });
});

describe('companyPeriodData', () => {
  it('sets the plan and clears any scheduled change for an immediate period', () => {
    const data = companyPeriodData({ startsAt: NOW, endsAt: days(365), deferred: false }, SubscriptionPlan.PLUS, BillingCycle.YEARLY);
    expect(data).toEqual({
      subscriptionStatus: SubscriptionStatus.ACTIVE,
      complimentary: false,
      trialEndsAt: null,
      subscriptionEndsAt: days(365),
      subscriptionPlan: SubscriptionPlan.PLUS,
      billingCycle: BillingCycle.YEARLY,
      pendingPlan: null,
      pendingBillingCycle: null,
      planSwitchAt: null,
    });
  });

  it('leaves the plan alone for a deferred period and records the switch', () => {
    const data = companyPeriodData({ startsAt: days(30), endsAt: days(395), deferred: true }, SubscriptionPlan.PRO, BillingCycle.YEARLY);
    expect(data).toEqual({
      subscriptionStatus: SubscriptionStatus.ACTIVE,
      complimentary: false,
      trialEndsAt: null,
      subscriptionEndsAt: days(395),
      pendingPlan: SubscriptionPlan.PRO,
      pendingBillingCycle: BillingCycle.YEARLY,
      planSwitchAt: days(30),
    });
    expect(data).not.toHaveProperty('subscriptionPlan');
  });
});

describe('chooseChangeMode', () => {
  const PRO = SubscriptionPlan.PRO;
  const PLUS = SubscriptionPlan.PLUS;
  const running = (plan: SubscriptionPlan) => ({ plan, endsAt: days(100), pendingPlan: null });

  it('uses today\'s rules while the pricing switch is off', () => {
    expect(chooseChangeMode({ newRules: false, now: NOW, current: running(PLUS), targetPlan: PRO })).toEqual({ mode: 'legacy' });
  });

  it('starts now from a trial or a lapsed plan', () => {
    expect(chooseChangeMode({ newRules: true, now: NOW, current: { plan: SubscriptionPlan.TRIAL, endsAt: null, pendingPlan: null }, targetPlan: PRO })).toEqual({ mode: 'now' });
    expect(chooseChangeMode({ newRules: true, now: NOW, current: { plan: PLUS, endsAt: days(-2), pendingPlan: null }, targetPlan: PRO })).toEqual({ mode: 'now' });
  });

  it('a higher plan starts now by default and at renewal when asked', () => {
    expect(chooseChangeMode({ newRules: true, now: NOW, current: running(PRO), targetPlan: PLUS })).toEqual({ mode: 'now' });
    expect(chooseChangeMode({ newRules: true, now: NOW, current: running(PRO), targetPlan: PLUS, requested: 'at_renewal' })).toEqual({ mode: 'at_renewal' });
  });

  it('the same plan renews after the current period, whatever is asked', () => {
    expect(chooseChangeMode({ newRules: true, now: NOW, current: running(PRO), targetPlan: PRO })).toEqual({ mode: 'at_renewal' });
    expect(chooseChangeMode({ newRules: true, now: NOW, current: running(PRO), targetPlan: PRO, requested: 'now' })).toEqual({ mode: 'at_renewal' });
  });

  it('a lower plan starts only at renewal', () => {
    expect(chooseChangeMode({ newRules: true, now: NOW, current: running(PLUS), targetPlan: PRO })).toEqual({ mode: 'at_renewal' });
    expect(chooseChangeMode({ newRules: true, now: NOW, current: running(PLUS), targetPlan: PRO, requested: 'now' })).toEqual({ error: expect.stringContaining('current period ends') });
  });

  it('refuses a second order while a plan change is scheduled', () => {
    expect(chooseChangeMode({ newRules: true, now: NOW, current: { ...running(PLUS), pendingPlan: PRO }, targetPlan: PLUS })).toEqual({ error: expect.stringContaining('already scheduled') });
  });
});

describe('usageOverLimits', () => {
  const caps = { maxUsers: 3, maxWarehouses: 3, maxSkus: 10_000, maxIntegrations: 1 };

  it('names each limit the workspace is over', () => {
    expect(usageOverLimits({ users: 5, warehouses: 4, skus: 10_001, integrations: 3 }, caps)).toEqual([
      '5 users (allows 3)',
      '4 shops (allows 3)',
      '10001 SKUs (allows 10000)',
      '3 integrations (allows 1)',
    ]);
  });

  it('is empty when everything fits, on the limit counting as fitting', () => {
    expect(usageOverLimits({ users: 3, warehouses: 3, skus: 10_000, integrations: 1 }, caps)).toEqual([]);
  });

  it('does not complain about a limit with no cap', () => {
    expect(usageOverLimits({ users: 99, warehouses: 99, skus: 99, integrations: 99 }, { maxUsers: null, maxWarehouses: null, maxSkus: null, maxIntegrations: null })).toEqual([]);
  });
});
