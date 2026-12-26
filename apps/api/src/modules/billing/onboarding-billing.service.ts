import { BadRequestException, ConflictException, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { Prisma } from '@prisma/client';
import { isDowngrade } from '../../common/plans/plan-config';
import { LEGACY_PRICING_VERSION } from '../../common/plans/billing-quote';
import type { BillingDetails } from './billing-details';
import { appendPaymentStatus, historyEntry } from './payment-history';
import { RazorpayService } from './razorpay.service';
import { SubscriptionService } from './subscription.service';
import { LifecycleOrchestratorService } from '../subscription-lifecycle/lifecycle-orchestrator.service';
import { notifySubscriptionActivated } from './notify-activation';

@Injectable()
export class OnboardingBillingService {
  private readonly logger = new Logger(OnboardingBillingService.name);
  constructor(private readonly prisma: PrismaService, private readonly razorpay: RazorpayService, private readonly subscriptions: SubscriptionService, private readonly lifecycle: LifecycleOrchestratorService) {}

  async checkout(intentId: string) {
    if (!this.razorpay.isConfigured()) throw new BadRequestException('Payment gateway is not configured.');
    return this.prisma.$transaction(async tx => {
      // Serialize checkout creation. Concurrent clicks reuse the same order.
      await tx.$queryRaw`SELECT id FROM signup_intents WHERE id = ${intentId}::uuid FOR UPDATE`;
      const intent = await tx.signupIntent.findUniqueOrThrow({ where: { id: intentId } });
      // Two-step verification is optional for Google sign-ups, so checkout no longer waits for it.
      if (intent.loginOnly || !intent.companyId || !intent.userId || intent.expiresAt <= new Date() || !['CHECKOUT_PENDING', 'PAYMENT_PENDING'].includes(intent.status)) throw new BadRequestException('Checkout is unavailable or expired.');
      const orderId = intent.orderId;
      if (orderId) return { order_id: orderId, amount: intent.amountPaise, currency: 'INR', key_id: this.razorpay.keyId() };
      const order = await this.razorpay.createOrder({ amountPaise: intent.amountPaise, receipt: `onb_${randomUUID().replace(/-/g, '').slice(0, 24)}` });
      if (order.amount !== intent.amountPaise || order.currency !== 'INR') throw new BadRequestException('Payment provider returned an unexpected amount.');
      await tx.subscriptionPayment.create({ data: {
        companyId: intent.companyId, plan: intent.plan, billingCycle: intent.billingCycle, amountPaise: intent.amountPaise, couponId: intent.couponId, razorpayOrderId: order.orderId, status: 'created',
        // The breakdown fixed when the checkout was opened; activation reads it, never prices again.
        netPaise: intent.netPaise, taxPaise: intent.taxPaise, gstPercent: intent.gstPercent, discountPaise: intent.discountPaise, bonusMonths: intent.bonusMonths,
        pricingVersion: intent.pricingVersion, changeMode: intent.pricingVersion === LEGACY_PRICING_VERSION ? 'legacy' : 'now',
        billingDetails: intent.billingDetails ?? undefined, statusHistory: [historyEntry('created', 'onboarding')] as Prisma.InputJsonValue,
      } });
      await tx.signupIntent.update({ where: { id: intent.id }, data: { orderId: order.orderId, status: 'PAYMENT_PENDING' } });
      return { order_id: order.orderId, amount: order.amount, currency: order.currency, key_id: this.razorpay.keyId() };
    }, { timeout: 20000 });
  }

  /**
   * New invoice details for an open checkout that is resumed with the same order: the intent and its unpaid payment row
   * both carry them. Nothing about the price changes, and a paid or cancelled checkout is left alone.
   */
  async setBillingDetails(intentId: string, details: BillingDetails, tx: Prisma.TransactionClient): Promise<void> {
    const billingDetails = details as Prisma.InputJsonValue;
    const intent = await tx.signupIntent.update({ where: { id: intentId }, data: { billingDetails }, select: { orderId: true } });
    if (intent.orderId) await tx.subscriptionPayment.updateMany({ where: { razorpayOrderId: intent.orderId, status: 'created' }, data: { billingDetails } });
  }

  async verify(intentId: string, orderId: string, paymentId: string, signature: string) {
    const intent = await this.prisma.signupIntent.findUniqueOrThrow({ where: { id: intentId } });
    if (intent.orderId !== orderId || !this.razorpay.verifyPaymentSignature({ orderId, paymentId, signature })) throw new BadRequestException('Payment verification failed.');
    await this.capture(orderId, paymentId);
    return { ok: true };
  }

  async capture(orderId: string, paymentId: string) {
    const intent = await this.prisma.signupIntent.findUnique({ where: { orderId } });
    if (!intent) return false;
    // Verify with Razorpay server-to-server, including webhook deliveries.
    await this.razorpay.fetchCapturedPayment(paymentId, orderId, intent.amountPaise);
    if (intent.status === 'SUBSCRIPTION_ACTIVE') {
      const paid = await this.prisma.subscriptionPayment.findUnique({ where: { razorpayOrderId: orderId } });
      if (paid?.razorpayPaymentId !== paymentId || paid.status !== 'paid') throw new ConflictException('Payment reference mismatch.');
      return true;
    }
    const activated = await this.prisma.$transaction(async tx => {
      const claimed = await tx.signupIntent.updateMany({ where: { id: intent.id, status: 'PAYMENT_PENDING', expiresAt: { gt: new Date() } }, data: { status: 'PAYMENT_VERIFIED' } });
      if (!claimed.count) {
        const current = await tx.signupIntent.findUniqueOrThrow({ where: { id: intent.id } });
        if (current.status === 'SUBSCRIPTION_ACTIVE') return false;
        throw new ConflictException('Payment transaction expired or is no longer available. Contact support if you were charged.');
      }
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${intent.userId}::uuid FOR UPDATE`;
      const user = await tx.user.findUnique({ where: { id: intent.userId! }, include: { memberships: { where: { companyId: intent.companyId! }, include: { role: true }, take: 1 } } });
      // The payer must be an active owner or admin OF THIS company (their membership there).
      const membership = user?.memberships[0];
      if (!user?.isActive || user.deletedAt || membership?.status !== 'ACTIVE' || !['OWNER', 'ADMIN'].includes(membership.role.name)) throw new BadRequestException('Invalid workspace membership.');
      await tx.$queryRaw`SELECT id FROM companies WHERE id = ${intent.companyId}::uuid FOR UPDATE`;
      const company = await tx.company.findUniqueOrThrow({ where: { id: intent.companyId! } });
      if (!company.isActive || isDowngrade(company.subscriptionPlan, intent.plan)) throw new BadRequestException('Selected plan cannot be applied to this workspace.');
      const now = new Date();
      const payment = await tx.subscriptionPayment.updateMany({ where: { razorpayOrderId: orderId, companyId: intent.companyId, plan: intent.plan, billingCycle: intent.billingCycle, amountPaise: intent.amountPaise, consumedAt: null, status: { notIn: ['refunded', 'cancelled'] } }, data: { razorpayPaymentId: paymentId, verifiedAt: now, consumedAt: now, status: 'paid', failureReason: null } });
      if (payment.count !== 1) throw new ConflictException('Payment already used or does not match this signup.');
      const bought = await tx.subscriptionPayment.findUniqueOrThrow({ where: { razorpayOrderId: orderId } });
      const { period, data } = await this.subscriptions.paidPeriodFor(tx, company.id, bought, now);
      await tx.company.update({ where: { id: company.id }, data: { ...data, paidActivatedAt: company.paidActivatedAt ?? now } });
      await tx.subscriptionPayment.update({ where: { id: bought.id }, data: { periodStartsAt: period.startsAt, periodEndsAt: period.endsAt } });
      await appendPaymentStatus(tx, orderId, 'paid', 'onboarding');
      await tx.signupIntent.update({ where: { id: intent.id }, data: { status: 'SUBSCRIPTION_ACTIVE' } });
      // Paid: the workspace opens. A user still in onboarding finishes it here.
      await tx.user.update({ where: { id: intent.userId! }, data: { onboardingRequired: false } });
      await tx.user.updateMany({ where: { id: intent.userId!, onboardingStage: { in: ['PROFILE', 'COMPANY', 'PLAN'] } }, data: { onboardingStage: 'DONE' } });
      return true;
    });
    this.subscriptions.clearWriteBlockCache(intent.companyId!);
    if (activated) {
      const payment = await this.prisma.subscriptionPayment.findUnique({ where: { razorpayOrderId: orderId } });
      if (payment) await notifySubscriptionActivated(this.lifecycle, intent.companyId!, payment).catch(() => this.logger.warn('Activation notification could not be queued.'));
    }
    return true;
  }

  /**
   * Everything of the payment is refunded, in the caller's transaction: the workspace it opened is suspended, and its paid
   * time ends, once. `isWholeSinceNow`: the refund at hand made it whole. A payment refunded in part can carry the status
   * "refunded" from before, and is closed by its rest. The answer: whether the workspace was closed now.
   */
  async refund(tx: Prisma.TransactionClient, paymentId: string, { isWholeSinceNow }: { isWholeSinceNow: boolean }): Promise<boolean> {
    const payment = await tx.subscriptionPayment.findUniqueOrThrow({ where: { id: paymentId }, select: { razorpayOrderId: true } });
    const intent = await tx.signupIntent.findUnique({ where: { orderId: payment.razorpayOrderId } });
    if (!intent?.companyId) return false;
    const claimed = await tx.subscriptionPayment.updateMany({ where: { id: paymentId, status: { not: 'refunded' } }, data: { status: 'refunded' } });
    if (!claimed.count && !isWholeSinceNow) return false;
    await tx.signupIntent.update({ where: { id: intent.id }, data: { status: 'CANCELLED' } });
    // Only the most recent entitlement purchase ends the plan. A purchase that is being applied holds the company's row.
    // Whoever only names the company, as a new invoice does, does not wait: with FOR UPDATE each could wait for the other.
    await tx.$queryRaw`SELECT id FROM companies WHERE id = ${intent.companyId}::uuid FOR NO KEY UPDATE`;
    const latest = await tx.subscriptionPayment.findFirst({ where: { companyId: intent.companyId, consumedAt: { not: null } }, orderBy: { consumedAt: 'desc' } });
    if (latest?.id !== paymentId) return false;
    const { subscriptionEndsAt } = await tx.company.findUniqueOrThrow({ where: { id: intent.companyId }, select: { subscriptionEndsAt: true } });
    const now = new Date();
    // Paid time that was over before stays as it was.
    const endsNow = !(subscriptionEndsAt && subscriptionEndsAt < now);
    await tx.company.update({ where: { id: intent.companyId }, data: { subscriptionStatus: 'SUSPENDED', ...(endsNow && { subscriptionEndsAt: now }) } });
    return true;
  }
}
