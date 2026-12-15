import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PlatformAttentionService } from '../src/modules/platform-overview/platform-attention.service';
import { RevenueFiguresService } from '../src/modules/platform/revenue-figures.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

const DAY = 86_400_000;

/** PR 1: true numbers (paid MRR, list price, refunds, not counted) and the Today list, from real rows. */
describe('Control Center true numbers and today list (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let figures: RevenueFiguresService;
  let attention: PlatformAttentionService;
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    figures = app.get(RevenueFiguresService);
    attention = app.get(PlatformAttentionService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const sys = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  it('reads MRR from money paid, the list price from the shop price list, and takes refunds off', async () => {
    if (!E2E_DB_ENABLED) return;
    const { companyId } = await seedWorkflowMasterData(app);
    const now = new Date();
    await sys(() => prisma.company.update({ where: { id: companyId }, data: { subscriptionPlan: 'PRO', subscriptionStatus: 'ACTIVE', billingCycle: 'YEARLY', complimentary: false, subscriptionEndsAt: new Date(now.getTime() + 300 * DAY) } }));
    const payment = await sys(() =>
      prisma.subscriptionPayment.create({
        data: {
          companyId, plan: 'PRO', billingCycle: 'YEARLY', amountPaise: 3_540_000, netPaise: 3_000_000, taxPaise: 540_000, gstPercent: 18,
          razorpayOrderId: `order_true_${randomUUID()}`, status: 'paid', consumedAt: now, verifiedAt: now,
          pricingVersion: 'rules-2027-v1', periodStartsAt: new Date(now.getTime() - 10 * DAY), periodEndsAt: new Date(now.getTime() + 355 * DAY),
        },
      }),
    );
    let shop = (await figures.compute(now, companyId)).perShop.get(companyId)!;
    // Starter yearly under the 2027 list: ₹2,500 a month, not the old ₹349.
    expect(shop).toEqual({ paidMrrPaise: 250_000, listMrrInr: 2_500, notCounted: false });

    await sys(() => prisma.subscriptionPayment.update({ where: { id: payment.id }, data: { refundedPaise: 1_770_000, refundedAt: now } }));
    shop = (await figures.compute(now, companyId)).perShop.get(companyId)!;
    expect(shop.paidMrrPaise).toBe(125_000);
    expect(shop.listMrrInr).toBe(2_500);

    // A payment from before periods were recorded: the shop is "not counted", never a silent 0.
    await sys(() => prisma.subscriptionPayment.update({ where: { id: payment.id }, data: { periodStartsAt: null, periodEndsAt: null } }));
    shop = (await figures.compute(now, companyId)).perShop.get(companyId)!;
    expect(shop.notCounted).toBe(true);

    // Complimentary: 0 everywhere and not "not counted".
    await sys(() => prisma.company.update({ where: { id: companyId }, data: { complimentary: true } }));
    shop = (await figures.compute(now, companyId)).perShop.get(companyId)!;
    expect(shop).toEqual({ paidMrrPaise: 0, listMrrInr: 0, notCounted: false });
  });

  it('lists a trial ending, an open failed payment with its reason, an overdue lead and a newly at-risk shop', async () => {
    if (!E2E_DB_ENABLED) return;
    const { companyId } = await seedWorkflowMasterData(app);
    const now = new Date();
    const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const name = `Attention ${randomUUID().slice(0, 6)}`;
    await sys(async () => {
      await prisma.company.update({ where: { id: companyId }, data: { companyName: name, subscriptionPlan: 'TRIAL', subscriptionStatus: 'ACTIVE', trialEndsAt: new Date(now.getTime() + 3 * DAY) } });
      await prisma.subscriptionPayment.create({
        data: { companyId, plan: 'PRO', billingCycle: 'YEARLY', amountPaise: 3_540_000, razorpayOrderId: `order_fail_${randomUUID()}`, status: 'failed', failureReason: 'Card declined by bank' },
      });
      await prisma.salesLead.create({ data: { name: 'Ravi', businessName: `Lead ${name}`, phone: '+919800000000', email: 'lead@example.invalid', source: 'contact_page', followUpOn: new Date(today.getTime() - 2 * DAY) } });
      await prisma.companyEngagementSnapshot.create({ data: { companyId, snapshotDate: new Date(today.getTime() - DAY), lifecycleStage: 'ENGAGED' } });
      await prisma.companyEngagementSnapshot.create({ data: { companyId, snapshotDate: today, lifecycleStage: 'AT_RISK', lastLoginAt: new Date(now.getTime() - 15 * DAY) } });
    });

    const list = await attention.today(now);
    expect(list.trialsEnding.some((t) => t.companyId === companyId)).toBe(true);
    expect(list.failedPayments.find((f) => f.companyId === companyId)?.reason).toBe('Card declined by bank');
    expect(list.leadFollowUps.some((l) => l.businessName === `Lead ${name}`)).toBe(true);
    expect(list.newlyAtRisk.find((r) => r.companyId === companyId)?.reason).toMatch(/15 days since sign-in/);

    // A later successful payment clears the failed one from the list.
    await sys(() =>
      prisma.subscriptionPayment.create({ data: { companyId, plan: 'PRO', billingCycle: 'YEARLY', amountPaise: 3_540_000, razorpayOrderId: `order_ok_${randomUUID()}`, status: 'paid', consumedAt: new Date(), createdAt: new Date(now.getTime() + 1000) } }),
    );
    expect((await attention.today(now)).failedPayments.some((f) => f.companyId === companyId)).toBe(false);

    const health = await attention.health('at_risk', now);
    expect(health.rows.some((r) => r.companyId === companyId)).toBe(true);
    const panel = await attention.shopPanel(companyId, now);
    expect(panel.stage).toBe('AT_RISK');
    expect(panel.usage.map((u) => u.key)).toEqual(['users', 'shops', 'skus', 'integrations']);
    const funnel = await attention.funnel(4, now);
    expect(funnel.weeks.reduce((n, w) => n + w.signedUp, 0)).toBeGreaterThan(0);
  });
});
