import { Injectable, NotFoundException } from '@nestjs/common';
import { SubscriptionPlan } from '@prisma/client';
import { TenantContext } from '@/common/tenant/tenant-context';
import { PrismaService } from '@/prisma/prisma.service';
import { PlatformSubscriptionsService } from '../platform/platform-subscriptions.service';
import { SubscriptionInvoiceService } from '../subscription-lifecycle/subscription-invoice.service';

/**
 * Billing reads for the Control Center: one tenant's invoices and payments, and platform revenue by month. Read-only;
 * no refunds or retries (the payment provider integration supports neither).
 */
@Injectable()
export class PlatformBillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly invoices: SubscriptionInvoiceService,
    private readonly subscriptions: PlatformSubscriptionsService,
  ) {}

  tenant(companyId: string) {
    return TenantContext.runWithSystemAccess(async () => {
      const exists = await this.prisma.company.findUnique({ where: { id: companyId }, select: { id: true } });
      if (!exists) throw new NotFoundException('That tenant does not exist.');
      const [invoices, payments] = await Promise.all([
        // Read only: looking must not create invoices (the tenant's own billing page backfills).
        this.invoices.listForCompany(companyId, { backfill: false }),
        this.prisma.subscriptionPayment.findMany({
          where: { companyId },
          orderBy: { createdAt: 'desc' },
          take: 50,
          select: { id: true, plan: true, billingCycle: true, amountPaise: true, currency: true, status: true, failureReason: true, renewalAttempt: true, razorpayPaymentId: true, invoiceId: true, createdAt: true, consumedAt: true },
        }),
      ]);
      return { invoices, payments };
    });
  }

  invoicePdf(companyId: string, invoiceId: string) {
    return TenantContext.runWithSystemAccess(() => this.invoices.renderPdfBuffer(companyId, invoiceId));
  }

  /**
   * Money collected per calendar month (UTC): payments that were paid and applied (`consumedAt`), by plan, plus failed
   * and refunded counts. List-price MRR and the complimentary count come from the subscription dashboard.
   */
  revenue(months: number, now = new Date()) {
    return TenantContext.runWithSystemAccess(async () => {
      const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (months - 1), 1));
      const rows = await this.prisma.$queryRaw<Array<{ month: Date; plan: SubscriptionPlan; status: string; paise: bigint | number | null; n: bigint | number }>>`
        SELECT date_trunc('month', COALESCE(consumed_at, created_at) AT TIME ZONE 'UTC') AS month, plan, status,
               SUM(amount_paise) AS paise, COUNT(*) AS n
        FROM subscription_payments
        WHERE COALESCE(consumed_at, created_at) >= ${from} AND status IN ('paid', 'failed', 'refunded')
        GROUP BY 1, 2, 3`;
      const slots = new Map<string, { month: string; collectedPaise: number; byPlan: Record<string, number>; paidCount: number; failedCount: number; refundedCount: number }>();
      for (let i = 0; i < months; i++) {
        const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + i, 1));
        const month = d.toISOString().slice(0, 7);
        slots.set(month, { month, collectedPaise: 0, byPlan: { PRO: 0, PLUS: 0 }, paidCount: 0, failedCount: 0, refundedCount: 0 });
      }
      for (const r of rows) {
        const slot = slots.get(new Date(r.month).toISOString().slice(0, 7));
        if (!slot) continue;
        const n = Number(r.n);
        if (r.status === 'paid') {
          slot.collectedPaise += Number(r.paise ?? 0);
          slot.byPlan[r.plan] = (slot.byPlan[r.plan] ?? 0) + Number(r.paise ?? 0);
          slot.paidCount += n;
        } else if (r.status === 'failed') slot.failedCount += n;
        else slot.refundedCount += n;
      }
      const { kpis } = await this.subscriptions.getDashboard();
      return {
        generatedAt: now.toISOString(),
        months: [...slots.values()],
        mrrInr: kpis.mrrInr,
        arrInr: kpis.arrInr,
        paidSubscribers: kpis.paidSubscribers,
        complimentary: kpis.complimentary,
      };
    });
  }
}
