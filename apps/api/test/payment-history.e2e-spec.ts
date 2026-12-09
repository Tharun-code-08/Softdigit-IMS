import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { appendPaymentStatus, historyEntry } from '../src/modules/billing/payment-history';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';

/** The status history of a payment grows by one line per event, in one statement, and a repeated event adds nothing. */
describe('Payment status history (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('appends each new status once, keeps the earlier lines, and ignores a repeat', async () => {
    if (!E2E_DB_ENABLED) return;
    const orderId = `order_hist_${randomUUID()}`;
    await TenantContext.runWithSystemAccess(async () => {
      await prisma.subscriptionPayment.create({
        data: { plan: 'PRO', billingCycle: 'YEARLY', amountPaise: 100, razorpayOrderId: orderId, status: 'created', statusHistory: [historyEntry('created', 'api')] },
      });
      await appendPaymentStatus(prisma, orderId, 'paid', 'verify-payment');
      await appendPaymentStatus(prisma, orderId, 'paid', 'verify-payment'); // the same event again
      await appendPaymentStatus(prisma, orderId, 'paid', 'webhook'); // another source: a new line
      await appendPaymentStatus(prisma, orderId, 'partially_refunded', 'razorpay-webhook');
      const row = await prisma.subscriptionPayment.findUniqueOrThrow({ where: { razorpayOrderId: orderId }, select: { statusHistory: true } });
      const lines = row.statusHistory as { status: string; source: string; at: string }[];
      expect(lines.map((l) => `${l.status}:${l.source}`)).toEqual([
        'created:api',
        'paid:verify-payment',
        'paid:webhook',
        'partially_refunded:razorpay-webhook',
      ]);
      for (const line of lines) expect(Number.isNaN(Date.parse(line.at))).toBe(false);
      await prisma.subscriptionPayment.delete({ where: { razorpayOrderId: orderId } });
    });
  });
});
