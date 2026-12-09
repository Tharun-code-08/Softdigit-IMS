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
   * and refunded counts. Each month also carries the GST inside the cash (collected = revenue before GST + GST), the
   * credit notes issued (before GST) and the subscription revenue after them. List-price MRR and the complimentary
   * count come from the subscription dashboard; the figures read from the payments (MRR from what was actually paid,
   * and the part of paid periods not yet earned) are in `fromPayments`.
   */
  revenue(months: number, now = new Date()) {
    return TenantContext.runWithSystemAccess(async () => {
      const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (months - 1), 1));
      const rows = await this.prisma.$queryRaw<Array<{ month: Date; plan: SubscriptionPlan; status: string; paise: bigint | number | null; tax: bigint | number | null; net: bigint | number | null; n: bigint | number }>>`
        SELECT date_trunc('month', COALESCE(consumed_at, created_at) AT TIME ZONE 'UTC') AS month, plan, status,
               SUM(amount_paise) AS paise, SUM(tax_paise) AS tax,
               SUM(COALESCE(net_paise, amount_paise - tax_paise)) AS net, COUNT(*) AS n
        FROM subscription_payments
        WHERE COALESCE(consumed_at, created_at) >= ${from} AND status IN ('paid', 'failed', 'refunded')
        GROUP BY 1, 2, 3`;
      const credits = await this.prisma.$queryRaw<Array<{ month: Date; net: bigint | number | null; tax: bigint | number | null }>>`
        SELECT date_trunc('month', issued_at AT TIME ZONE 'UTC') AS month, SUM(amount_paise) AS net, SUM(tax_paise) AS tax
        FROM subscription_invoices
        WHERE document_type = 'CREDIT_NOTE' AND issued_at >= ${from}
        GROUP BY 1`;
      const slots = new Map<string, { month: string; collectedPaise: number; gstPaise: number; revenuePaise: number; creditNotePaise: number; subscriptionRevenuePaise: number; byPlan: Record<string, number>; paidCount: number; failedCount: number; refundedCount: number }>();
      for (let i = 0; i < months; i++) {
        const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + i, 1));
        const month = d.toISOString().slice(0, 7);
        slots.set(month, { month, collectedPaise: 0, gstPaise: 0, revenuePaise: 0, creditNotePaise: 0, subscriptionRevenuePaise: 0, byPlan: { PRO: 0, PLUS: 0 }, paidCount: 0, failedCount: 0, refundedCount: 0 });
      }
      for (const r of rows) {
        const slot = slots.get(new Date(r.month).toISOString().slice(0, 7));
        if (!slot) continue;
        const n = Number(r.n);
        if (r.status === 'paid') {
          slot.collectedPaise += Number(r.paise ?? 0);
          slot.gstPaise += Number(r.tax ?? 0);
          slot.revenuePaise += Number(r.net ?? 0);
          slot.byPlan[r.plan] = (slot.byPlan[r.plan] ?? 0) + Number(r.paise ?? 0);
          slot.paidCount += n;
        } else if (r.status === 'failed') slot.failedCount += n;
        else slot.refundedCount += n;
      }
      for (const c of credits) {
        const slot = slots.get(new Date(c.month).toISOString().slice(0, 7));
        if (slot) slot.creditNotePaise += Number(c.net ?? 0);
      }
      for (const slot of slots.values()) slot.subscriptionRevenuePaise = slot.revenuePaise - slot.creditNotePaise;
      const fromPayments = await this.fromPayments(now);
      const { kpis } = await this.subscriptions.getDashboard();
      return {
        generatedAt: now.toISOString(),
        months: [...slots.values()],
        mrrInr: kpis.mrrInr,
        arrInr: kpis.arrInr,
        paidSubscribers: kpis.paidSubscribers,
        complimentary: kpis.complimentary,
        fromPayments,
      };
    });
  }

  /**
   * Figures read from what customers actually paid, before GST. MRR: each payment whose period is running counts its
   * price before GST and before any upgrade credit, spread over its billing cycle (12 months for a yearly payment);
   * bonus months do not lower it. Not yet earned: the part of every paid period still to run, at the price paid. A
   * payment made before periods were recorded has neither, so it adds nothing to these two figures.
   */
  private async fromPayments(now: Date) {
    const [row] = await this.prisma.$queryRaw<Array<{ mrr: number | null; deferred: number | null }>>`
      SELECT
        SUM((COALESCE(net_paise, amount_paise - tax_paise) + credit_paise)::numeric
            / CASE WHEN billing_cycle = 'YEARLY' THEN 12 ELSE 1 END)
          FILTER (WHERE period_starts_at <= ${now} AND period_ends_at > ${now})::float8 AS mrr,
        SUM(COALESCE(net_paise, amount_paise - tax_paise)::numeric
            * EXTRACT(EPOCH FROM (period_ends_at - GREATEST(${now}::timestamptz, period_starts_at)))
            / NULLIF(EXTRACT(EPOCH FROM (period_ends_at - period_starts_at)), 0))::float8 AS deferred
      FROM subscription_payments
      WHERE status = 'paid' AND consumed_at IS NOT NULL AND period_starts_at IS NOT NULL AND period_ends_at > ${now}`;
    const mrrPaise = Math.round(row?.mrr ?? 0);
    return {
      mrrInr: Math.round(mrrPaise / 100),
      arrInr: Math.round((mrrPaise * 12) / 100),
      notYetEarnedPaise: Math.round(row?.deferred ?? 0),
    };
  }
}
