import { BadRequestException } from '@nestjs/common';
import { LEGACY_PRICING_VERSION, RULES_PRICING_VERSION } from '../../common/plans/billing-quote';
import { orderAmountPaise, yearlyAmountPaise2027 } from '../../common/plans/plan-config';
import type { CouponQuote } from '../coupons/coupon.service';
import { BillingQuoteService } from './billing-quote.service';

const NOW = new Date('2027-06-01T00:00:00.000Z');
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000);

type Company = { subscriptionPlan: string; subscriptionEndsAt: Date | null; pendingPlan: string | null };

function setup(opts: {
  newRules?: boolean;
  gst?: number;
  company?: Company | null;
  payments?: object[];
  coupon?: Partial<CouponQuote> | null;
  usage?: { users: number; shops: number; skus: number; integrations: number };
  agreedYearlyPaise?: number | null;
}) {
  const usage = opts.usage ?? { users: 1, shops: 1, skus: 1, integrations: 0 };
  const prisma = {
    company: { findUnique: jest.fn().mockResolvedValue(opts.company === undefined ? null : opts.company) },
    subscriptionPayment: { findMany: jest.fn().mockResolvedValue(opts.payments ?? []) },
    shop: { findMany: jest.fn().mockResolvedValue(Array.from({ length: usage.shops }, (_, i) => ({ id: `s${i}` }))) },
    user: { count: jest.fn().mockResolvedValue(usage.users) },
    $queryRaw: jest.fn().mockResolvedValue([{ n: usage.skus }]),
    companyPlanOverride: { findUnique: jest.fn().mockResolvedValue(opts.agreedYearlyPaise === undefined ? null : { agreedYearlyPaise: opts.agreedYearlyPaise, label: null }) },
    integrationConnection: { count: jest.fn().mockResolvedValue(usage.integrations) },
  };
  const flags = {
    isEnabled: jest.fn().mockResolvedValue(opts.newRules ?? false),
    killed: jest.fn().mockResolvedValue({}),
    defaults: jest.fn().mockReturnValue({ effective: opts.newRules ?? false }),
  };
  const coupons = {
    quote: jest.fn().mockImplementation(async (args: { basePaise: number }) => {
      if (!opts.coupon) throw new Error('no coupon expected');
      return {
        couponId: 'c1', code: 'X', description: null, kind: 'PERCENT', bonusMonths: 0,
        baseAmountPaise: args.basePaise, discountPaise: 0, amountPaise: args.basePaise, ...opts.coupon,
      } as CouponQuote;
    }),
  };
  const config = { get: jest.fn((key: string) => (key === 'SUBSCRIPTION_GST_PERCENT' ? opts.gst ?? 0 : undefined)) };
  const service = new BillingQuoteService(prisma as never, config as never, flags as never, coupons as never);
  return { service, prisma, flags, coupons };
}

const trial: Company = { subscriptionPlan: 'TRIAL', subscriptionEndsAt: null, pendingPlan: null };
const running = (plan: string, endsInDays: number): Company => ({ subscriptionPlan: plan, subscriptionEndsAt: day(endsInDays), pendingPlan: null });

describe('BillingQuoteService with the switch off (today\'s rules)', () => {
  it('charges the list price, with no tax, no credit and the legacy pricing version', async () => {
    const { service } = setup({ newRules: false, gst: 18, company: running('PRO', 100) });
    const q = await service.quote({ companyId: 'co', plan: 'plus', billing: 'monthly', now: NOW });
    expect(q).toMatchObject({
      newRules: false, pricingVersion: LEGACY_PRICING_VERSION, changeMode: 'legacy',
      listPaise: orderAmountPaise('plus', 'monthly'), netPaise: orderAmountPaise('plus', 'monthly'), totalPaise: orderAmountPaise('plus', 'monthly'),
      taxPaise: 0, gstPercent: 0, creditPaise: 0, bonusMonths: 0, coupon: null,
    });
  });

  it('charges the coupon price when there is a coupon', async () => {
    const { service, coupons } = setup({ newRules: false, coupon: { discountPaise: 10_000, amountPaise: orderAmountPaise('pro', 'yearly') - 10_000 } });
    const q = await service.quote({ companyId: 'co', plan: 'pro', billing: 'yearly', couponCode: ' x ', now: NOW });
    expect(q.totalPaise).toBe(orderAmountPaise('pro', 'yearly') - 10_000);
    expect(q.discountPaise).toBe(10_000);
    expect(coupons.quote).toHaveBeenCalledWith(expect.objectContaining({ code: 'x', plan: 'pro', billing: 'yearly', basePaise: orderAmountPaise('pro', 'yearly') }));
  });

  it('never reads the company or its payments', async () => {
    const { service, prisma } = setup({ newRules: false });
    await service.quote({ companyId: 'co', plan: 'pro', billing: 'monthly', now: NOW });
    expect(prisma.company.findUnique).not.toHaveBeenCalled();
    expect(prisma.subscriptionPayment.findMany).not.toHaveBeenCalled();
  });
});

describe('BillingQuoteService with the switch on', () => {
  it('adds GST to a first purchase from a trial', async () => {
    const { service } = setup({ newRules: true, gst: 18, company: trial });
    const q = await service.quote({ companyId: 'co', plan: 'pro', billing: 'yearly', now: NOW });
    const list = yearlyAmountPaise2027('pro');
    expect(q).toMatchObject({ newRules: true, pricingVersion: RULES_PRICING_VERSION, changeMode: 'now', netPaise: list, gstPercent: 18, creditPaise: 0 });
    expect(q.taxPaise).toBe(Math.round((list * 18) / 200) * 2);
    expect(q.totalPaise).toBe(list + q.taxPaise);
  });

  it('is the list price with no tax while the GST rate is 0', async () => {
    const { service } = setup({ newRules: true, gst: 0, company: trial });
    const q = await service.quote({ companyId: 'co', plan: 'pro', billing: 'yearly', now: NOW });
    expect(q.taxPaise).toBe(0);
    expect(q.totalPaise).toBe(yearlyAmountPaise2027('pro'));
  });

  it('credits the unused part of the running period to an upgrade that starts now, then adds GST to what is left', async () => {
    const paidNet = 3_000_000;
    const { service } = setup({
      newRules: true, gst: 18, company: running('PRO', 100),
      payments: [{ amountPaise: 3_540_000, netPaise: paidNet, taxPaise: 540_000, refundedPaise: 0, periodStartsAt: day(-265), periodEndsAt: day(100), consumedAt: day(-265) }],
    });
    const q = await service.quote({ companyId: 'co', plan: 'plus', billing: 'yearly', now: NOW });
    expect(q.changeMode).toBe('now');
    expect(q.creditPaise).toBeGreaterThan(0);
    expect(q.creditPaise).toBeLessThan(paidNet);
    expect(q.netPaise).toBe(yearlyAmountPaise2027('plus') - q.creditPaise);
    expect(q.totalPaise).toBe(q.netPaise + q.taxPaise);
  });

  it.each([['a quarter', 885_000, 2_250_000], ['everything', 3_540_000, 0]])('credits only what was not refunded: %s', async (_, refundedPaise, credit) => {
    const { service } = setup({
      newRules: true, gst: 18, company: running('PRO', 365),
      payments: [{ amountPaise: 3_540_000, netPaise: 3_000_000, taxPaise: 540_000, refundedPaise, periodStartsAt: day(0), periodEndsAt: day(365), consumedAt: day(0) }],
    });
    expect((await service.quote({ companyId: 'co', plan: 'plus', billing: 'yearly', now: NOW })).creditPaise).toBe(credit);
  });

  it('spreads an older payment (no stored period) over the time up to the workspace end date', async () => {
    const { service } = setup({
      newRules: true, gst: 0, company: running('PRO', 100),
      payments: [{ amountPaise: 400_000, netPaise: null, taxPaise: 0, refundedPaise: 0, periodStartsAt: null, periodEndsAt: null, consumedAt: day(-265) }],
    });
    const q = await service.quote({ companyId: 'co', plan: 'plus', billing: 'yearly', now: NOW });
    expect(q.creditPaise).toBeGreaterThan(100_000);
    expect(q.creditPaise).toBeLessThan(400_000);
  });

  it('passes over an older payment that is refunded in full, and credits the one before it', async () => {
    const old = { amountPaise: 3_000_000, netPaise: null, taxPaise: 0, periodStartsAt: null, periodEndsAt: null };
    const { service } = setup({
      newRules: true, gst: 0, company: running('PRO', 180),
      payments: [{ ...old, refundedPaise: 3_000_000, consumedAt: day(-10) }, { ...old, refundedPaise: 0, consumedAt: day(-180) }],
    });
    // Half of the time that was paid for is left.
    expect((await service.quote({ companyId: 'co', plan: 'plus', billing: 'yearly', now: NOW })).creditPaise).toBe(1_500_000);
  });

  it('counts a later period that is already paid for as credit too', async () => {
    const { service } = setup({
      newRules: true, gst: 0, company: running('PRO', 465),
      payments: [
        { amountPaise: 3_000_000, netPaise: 3_000_000, taxPaise: 0, refundedPaise: 0, periodStartsAt: day(100), periodEndsAt: day(465), consumedAt: day(-5) },
        { amountPaise: 3_000_000, netPaise: 3_000_000, taxPaise: 0, refundedPaise: 0, periodStartsAt: day(-265), periodEndsAt: day(100), consumedAt: day(-265) },
      ],
    });
    const q = await service.quote({ companyId: 'co', plan: 'plus', billing: 'yearly', now: NOW });
    // The whole future year (₹30,000) plus the unused part of the running one is credited, and what is left is charged.
    expect(q.creditPaise).toBeGreaterThan(3_000_000);
    expect(q.netPaise).toBe(yearlyAmountPaise2027('plus') - q.creditPaise);
  });

  it('never takes the net price below ₹1 and says how much credit was really used', async () => {
    const { service } = setup({
      newRules: true, gst: 18, company: running('PRO', 360),
      payments: [{ amountPaise: 9_000_000, netPaise: 9_000_000, taxPaise: 0, refundedPaise: 0, periodStartsAt: day(-5), periodEndsAt: day(360), consumedAt: day(-5) }],
    });
    const q = await service.quote({ companyId: 'co', plan: 'plus', billing: 'yearly', now: NOW });
    expect(q.netPaise).toBe(100);
    expect(q.creditPaise).toBe(yearlyAmountPaise2027('plus') - 100);
    expect(q.totalPaise).toBeGreaterThanOrEqual(100);
  });

  it('renews the same plan after the current period, with no credit', async () => {
    const { service } = setup({ newRules: true, gst: 18, company: running('PRO', 30) });
    const q = await service.quote({ companyId: 'co', plan: 'pro', billing: 'yearly', now: NOW });
    expect(q.changeMode).toBe('at_renewal');
    expect(q.creditPaise).toBe(0);
  });

  it('carries a bonus-months coupon without changing the price', async () => {
    const list = yearlyAmountPaise2027('pro');
    const { service } = setup({ newRules: true, gst: 18, company: trial, coupon: { kind: 'BONUS_MONTHS', bonusMonths: 2, discountPaise: 0, amountPaise: list } });
    const q = await service.quote({ companyId: 'co', plan: 'pro', billing: 'yearly', couponCode: 'launch', now: NOW });
    expect(q.bonusMonths).toBe(2);
    expect(q.discountPaise).toBe(0);
    expect(q.netPaise).toBe(list);
  });

  it('refuses a lower plan the workspace has outgrown and names what is over', async () => {
    const { service } = setup({ newRules: true, company: running('PLUS', 200), usage: { users: 5, shops: 4, skus: 20_000, integrations: 1 } });
    await expect(service.quote({ companyId: 'co', plan: 'pro', billing: 'yearly', now: NOW })).rejects.toThrow(/over the limits.*users/);
  });

  it('accepts a lower plan that fits, starting at renewal', async () => {
    const { service } = setup({ newRules: true, gst: 0, company: running('PLUS', 200), usage: { users: 2, shops: 1, skus: 10, integrations: 0 } });
    const q = await service.quote({ companyId: 'co', plan: 'pro', billing: 'yearly', now: NOW });
    expect(q.changeMode).toBe('at_renewal');
  });

  it('refuses a second order while a plan change is already scheduled', async () => {
    const { service } = setup({ newRules: true, company: { ...running('PLUS', 200), pendingPlan: 'PRO' } });
    await expect(service.quote({ companyId: 'co', plan: 'plus', billing: 'yearly', now: NOW })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('prices a sign-up checkout (no workspace yet) from the platform default', async () => {
    const on = setup({ newRules: true, gst: 18 });
    const q = await on.service.quote({ companyId: null, plan: 'pro', billing: 'yearly', now: NOW });
    expect(q.newRules).toBe(true);
    expect(q.taxPaise).toBeGreaterThan(0);
    expect(on.flags.isEnabled).not.toHaveBeenCalled();
    const off = setup({ newRules: false, gst: 18 });
    expect((await off.service.quote({ companyId: null, plan: 'pro', billing: 'yearly', now: NOW })).taxPaise).toBe(0);
  });

  it('stays off when the switch is killed for everyone', async () => {
    const { service, flags } = setup({ newRules: true, gst: 18 });
    flags.killed.mockResolvedValue({ 'new-pricing': { at: 'x', byId: 'a', reason: 'r' } });
    expect((await service.quote({ companyId: null, plan: 'pro', billing: 'yearly', now: NOW })).newRules).toBe(false);
  });
});

describe('BillingQuoteService with an Enterprise agreed price', () => {
  const agreed = 15_000_000;

  it('charges the agreed yearly price of a Growth workspace, with GST on top, once the new rules are on', async () => {
    const { service } = setup({ newRules: true, gst: 18, company: running('PLUS', 0), agreedYearlyPaise: agreed });
    const q = await service.quote({ companyId: 'co', plan: 'plus', billing: 'yearly', now: NOW });
    expect(q).toMatchObject({ listPaise: agreed, netPaise: agreed, taxPaise: 2_700_000, totalPaise: 17_700_000 });
  });

  it('ignores it with the switch off, on another plan and on a monthly order', async () => {
    const off = setup({ newRules: false, company: running('PLUS', 100), agreedYearlyPaise: agreed });
    expect((await off.service.quote({ companyId: 'co', plan: 'plus', billing: 'yearly', now: NOW })).listPaise).toBe(orderAmountPaise('plus', 'yearly'));
    expect(off.prisma.companyPlanOverride.findUnique).not.toHaveBeenCalled();

    const pro = setup({ newRules: true, company: running('PRO', 100), agreedYearlyPaise: agreed });
    expect((await pro.service.quote({ companyId: 'co', plan: 'pro', billing: 'yearly', now: NOW })).listPaise).toBe(yearlyAmountPaise2027('pro'));

    const monthly = setup({ newRules: true, company: running('PLUS', 100), agreedYearlyPaise: agreed });
    await expect(monthly.service.quote({ companyId: 'co', plan: 'plus', billing: 'monthly', now: NOW })).rejects.toThrow(/billed yearly/);
  });

  it('uses the catalogue price when the workspace has no Enterprise record or no agreed price', async () => {
    const none = setup({ newRules: true, company: running('PLUS', 100) });
    expect((await none.service.quote({ companyId: 'co', plan: 'plus', billing: 'yearly', now: NOW })).listPaise).toBe(yearlyAmountPaise2027('plus'));
    const unset = setup({ newRules: true, company: running('PLUS', 100), agreedYearlyPaise: null });
    expect((await unset.service.quote({ companyId: 'co', plan: 'plus', billing: 'yearly', now: NOW })).listPaise).toBe(yearlyAmountPaise2027('plus'));
  });
});

describe('BillingQuoteService 2027 prices and the renewal discount', () => {
  it('charges ₹30,000 and ₹60,000 a year before GST, ₹35,400 and ₹70,800 with 18% GST', async () => {
    const starter = await setup({ newRules: true, gst: 18, company: trial }).service.quote({ companyId: 'co', plan: 'pro', billing: 'yearly', now: NOW });
    expect(starter).toMatchObject({ listPaise: 3_000_000, netPaise: 3_000_000, taxPaise: 540_000, totalPaise: 3_540_000 });
    const growth = await setup({ newRules: true, gst: 18, company: trial }).service.quote({ companyId: 'co', plan: 'plus', billing: 'yearly', now: NOW });
    expect(growth).toMatchObject({ listPaise: 6_000_000, netPaise: 6_000_000, taxPaise: 1_080_000, totalPaise: 7_080_000 });
  });

  it('refuses a monthly order once the new rules are on, and still sells monthly while they are off', async () => {
    const on = setup({ newRules: true, gst: 18, company: trial });
    await expect(on.service.quote({ companyId: 'co', plan: 'pro', billing: 'monthly', now: NOW })).rejects.toThrow(/billed yearly/);
    const off = setup({ newRules: false, company: trial });
    expect((await off.service.quote({ companyId: 'co', plan: 'pro', billing: 'monthly', now: NOW })).totalPaise).toBe(orderAmountPaise('pro', 'monthly'));
  });

  const oldPayer = [{ amountPaise: 39_900, netPaise: null, taxPaise: 0, refundedPaise: 0, periodStartsAt: null, periodEndsAt: null, consumedAt: day(-20), pricingVersion: LEGACY_PRICING_VERSION }];

  it('takes half off the first yearly payment of a workspace that paid under the old prices', async () => {
    const { service } = setup({ newRules: true, gst: 18, company: running('PRO', 10), payments: oldPayer });
    const q = await service.quote({ companyId: 'co', plan: 'pro', billing: 'yearly', now: NOW });
    expect(q).toMatchObject({ listPaise: 3_000_000, discountPaise: 1_500_000, promotion: 'renewal_discount', netPaise: 1_500_000, taxPaise: 270_000, totalPaise: 1_770_000 });
  });

  it('gives it once only: a workspace that has already paid under the new rules pays the full price', async () => {
    const paidNew = [...oldPayer, { ...oldPayer[0], pricingVersion: RULES_PRICING_VERSION }];
    const { service } = setup({ newRules: true, gst: 0, company: running('PRO', 10), payments: paidNew });
    const q = await service.quote({ companyId: 'co', plan: 'pro', billing: 'yearly', now: NOW });
    expect(q).toMatchObject({ discountPaise: 0, promotion: null, netPaise: 3_000_000 });
  });

  it('is not for a workspace that never paid, or while the new rules are off', async () => {
    const never = setup({ newRules: true, gst: 0, company: trial, payments: [] });
    expect((await never.service.quote({ companyId: 'co', plan: 'pro', billing: 'yearly', now: NOW })).promotion).toBeNull();
    const off = setup({ newRules: false, company: running('PRO', 10), payments: oldPayer });
    expect((await off.service.quote({ companyId: 'co', plan: 'pro', billing: 'yearly', now: NOW })).promotion).toBeNull();
  });

  it('is never combined with a coupon', async () => {
    const { service } = setup({ newRules: true, gst: 0, company: running('PRO', 10), payments: oldPayer, coupon: { discountPaise: 100, amountPaise: 2_999_900 } });
    await expect(service.quote({ companyId: 'co', plan: 'pro', billing: 'yearly', couponCode: 'X', now: NOW })).rejects.toThrow(/cannot be combined/);
  });

  it('does not stack on an Enterprise agreed price', async () => {
    const { service } = setup({ newRules: true, gst: 0, company: running('PLUS', 10), payments: oldPayer, agreedYearlyPaise: 15_000_000 });
    const q = await service.quote({ companyId: 'co', plan: 'plus', billing: 'yearly', now: NOW });
    expect(q).toMatchObject({ netPaise: 15_000_000, promotion: null });
  });

  it('reports the rules, plan name, waiting discount and trial length of a workspace', async () => {
    const on = setup({ newRules: true, company: running('PRO', 10), payments: oldPayer });
    on.prisma.company.findUnique.mockResolvedValue({ subscriptionPlan: 'PRO', trialStartsAt: null, trialEndsAt: null });
    expect(await on.service.pricingContext('co')).toEqual({ version: '2027', planName: 'Starter', renewalDiscountPercent: 50, trialDays: 15 });
    const off = setup({ newRules: false, company: running('PLUS', 10) });
    off.prisma.company.findUnique.mockResolvedValue({ subscriptionPlan: 'PLUS', trialStartsAt: null, trialEndsAt: null });
    expect(await off.service.pricingContext('co')).toEqual({ version: 'legacy', planName: 'Plus', renewalDiscountPercent: null, trialDays: 7 });
  });
});
