import { BillingCycle, SubscriptionPlan } from '@prisma/client';
import { LEGACY_PRICING_VERSION, RULES_PRICING_VERSION } from '../../common/plans/billing-quote';
import { RevenueFiguresService } from './revenue-figures.service';

const now = new Date('2027-03-01T00:00:00Z');
const period = { periodStartsAt: new Date('2027-01-01T00:00:00Z'), periodEndsAt: new Date('2028-01-01T00:00:00Z') };
const pay = (companyId: string, over: Record<string, unknown> = {}) => ({
  companyId,
  netPaise: 30_000_00,
  amountPaise: 35_400_00,
  taxPaise: 5_400_00,
  creditPaise: 0,
  refundedPaise: 0,
  billingCycle: BillingCycle.YEARLY,
  pricingVersion: RULES_PRICING_VERSION,
  ...period,
  ...over,
});

function service(companies: unknown[], payments: unknown[]) {
  const prisma = {
    company: { findMany: jest.fn().mockResolvedValue(companies) },
    subscriptionPayment: { findMany: jest.fn().mockResolvedValue(payments) },
  };
  return { svc: new RevenueFiguresService(prisma as never), prisma };
}

const shop = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  subscriptionPlan: SubscriptionPlan.PRO,
  billingCycle: BillingCycle.YEARLY,
  complimentary: false,
  planOverride: null,
  ...over,
});

describe('RevenueFiguresService', () => {
  it('reports money actually paid as MRR, with the list price of each shop beside it', async () => {
    const { svc } = service(
      [shop('new'), shop('old'), shop('ent', { subscriptionPlan: SubscriptionPlan.PLUS, planOverride: { agreedYearlyPaise: 120_000_00 } })],
      [pay('new'), pay('old', { pricingVersion: LEGACY_PRICING_VERSION, netPaise: 4_188_00, amountPaise: 4_188_00, taxPaise: 0 }), pay('ent', { netPaise: 120_000_00, amountPaise: 141_600_00, taxPaise: 21_600_00 })],
    );
    const f = await svc.compute(now);
    expect(f.mrrInr).toBe(2_500 + 349 + 10_000);
    expect(f.arrInr).toBe((2_500 + 349 + 10_000) * 12);
    expect(f.listPriceMrrInr).toBe(2_500 + 349 + 10_000);
    expect(f.perShop.get('new')).toEqual({ paidMrrPaise: 2_500_00, listMrrInr: 2_500, notCounted: false });
    expect(f.notCountedShops).toBe(0);
  });

  it('counts a complimentary shop as 0 everywhere and never as "not counted"', async () => {
    const { svc } = service([shop('free', { complimentary: true })], []);
    const f = await svc.compute(now);
    expect(f).toMatchObject({ mrrInr: 0, listPriceMrrInr: 0, paidShops: 0, notCountedShops: 0 });
  });

  it('shows paid shops whose payments pre-date recorded periods as not counted', async () => {
    const { svc } = service([shop('legacy'), shop('ok')], [pay('legacy', { periodStartsAt: null, periodEndsAt: null }), pay('ok')]);
    const f = await svc.compute(now);
    expect(f.notCountedShops).toBe(1);
    expect(f.perShop.get('legacy')?.notCounted).toBe(true);
    expect(f.mrrInr).toBe(2_500);
  });

  it('takes partial and full refunds off the paid figure', async () => {
    const { svc } = service([shop('half'), shop('all')], [pay('half', { refundedPaise: 17_700_00 }), pay('all', { refundedPaise: 35_400_00 })]);
    const f = await svc.compute(now);
    expect(f.perShop.get('half')?.paidMrrPaise).toBe(1_250_00);
    expect(f.perShop.get('all')?.paidMrrPaise).toBe(0);
    expect(f.mrrInr).toBe(1_250);
  });
});
