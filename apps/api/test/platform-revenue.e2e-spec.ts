import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PlatformBillingService } from '../src/modules/platform-lifecycle/platform-billing.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

const DAY = 86_400_000;

/** Cash, GST, revenue before GST, credit notes, MRR from payments and revenue not yet earned, from real rows. */
describe('Control Center revenue figures (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let billing: PlatformBillingService;
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    billing = app.get(PlatformBillingService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('separates the GST from the revenue, takes credit notes off it, and reads MRR and unearned revenue from what was paid', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const now = new Date();
    const thisMonth = now.toISOString().slice(0, 7);
    const before = await billing.revenue(2, now);
    const monthOf = (r: Awaited<ReturnType<typeof billing.revenue>>) => r.months.find((m) => m.month === thisMonth)!;

    await TenantContext.runWithSystemAccess(async () => {
      const invoice = await prisma.subscriptionInvoice.create({
        data: { invoiceNumber: `T-${randomUUID().slice(0, 8)}`, companyId: ctx.companyId, plan: 'PRO', billingCycle: 'YEARLY', amountPaise: 3_000_000, taxPaise: 540_000, totalPaise: 3_540_000, issuedAt: now },
      });
      await prisma.subscriptionInvoice.create({
        data: { invoiceNumber: `T-${randomUUID().slice(0, 8)}`, companyId: ctx.companyId, plan: 'PRO', billingCycle: 'YEARLY', amountPaise: 500_000, taxPaise: 90_000, totalPaise: 590_000, documentType: 'CREDIT_NOTE', relatedInvoiceId: invoice.id, issuedAt: now },
      });
      // A payment under the new rules: price before GST, GST, and the year it bought (30 days gone, 335 to run).
      await prisma.subscriptionPayment.create({
        data: {
          companyId: ctx.companyId, plan: 'PRO', billingCycle: 'YEARLY', amountPaise: 3_540_000, netPaise: 3_000_000, taxPaise: 540_000, gstPercent: 18,
          razorpayOrderId: `order_rev_${randomUUID()}`, status: 'paid', consumedAt: now, verifiedAt: now,
          pricingVersion: 'rules-2027-v1', changeMode: 'now', periodStartsAt: new Date(now.getTime() - 30 * DAY), periodEndsAt: new Date(now.getTime() + 335 * DAY),
        },
      });
      // A payment refunded in full this month, with no credit note: its cash counts once and its refund comes off in full,
      // on top of the credit note above (a different invoice), not instead of it.
      await prisma.subscriptionPayment.create({
        data: {
          companyId: ctx.companyId, plan: 'PRO', billingCycle: 'YEARLY', amountPaise: 1_180_000, netPaise: 1_000_000, taxPaise: 180_000, gstPercent: 18,
          razorpayOrderId: `order_rev_${randomUUID()}`, status: 'refunded', consumedAt: now, verifiedAt: now, refundedPaise: 1_180_000, refundedAt: now,
        },
      });
    });

    const after = await billing.revenue(2, now);
    const d = (pick: (m: ReturnType<typeof monthOf>) => number) => pick(monthOf(after)) - pick(monthOf(before));
    expect(d((m) => m.collectedPaise)).toBe(4_720_000);
    expect(d((m) => m.gstPaise)).toBe(720_000);
    expect(d((m) => m.revenuePaise)).toBe(4_000_000);
    expect(d((m) => m.creditNotePaise)).toBe(500_000);
    expect(d((m) => m.refundedNetPaise)).toBe(1_000_000);
    // ₹40,000 before GST, less the ₹5,000 credit note and the ₹10,000 refund: both count, whatever else happened this month.
    expect(d((m) => m.subscriptionRevenuePaise)).toBe(2_500_000);

    // A yearly payment of ₹30,000 before GST is ₹2,500 a month; 335 of its 365 days are still to run.
    expect(after.fromPayments.mrrInr - before.fromPayments.mrrInr).toBeGreaterThanOrEqual(2_499);
    expect(after.fromPayments.mrrInr - before.fromPayments.mrrInr).toBeLessThanOrEqual(2_501);
    expect(after.fromPayments.arrInr - before.fromPayments.arrInr).toBeGreaterThanOrEqual(29_990);
    const unearned = after.fromPayments.notYetEarnedPaise - before.fromPayments.notYetEarnedPaise;
    expect(unearned).toBeGreaterThan(2_740_000);
    expect(unearned).toBeLessThan(2_770_000);
  });
});
