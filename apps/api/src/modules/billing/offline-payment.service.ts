import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { BillingCycle, SubscriptionPlan } from '@prisma/client';
import { chooseChangeMode, gstOnNet, MIN_ORDER_PAISE, RULES_PRICING_VERSION } from '../../common/plans/billing-quote';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import { LifecycleOrchestratorService } from '../subscription-lifecycle/lifecycle-orchestrator.service';
import { type BillingDetailsInput, normalizeBillingDetails } from './billing-details';
import { BillingQuoteService } from './billing-quote.service';
import { notifySubscriptionActivated } from './notify-activation';
import { appendPaymentStatus, historyEntry } from './payment-history';
import { SubscriptionService } from './subscription.service';

export type OfflinePaymentInput = {
  /** One id per admin dialog: sending it again records nothing new. */
  requestId: string;
  plan: SubscriptionPlan;
  billingCycle: BillingCycle;
  /** What was agreed and received, before GST. */
  netPaise: number;
  /** Defaults to the server's GST rate. */
  gstPercent?: number;
  /** The bank reference (UTR) the customer quotes. */
  reference: string;
  receivedOn: Date;
  billingDetails?: BillingDetailsInput | null;
};

/**
 * A payment that arrived by bank transfer, recorded by a platform admin. It becomes an ordinary paid subscription
 * payment (method 'offline', synthetic order id), activates the plan through the same period rules as an online
 * payment, and produces the same GST invoice and receipt. Recording is idempotent per requestId.
 */
@Injectable()
export class OfflinePaymentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptions: SubscriptionService,
    private readonly quotes: BillingQuoteService,
    private readonly lifecycle: LifecycleOrchestratorService,
  ) {}

  async record(companyId: string, input: OfflinePaymentInput, adminEmail: string) {
    if (input.plan === SubscriptionPlan.TRIAL) throw new BadRequestException('A trial cannot be paid for.');
    if (!(input.netPaise >= MIN_ORDER_PAISE)) throw new BadRequestException('The amount must be at least ₹1.');
    const orderId = `offline_${input.requestId}`;
    const gstPercent = input.gstPercent ?? this.quotes.gstPercent();
    const taxPaise = gstOnNet(input.netPaise, gstPercent);
    const details = normalizeBillingDetails(input.billingDetails ?? null);

    return TenantContext.runWithSystemAccess(async () => {
      const existing = await this.prisma.subscriptionPayment.findUnique({ where: { razorpayOrderId: orderId } });
      if (existing) {
        if (existing.companyId !== companyId) throw new ConflictException('This request id was used for another tenant.');
        // A retry: finish activation if the first try stopped half way, otherwise there is nothing to do.
        if (!existing.consumedAt) await this.subscriptions.consumeVerifiedPayment(orderId, companyId);
        return { paymentId: existing.id, replayed: true };
      }

      const company = await this.prisma.company.findUnique({
        where: { id: companyId },
        select: { subscriptionPlan: true, subscriptionEndsAt: true, pendingPlan: true },
      });
      if (!company) throw new NotFoundException('That tenant does not exist.');
      const decision = chooseChangeMode({
        newRules: true,
        now: new Date(),
        current: { plan: company.subscriptionPlan, endsAt: company.subscriptionEndsAt, pendingPlan: company.pendingPlan },
        targetPlan: input.plan,
      });
      if ('error' in decision) throw new BadRequestException(decision.error);

      const now = new Date();
      const payment = await this.prisma.subscriptionPayment.create({
        data: {
          companyId,
          plan: input.plan,
          billingCycle: input.billingCycle,
          amountPaise: input.netPaise + taxPaise,
          razorpayOrderId: orderId,
          status: 'paid',
          verifiedAt: now,
          method: 'offline',
          netPaise: input.netPaise,
          taxPaise,
          gstPercent,
          pricingVersion: RULES_PRICING_VERSION,
          changeMode: decision.mode,
          billingDetails: details ?? undefined,
          statusHistory: [
            historyEntry('created', `admin:${adminEmail}`, now),
            historyEntry('paid', `offline:${input.reference.trim()} received ${input.receivedOn.toISOString().slice(0, 10)}`, now),
          ],
        },
      });
      await this.subscriptions.consumeVerifiedPayment(orderId, companyId);
      const done = await this.prisma.subscriptionPayment.findUniqueOrThrow({ where: { id: payment.id } });
      await notifySubscriptionActivated(this.lifecycle, companyId, done);
      return { paymentId: payment.id, replayed: false };
    });
  }
  /**
   * Checkouts opened at one pricing version and never paid are cancelled (used when the prices change, so nobody pays
   * an old price after the switch). Returns how many there are, or how many were cancelled when not a dry run.
   */
  async cancelOpenCheckouts(pricingVersion: string, dryRun: boolean): Promise<{ matched: number; changed: number }> {
    const open = await this.prisma.subscriptionPayment.findMany({
      where: { status: 'created', pricingVersion },
      select: { id: true, razorpayOrderId: true },
    });
    if (dryRun) return { matched: open.length, changed: 0 };
    for (const payment of open) {
      await this.prisma.subscriptionPayment.update({ where: { id: payment.id }, data: { status: 'cancelled' } });
      await appendPaymentStatus(this.prisma, payment.razorpayOrderId, 'cancelled', 'pricing_switchover');
    }
    return { matched: open.length, changed: open.length };
  }
}
