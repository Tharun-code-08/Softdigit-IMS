import { Injectable, NotFoundException } from '@nestjs/common';
import { SubscriptionPlan } from '@prisma/client';
import { TenantContext } from '@/common/tenant/tenant-context';
import { PrismaService } from '@/prisma/prisma.service';
import { RevenueFiguresService, type RevenueFigures } from '../platform/revenue-figures.service';
import { SubscriptionInvoiceService } from '../subscription-lifecycle/subscription-invoice.service';

/**
 * Billing reads for the Control Center: one tenant's invoices and payments, and platform revenue by month. Read only;
 * refunds and credit notes are recorded through PlatformMoneyService.
 */
@Injectable()
export class PlatformBillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly invoices: SubscriptionInvoiceService,
    private readonly figures: RevenueFiguresService,
  ) {}

  /**
   * One tenant's invoices (with credit notes and what each credits), payments (with refunds, how they were paid and
   * every status they went through) and the paid period, for the Control Center's billing page. Read only.
   */
  tenant(companyId: string, creditNotesEnabled = false) {
    return TenantContext.runWithSystemAccess(async () => {
      const company = await this.prisma.company.findUnique({
        where: { id: companyId },
        select: { id: true, subscriptionPlan: true, subscriptionStatus: true, billingCycle: true, subscriptionEndsAt: true, complimentary: true, pendingPlan: true },
      });
      if (!company) throw new NotFoundException('That tenant does not exist.');
      const [invoices, payments] = await Promise.all([
        // Read only: looking must not create invoices (the tenant's own billing page backfills).
        this.prisma.subscriptionInvoice.findMany({
          where: { companyId },
          orderBy: { issuedAt: 'desc' },
          select: {
            id: true, invoiceNumber: true, plan: true, billingCycle: true, amountPaise: true, taxPaise: true, totalPaise: true, currency: true,
            documentType: true, issuedAt: true, reason: true, relatedInvoice: { select: { id: true, invoiceNumber: true } },
          },
        }),
        this.prisma.subscriptionPayment.findMany({
          where: { companyId },
          orderBy: { createdAt: 'desc' },
          take: 50,
          select: {
            id: true, plan: true, billingCycle: true, amountPaise: true, taxPaise: true, netPaise: true, gstPercent: true, currency: true, status: true,
            failureReason: true, renewalAttempt: true, razorpayPaymentId: true, invoiceId: true, createdAt: true, consumedAt: true,
            method: true, refundedPaise: true, refundedAt: true, statusHistory: true, periodStartsAt: true, periodEndsAt: true,
          },
        }),
      ]);
      const creditedByInvoice = new Map<string, number>();
      for (const i of invoices) {
        if (i.documentType === 'CREDIT_NOTE' && i.relatedInvoice) creditedByInvoice.set(i.relatedInvoice.id, (creditedByInvoice.get(i.relatedInvoice.id) ?? 0) + i.totalPaise);
      }
      return {
        subscription: { ...company, subscriptionEndsAt: company.subscriptionEndsAt?.toISOString() ?? null },
        creditNotesEnabled,
        invoices: invoices.map(({ relatedInvoice, ...i }) => ({
          ...i,
          relatedInvoiceId: relatedInvoice?.id ?? null,
          relatedInvoiceNumber: relatedInvoice?.invoiceNumber ?? null,
          creditedPaise: i.documentType === 'INVOICE' ? (creditedByInvoice.get(i.id) ?? 0) : null,
        })),
        payments: payments.map((p) => ({
          ...p,
          statusHistory: Array.isArray(p.statusHistory) ? p.statusHistory : [],
          creditedPaise: p.invoiceId ? (creditedByInvoice.get(p.invoiceId) ?? 0) : 0,
        })),
      };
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
      // Refunds by the month they happened (refunded_at), from the amount refunded; the status column is not the source.
      const refunds = await this.prisma.$queryRaw<Array<{ month: Date; paise: bigint | number | null; net: bigint | number | null; n: bigint | number }>>`
        SELECT date_trunc('month', refunded_at AT TIME ZONE 'UTC') AS month, SUM(refunded_paise) AS paise,
               SUM(refunded_paise::numeric * COALESCE(net_paise, amount_paise - tax_paise) / NULLIF(amount_paise, 0)) AS net,
               COUNT(*) AS n
        FROM subscription_payments
        WHERE refunded_at IS NOT NULL AND refunded_paise > 0 AND refunded_at >= ${from}
        GROUP BY 1`;
      const credits = await this.prisma.$queryRaw<Array<{ month: Date; net: bigint | number | null; tax: bigint | number | null }>>`
        SELECT date_trunc('month', issued_at AT TIME ZONE 'UTC') AS month, SUM(amount_paise) AS net, SUM(tax_paise) AS tax
        FROM subscription_invoices
        WHERE document_type = 'CREDIT_NOTE' AND issued_at >= ${from}
        GROUP BY 1`;
      // What comes off revenue: a refund and the credit note for the same invoice in a month are the same money, so per
      // invoice the larger of the two counts; refunds and credit notes of different invoices (or with none) all count.
      const deductions = await this.prisma.$queryRaw<Array<{ month: Date; net: bigint | number | string | null }>>`
        WITH cn AS (
          SELECT date_trunc('month', issued_at AT TIME ZONE 'UTC') AS month, related_invoice_id AS inv, SUM(amount_paise)::numeric AS net
          FROM subscription_invoices
          WHERE document_type = 'CREDIT_NOTE' AND issued_at >= ${from}
          GROUP BY 1, 2
        ), rf AS (
          SELECT date_trunc('month', refunded_at AT TIME ZONE 'UTC') AS month, invoice_id AS inv,
                 SUM(refunded_paise::numeric * COALESCE(net_paise, amount_paise - tax_paise) / NULLIF(amount_paise, 0)) AS net
          FROM subscription_payments
          WHERE refunded_at IS NOT NULL AND refunded_paise > 0 AND refunded_at >= ${from}
          GROUP BY 1, 2
        )
        SELECT COALESCE(cn.month, rf.month) AS month, SUM(GREATEST(COALESCE(cn.net, 0), COALESCE(rf.net, 0))) AS net
        FROM cn FULL OUTER JOIN rf ON cn.month = rf.month AND cn.inv = rf.inv
        GROUP BY 1`;
      const slots = new Map<string, { month: string; collectedPaise: number; gstPaise: number; revenuePaise: number; creditNotePaise: number; subscriptionRevenuePaise: number; refundedPaise: number; refundedNetPaise: number; byPlan: Record<string, number>; paidCount: number; failedCount: number; refundedCount: number }>();
      for (let i = 0; i < months; i++) {
        const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + i, 1));
        const month = d.toISOString().slice(0, 7);
        slots.set(month, { month, collectedPaise: 0, gstPaise: 0, revenuePaise: 0, creditNotePaise: 0, subscriptionRevenuePaise: 0, refundedPaise: 0, refundedNetPaise: 0, byPlan: { PRO: 0, PLUS: 0 }, paidCount: 0, failedCount: 0, refundedCount: 0 });
      }
      for (const r of rows) {
        const slot = slots.get(new Date(r.month).toISOString().slice(0, 7));
        if (!slot) continue;
        const n = Number(r.n);
        // A payment refunded in full is marked 'refunded', but the cash came in that month; the refund comes off in its own month.
        if (r.status === 'paid' || r.status === 'refunded') {
          slot.collectedPaise += Number(r.paise ?? 0);
          slot.gstPaise += Number(r.tax ?? 0);
          slot.revenuePaise += Number(r.net ?? 0);
          slot.byPlan[r.plan] = (slot.byPlan[r.plan] ?? 0) + Number(r.paise ?? 0);
          slot.paidCount += n;
        } else if (r.status === 'failed') slot.failedCount += n;
      }
      for (const r of refunds) {
        const slot = slots.get(new Date(r.month).toISOString().slice(0, 7));
        if (!slot) continue;
        slot.refundedCount += Number(r.n);
        slot.refundedPaise += Number(r.paise ?? 0);
        slot.refundedNetPaise += Math.round(Number(r.net ?? 0));
      }
      for (const c of credits) {
        const slot = slots.get(new Date(c.month).toISOString().slice(0, 7));
        if (slot) slot.creditNotePaise += Number(c.net ?? 0);
      }
      const deducted = new Map(deductions.map((r) => [new Date(r.month).toISOString().slice(0, 7), Math.round(Number(r.net ?? 0))]));
      for (const slot of slots.values()) slot.subscriptionRevenuePaise = slot.revenuePaise - (deducted.get(slot.month) ?? 0);
      const f = await this.figures.compute(now);
      const fromPayments = await this.paidFigures(now, f);
      return {
        generatedAt: now.toISOString(),
        months: [...slots.values()],
        // Main figures: money actually paid, before GST, minus refunds. List price sits beside them.
        mrrInr: f.mrrInr,
        arrInr: f.arrInr,
        listPriceMrrInr: f.listPriceMrrInr,
        listPriceArrInr: f.listPriceArrInr,
        paidSubscribers: f.paidShops,
        notCountedShops: f.notCountedShops,
        complimentary: await this.prisma.company.count({ where: { isActive: true, complimentary: true, subscriptionStatus: 'ACTIVE', subscriptionPlan: { not: 'TRIAL' } } }),
        fromPayments,
      };
    });
  }

  /**
   * Figures read from what customers actually paid, before GST. MRR: each payment whose period is running counts its
   * price before GST and before any upgrade credit, spread over its billing cycle (12 months for a yearly payment);
   * bonus months do not lower it; refunds do (the refunded share of the price). Not yet earned: the part of every paid
   * period still to run, at the price paid less refunds. A payment made before periods were recorded has neither, and
   * its shop is counted in notCountedShops so the gap is shown, never silent.
   */
  private async paidFigures(now: Date, f: RevenueFigures) {
    const [row] = await this.prisma.$queryRaw<Array<{ deferred: number | null }>>`
      SELECT SUM((COALESCE(net_paise, amount_paise - tax_paise)::numeric - refunded_paise::numeric * COALESCE(net_paise, amount_paise - tax_paise) / NULLIF(amount_paise, 0))
            * EXTRACT(EPOCH FROM (period_ends_at - GREATEST(${now}::timestamptz, period_starts_at)))
            / NULLIF(EXTRACT(EPOCH FROM (period_ends_at - period_starts_at)), 0))::float8 AS deferred
      FROM subscription_payments
      WHERE status = 'paid' AND consumed_at IS NOT NULL AND period_starts_at IS NOT NULL AND period_ends_at > ${now}`;
    return { mrrInr: f.mrrInr, arrInr: f.arrInr, notCountedShops: f.notCountedShops, notYetEarnedPaise: Math.round(row?.deferred ?? 0) };
  }
}
