import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PlatformRevenueService } from '../platform-notifications/platform-revenue.service';
import { SubscriptionInvoiceService } from '../subscription-lifecycle/subscription-invoice.service';
import { OnboardingBillingService } from './onboarding-billing.service';
import { correctedRefundSum, historyEntry, type RefundLine } from './payment-history';
import { SubscriptionService } from './subscription.service';

export type RefundOutcome = 'recorded' | 'duplicate' | 'unknown_payment';

/** One refund of a payment: `amountPaise` is this one, `refundedPaise` all of them together. */
type RefundEntry = { paymentId: string; refundedPaise: number; refundedAt: Date | null; amountPaise: number; reference?: string; status: 'refunded' | 'partially_refunded' | 'refund_removed' };

/** The amount that the Control Center recorded on this payment for the refund, if it did. */
const recordedByHand = (payment: { statusHistory: unknown }, refundId: string) =>
  (payment.statusHistory as RefundLine[]).find((line) => line.source === 'control-center' && line.reference === refundId)?.amountPaise;

/** Whether a refund of this payment has closed its workspace, and it is closed still. */
const wasClosed = (payment: { status: string; company: { subscriptionStatus: string } | null }) => payment.status === 'refunded' && payment.company?.subscriptionStatus === 'SUSPENDED';

/**
 * Refunds of subscription payments. A refund event records what was refunded on the payment and tells the platform
 * admins; it never ends anyone's plan by itself. Ending the paid period and issuing the credit note is a decision a
 * platform admin takes (issueCreditNote), because a refund can be a goodwill part-refund as well as a cancellation.
 * The one exception is a Google-onboarding payment, whose workspace is only opened by that payment: once the whole
 * amount is refunded, the workspace is suspended and its paid time ends. A part changes neither.
 */
@Injectable()
export class BillingRefundService {
  private readonly logger = new Logger(BillingRefundService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly onboarding: OnboardingBillingService,
    private readonly invoices: SubscriptionInvoiceService,
    private readonly revenue: PlatformRevenueService,
    private readonly subscriptions: SubscriptionService,
  ) {}

  /** The payment, held until the caller's transaction ends, so refunds at the same moment add up. */
  private async hold(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw`SELECT id FROM subscription_payments WHERE id = ${id}::uuid FOR UPDATE`;
    return tx.subscriptionPayment.findUniqueOrThrow({
      where: { id },
      select: { amountPaise: true, refundedPaise: true, refundedAt: true, status: true, statusHistory: true, invoiceId: true, company: { select: { companyName: true, subscriptionStatus: true } } },
    });
  }

  private async hasCreditNotes(tx: Prisma.TransactionClient, invoiceId: string | null): Promise<boolean> {
    return invoiceId !== null && (await tx.subscriptionInvoice.count({ where: { relatedInvoiceId: invoiceId, documentType: 'CREDIT_NOTE' } })) > 0;
  }

  /** Takes a refund off the payment on which it was recorded by hand, because the provider names another payment. */
  private async takeOff(tx: Prisma.TransactionClient, paymentId: string, refundId: string) {
    const payment = await this.hold(tx, paymentId);
    const recordedPaise = recordedByHand(payment, refundId);
    if (recordedPaise === undefined) return null;
    const refundedPaise = correctedRefundSum(payment, refundId, recordedPaise, 0);
    await this.write(tx, 'razorpay-webhook', { paymentId, refundedPaise, refundedAt: refundedPaise > 0 ? payment.refundedAt : null, amountPaise: 0, reference: refundId, status: 'refund_removed' });
    return {
      companyName: payment.company?.companyName ?? 'a workspace',
      recordedPaise,
      isClosed: wasClosed(payment) && refundedPaise < payment.amountPaise,
      hasCreditNotes: await this.hasCreditNotes(tx, payment.invoiceId),
    };
  }

  /**
   * Counts a refund of the provider, all in the caller's transaction. Razorpay re-delivers webhooks, so its id is stored
   * with the amount and it counts once: then the answer is null. The payment is held, so one of several refunds at the
   * same moment sees that everything is refunded. Without an amount it is all that is left.
   */
  private async count(tx: Prisma.TransactionClient, paymentId: string, args: { refundId?: string | null; amountPaise?: number | null }) {
    const before = await this.hold(tx, paymentId);
    const { refundId } = args;
    const key = refundId ? `razorpay:refund.processed:${refundId}` : null;
    const known = key ? await tx.idempotencyKey.findUnique({ where: { key }, select: { result: true } }) : null;
    // A platform admin has recorded it already, on this payment or on another one, and this is its first event.
    const byHand = known?.result as { paymentId: string; recordedBy?: string } | undefined;
    if (byHand && byHand.recordedBy !== 'control-center') return null;
    const isByHand = byHand?.paymentId === paymentId;
    const wrongPayment = refundId && byHand && !isByHand ? await this.takeOff(tx, byHand.paymentId, refundId) : null;

    const told = args.amountPaise == null ? null : Math.max(0, Math.round(args.amountPaise));
    const recordedPaise = refundId && isByHand ? (recordedByHand(before, refundId) ?? told ?? 0) : 0;
    const amount = told ?? (isByHand ? recordedPaise : (wrongPayment?.recordedPaise ?? before.amountPaise - before.refundedPaise));
    // The amount of the provider counts, also when another one was recorded by hand.
    const isOther = isByHand && amount !== recordedPaise;
    let { refundedPaise } = before;
    if (refundId && isOther) refundedPaise = correctedRefundSum(before, refundId, recordedPaise, amount);
    else if (!isByHand) refundedPaise = Math.min(before.amountPaise, refundedPaise + amount);
    const isWhole = refundedPaise >= before.amountPaise;
    if (!isByHand || isOther) {
      const refundedAt = (isByHand && before.refundedAt) || new Date();
      await this.write(tx, 'razorpay-webhook', { paymentId, refundedPaise, refundedAt, amountPaise: amount, reference: refundId ?? undefined, status: isWhole ? 'refunded' : 'partially_refunded' });
    }
    if (key && !known) await tx.idempotencyKey.create({ data: { key, scope: 'razorpay-webhook', result: { paymentId } } });
    const isClosedNow = isWhole && (await this.onboarding.refund(tx, paymentId, { isWholeSinceNow: before.refundedPaise < before.amountPaise }));
    if (key && known) await tx.idempotencyKey.update({ where: { key }, data: { result: { paymentId } } });
    return {
      isByHand,
      // One recorded by hand is news only when it closed the workspace or had another amount.
      isNews: !isByHand || isClosedNow || isOther,
      notice: {
        refundedPaise: amount,
        recordedPaise: isOther ? recordedPaise : null,
        isWhole,
        isClosed: isClosedNow || (isOther && wasClosed(before)),
        wrongPayment: wrongPayment && { companyName: wrongPayment.companyName, recordedPaise: wrongPayment.recordedPaise, isClosed: wrongPayment.isClosed },
        hasCreditNotes: Boolean(wrongPayment?.hasCreditNotes) || (isOther && (await this.hasCreditNotes(tx, before.invoiceId))),
      },
    };
  }

  async recordRefund(args: { razorpayPaymentId: string; refundId?: string | null; amountPaise?: number | null }): Promise<RefundOutcome> {
    const payment = await this.prisma.subscriptionPayment.findFirst({
      where: { razorpayPaymentId: args.razorpayPaymentId },
      include: { company: { select: { companyName: true } } },
    });
    if (!payment) return 'unknown_payment';
    const counted = await this.prisma.$transaction((tx) => this.count(tx, payment.id, args), { timeout: 20_000 });
    if (!counted) return 'duplicate';
    if (payment.companyId) this.subscriptions.clearWriteBlockCache(payment.companyId);

    if (payment.companyId && counted.isNews) {
      await this.revenue
        .onPaymentRefunded({
          companyId: payment.companyId,
          companyName: payment.company?.companyName ?? 'A workspace',
          paymentId: payment.id,
          refundId: args.refundId ?? null,
          totalPaise: payment.amountPaise,
          ...counted.notice,
        })
        .catch((err: unknown) => this.logger.warn(`Refund notice for payment ${payment.id} was not sent: ${(err as Error).message}`));
    }
    return counted.isByHand ? 'duplicate' : 'recorded';
  }

  /**
   * Records, inside the caller's transaction, a refund made outside SoftdigitIMS (release 13: the Control Center records
   * refunds, it never moves money).
   */
  async recordManualRefund(tx: Prisma.TransactionClient, args: RefundEntry & { reference: string }) {
    await this.write(tx, 'control-center', args);
  }

  /** Every refund is a line of its own in the status history, even a second part-refund. */
  private async write(tx: Prisma.TransactionClient, source: 'razorpay-webhook' | 'control-center', args: RefundEntry) {
    const entry = JSON.stringify({ ...historyEntry(args.status, source), amountPaise: args.amountPaise, reference: args.reference });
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
