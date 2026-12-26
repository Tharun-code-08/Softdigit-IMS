import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PlatformRevenueService } from '../platform-notifications/platform-revenue.service';
import { SubscriptionInvoiceService } from '../subscription-lifecycle/subscription-invoice.service';
import { OnboardingBillingService } from './onboarding-billing.service';
import { appendPaymentStatus, historyEntry } from './payment-history';

export type RefundOutcome = 'recorded' | 'duplicate' | 'unknown_payment';

/**
 * Refunds of subscription payments. A refund event records what was refunded on the payment and tells the platform
 * admins; it never ends anyone's plan by itself. Ending the paid period and issuing the credit note is a decision a
 * platform admin takes (issueCreditNote), because a refund can be a goodwill part-refund as well as a cancellation.
 * The one exception is a Google-onboarding payment, whose workspace is only opened by that payment: its refund
 * suspends the workspace, and the paid time ends once the whole amount is refunded.
 */
@Injectable()
export class BillingRefundService {
  private readonly logger = new Logger(BillingRefundService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly onboarding: OnboardingBillingService,
    private readonly invoices: SubscriptionInvoiceService,
    private readonly revenue: PlatformRevenueService,
  ) {}

  /** Razorpay re-delivers webhooks, so a refund is recorded once however often its event arrives. */
  private async claim(refundId: string, paymentId: string): Promise<boolean> {
    try {
      await this.prisma.idempotencyKey.create({
        data: { key: `razorpay:refund.processed:${refundId}`, scope: 'razorpay-webhook', result: { paymentId } },
      });
      return true;
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return false;
      throw err;
    }
  }

  async recordRefund(args: { razorpayPaymentId: string; refundId?: string | null; amountPaise?: number | null }): Promise<RefundOutcome> {
    const payment = await this.prisma.subscriptionPayment.findFirst({
      where: { razorpayPaymentId: args.razorpayPaymentId },
      include: { company: { select: { companyName: true } } },
    });
    if (!payment) return 'unknown_payment';
    if (args.refundId && !(await this.claim(args.refundId, payment.id))) return 'duplicate';

    const isOnboarding = (await this.prisma.signupIntent.findUnique({ where: { orderId: payment.razorpayOrderId }, select: { id: true } })) !== null;
    const amount = Math.max(0, Math.round(args.amountPaise ?? payment.amountPaise - payment.refundedPaise));
    const refundedPaise = Math.min(payment.amountPaise, payment.refundedPaise + amount);
    // The refund after which nothing of the payment is left. Only one can be that.
    const isLast = payment.refundedPaise < payment.amountPaise && refundedPaise >= payment.amountPaise;
    if (isOnboarding) await this.onboarding.refund(args.razorpayPaymentId, { isLast });

    await this.prisma.subscriptionPayment.update({
      where: { id: payment.id },
      data: { refundedPaise, refundedAt: new Date() },
    });
    await appendPaymentStatus(this.prisma, payment.razorpayOrderId, refundedPaise >= payment.amountPaise ? 'refunded' : 'partially_refunded', 'razorpay-webhook');

    if (payment.companyId) {
      await this.revenue
        .onPaymentRefunded({
          companyId: payment.companyId,
          companyName: payment.company?.companyName ?? 'A workspace',
          paymentId: payment.id,
          refundedPaise: amount,
          totalPaise: payment.amountPaise,
        })
        .catch((err: unknown) => this.logger.warn(`Refund notice for payment ${payment.id} was not sent: ${(err as Error).message}`));
    }
    return 'recorded';
  }

  /**
   * Records, inside the caller's transaction, a refund made outside SoftdigitIMS (release 13: the Control Center records
   * refunds, it never moves money). Every refund is a line of its own in the status history, even a second part-refund.
   */
  async recordManualRefund(tx: Prisma.TransactionClient, args: { paymentId: string; refundedPaise: number; refundedAt: Date; amountPaise: number; reference: string; status: 'refunded' | 'partially_refunded' }) {
    const entry = JSON.stringify({ ...historyEntry(args.status, 'control-center'), amountPaise: args.amountPaise, reference: args.reference });
    await tx.subscriptionPayment.update({ where: { id: args.paymentId }, data: { refundedPaise: args.refundedPaise, refundedAt: args.refundedAt } });
    await tx.$executeRaw`UPDATE subscription_payments SET status_history = status_history || ${entry}::jsonb WHERE id = ${args.paymentId}::uuid`;
  }

  /** The running payment's period ends with a shortened paid period, so revenue not yet earned stays right. */
  async endPaymentPeriod(tx: Prisma.TransactionClient, paymentId: string, endsAt: Date) {
    await tx.subscriptionPayment.update({ where: { id: paymentId }, data: { periodEndsAt: endsAt } });
  }

  /**
   * Issues a credit note for a refund of a payment's invoice: the refunded amount, split into the price before GST and
   * the GST in the proportions of the payment. One credit note per call; the platform admin chooses the amount.
   */
  async issueCreditNote(args: { paymentId: string; refundedPaise: number; reason?: string | null }, db?: Prisma.TransactionClient) {
    const read = db ?? this.prisma;
    const payment = await read.subscriptionPayment.findUnique({ where: { id: args.paymentId } });
    if (!payment?.companyId || !payment.invoiceId) throw new Error('This payment has no invoice to credit.');
    const total = payment.amountPaise;
    const refunded = Math.min(Math.max(0, Math.round(args.refundedPaise)), total);
    if (refunded <= 0) throw new Error('Nothing to credit.');
    // The GST share of a refund follows the payment: net and tax in the same proportion as when it was charged.
    const taxPaise = total === 0 ? 0 : Math.round((payment.taxPaise * refunded) / total);
    const original = await read.subscriptionInvoice.findUniqueOrThrow({ where: { id: payment.invoiceId } });
    return this.invoices.createCreditNote({ original, amountPaise: refunded - taxPaise, taxPaise, reason: args.reason }, db);
  }
}
