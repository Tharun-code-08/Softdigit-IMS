import { BadRequestException } from '@nestjs/common';
import { LEGACY_PRICING_VERSION, RULES_PRICING_VERSION } from '../../common/plans/billing-quote';
import { orderAmountPaise } from '../../common/plans/plan-config';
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
    companyPlanOverride: { findUnique: jest.fn().mockResolvedValue(opts.agreedYearlyPaise === undefined ? null : { agreedYearlyPaise: opts.agreedYearlyPaise }) },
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
    const list = orderAmountPaise('pro', 'yearly');
    expect(q).toMatchObject({ newRules: true, pricingVersion: RULES_PRICING_VERSION, changeMode: 'now', netPaise: list, gstPercent: 18, creditPaise: 0 });
    expect(q.taxPaise).toBe(Math.round((list * 18) / 200) * 2);
    expect(q.totalPaise).toBe(list + q.taxPaise);
  });

  it('is the list price with no tax while the GST rate is 0', async () => {
    const { service } = setup({ newRules: true, gst: 0, company: trial });
    const q = await service.quote({ companyId: 'co', plan: 'pro', billing: 'yearly', now: NOW });
    expect(q.taxPaise).toBe(0);
    expect(q.totalPaise).toBe(orderAmountPaise('pro', 'yearly'));
  });

  it('credits the unused part of the running period to an upgrade that starts now, then adds GST to what is left', async () => {
    const paidNet = 3_000_000;
    const { service } = setup({
      newRules: true, gst: 18, company: running('PRO', 100),
      payments: [{ amountPaise: 3_540_000, netPaise: paidNet, taxPaise: 540_000, periodStartsAt: day(-265), periodEndsAt: day(100), consumedAt: day(-265) }],
    });
    const q = await service.quote({ companyId: 'co', plan: 'plus', billing: 'yearly', now: NOW });
    expect(q.changeMode).toBe('now');
    expect(q.creditPaise).toBeGreaterThan(0);
    expect(q.creditPaise).toBeLessThan(paidNet);
    expect(q.netPaise).toBe(orderAmountPaise('plus', 'yearly') - q.creditPaise);
    expect(q.totalPaise).toBe(q.netPaise + q.taxPaise);
  });

  it('spreads an older payment (no stored period) over the time up to the workspace end date', async () => {
    const { service } = setup({
      newRules: true, gst: 0, company: running('PRO', 100),
      payments: [{ amountPaise: 400_000, netPaise: null, taxPaise: 0, periodStartsAt: null, periodEndsAt: null, consumedAt: day(-265) }],
    });
    const q = await service.quote({ companyId: 'co', plan: 'plus', billing: 'yearly', now: NOW });
    expect(q.creditPaise).toBeGreaterThan(100_000);
    expect(q.creditPaise).toBeLessThan(400_000);
  });

  it('counts a later period that is already paid for as credit too', async () => {
    const { service } = setup({
      newRules: true, gst: 0, company: running('PRO', 465),
      payments: [
        { amountPaise: 3_000_000, netPaise: 3_000_000, taxPaise: 0, periodStartsAt: day(100), periodEndsAt: day(465), consumedAt: day(-5) },
        { amountPaise: 3_000_000, netPaise: 3_000_000, taxPaise: 0, periodStartsAt: day(-265), periodEndsAt: day(100), consumedAt: day(-265) },
      ],
    });
    const q = await service.quote({ companyId: 'co', plan: 'plus', billing: 'yearly', now: NOW });
    // The whole future year plus the unused part of the running one is worth more than today's Growth price, so the
    // credit is capped at the price less the ₹1 floor.
    expect(q.netPaise).toBe(100);
    expect(q.creditPaise).toBe(orderAmountPaise('plus', 'yearly') - 100);
  });

  it('never takes the net price below ₹1 and says how much credit was really used', async () => {
    const { service } = setup({
      newRules: true, gst: 18, company: running('PRO', 360),
      payments: [{ amountPaise: 9_000_000, netPaise: 9_000_000, taxPaise: 0, periodStartsAt: day(-5), periodEndsAt: day(360), consumedAt: day(-5) }],
    });
    const q = await service.quote({ companyId: 'co', plan: 'plus', billing: 'yearly', now: NOW });
    expect(q.netPaise).toBe(100);
    expect(q.creditPaise).toBe(orderAmountPaise('plus', 'yearly') - 100);
    expect(q.totalPaise).toBeGreaterThanOrEqual(100);
  });

  it('renews the same plan after the current period, with no credit', async () => {
    const { service } = setup({ newRules: true, gst: 18, company: running('PRO', 30) });
    const q = await service.quote({ companyId: 'co', plan: 'pro', billing: 'yearly', now: NOW });
    expect(q.changeMode).toBe('at_renewal');
    expect(q.creditPaise).toBe(0);
  });

  it('carries a bonus-months coupon without changing the price', async () => {
    const list = orderAmountPaise('pro', 'yearly');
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
    expect((await pro.service.quote({ companyId: 'co', plan: 'pro', billing: 'yearly', now: NOW })).listPaise).toBe(orderAmountPaise('pro', 'yearly'));

    const monthly = setup({ newRules: true, company: running('PLUS', 100), agreedYearlyPaise: agreed });
    expect((await monthly.service.quote({ companyId: 'co', plan: 'plus', billing: 'monthly', now: NOW })).listPaise).toBe(orderAmountPaise('plus', 'monthly'));
  });

  it('uses the catalogue price when the workspace has no Enterprise record or no agreed price', async () => {
    const none = setup({ newRules: true, company: running('PLUS', 100) });
    expect((await none.service.quote({ companyId: 'co', plan: 'plus', billing: 'yearly', now: NOW })).listPaise).toBe(orderAmountPaise('plus', 'yearly'));
    const unset = setup({ newRules: true, company: running('PLUS', 100), agreedYearlyPaise: null });
    expect((await unset.service.quote({ companyId: 'co', plan: 'plus', billing: 'yearly', now: NOW })).listPaise).toBe(orderAmountPaise('plus', 'yearly'));
  });
});
