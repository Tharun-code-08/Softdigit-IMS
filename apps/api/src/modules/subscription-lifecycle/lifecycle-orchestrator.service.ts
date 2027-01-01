import { Injectable, Logger, Optional } from '@nestjs/common';
import { BillingCycle, RoleName, SubscriptionPlan } from '@prisma/client';
import type { PaymentReceiptContext, PaymentReceiptVariant } from '../../common/mail/platform/payment-receipt.template';
import { buildSubscriptionInvoicePdfHtml } from '../../common/pdf/builders/subscription-invoice.builder';
import { renderHtmlToPdfBuffer } from '../../common/pdf/html-to-pdf.service';
import { getTrialDays, planDisplayName, trialLengthDays } from '../../common/plans/plan-config';
import { PrismaService } from '../../prisma/prisma.service';
import { PlatformRevenueService } from '../platform-notifications/platform-revenue.service';
import { PAYMENT_FOLLOW_UP_DAYS } from './lifecycle-rules.constants';
import { PlatformLifecycleMailService } from './platform-lifecycle-mail.service';
import { SubscriptionInvoiceService } from './subscription-invoice.service';
import { memberOf } from '../../common/auth/company-members';
import { isClosedOnRequest } from '../../common/auth/account-deletion';
const DAY = 86_400_000;

// GST is charged only under the 2027 prices, so a payment with tax on it names the plan Starter or Growth.
function planLabel(plan: SubscriptionPlan, taxPaise: number | null | undefined): string {
  return planDisplayName(plan, (taxPaise ?? 0) > 0);
}

function cycleLabel(cycle: BillingCycle): string {
  return cycle === 'YEARLY' ? 'Yearly' : 'Monthly';
}

function formatInr(paise: number): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100);
}

function formatDate(date: Date): string {
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
}

@Injectable()
export class LifecycleOrchestratorService {
  private readonly logger = new Logger(LifecycleOrchestratorService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly invoices: SubscriptionInvoiceService,
    private readonly mail: PlatformLifecycleMailService,
    @Optional() private readonly platformRevenue: PlatformRevenueService | null = null,
  ) {}
  async onTrialStarted(args: { companyId: string; ownerEmail: string; companyName: string }) {
    const company = await this.prisma.company.findUnique({
      where: { id: args.companyId },
      select: { trialStartsAt: true, trialEndsAt: true, platformMarketingOptOut: true },
    });
    if (!company) return;

    const trialEndsAt = company.trialEndsAt?.toLocaleDateString('en-IN') ?? '';

    await this.mail.sendCampaignEmail({
      companyId: args.companyId,
      companyName: args.companyName,
      recipient: args.ownerEmail,
      campaignKey: 'platform_trial_welcome',
      marketingOptOut: company.platformMarketingOptOut,
      context: { trialEndsAt, trialDays: trialLengthDays(company) },
    });

    await this.platformRevenue
      ?.onTrialStarted({ companyId: args.companyId, companyName: args.companyName })
      .catch(() => undefined);

    this.logger.log(`Trial welcome queued for company ${args.companyId}`);
  }

  async onSubscriptionActivated(args: {
    companyId: string;
    ownerEmail: string;
    companyName: string;
    plan: SubscriptionPlan;
    billingCycle: BillingCycle;
    /** What was charged (the receipt shows it): the price before GST plus the GST. */
    amountPaise: number;
    /** The price before GST; amountPaise when the payment has no breakdown (an order from before GST). */
    netPaise?: number;
    taxPaise?: number;
    gstPercent?: number;
    billingDetails?: { legalName?: string | null; address?: string | null; gstin?: string | null; stateCode?: string | null } | null;
    periodStartsAt?: Date | null;
    periodEndsAt?: Date | null;
    paymentId?: string;
  }) {
    const taxPaise = args.taxPaise ?? 0;
    // Revenue and the invoice's taxable amount are the price before GST.
    const netPaise = args.netPaise ?? args.amountPaise - taxPaise;
    const company = await this.prisma.company.findUnique({
      where: { id: args.companyId },
      select: {
        address: true,
        companyName: true,
        platformMarketingOptOut: true,
        paidActivatedAt: true,
        subscriptionPlan: true,
      },
    });
    if (!company) return;

    const isFirstPaid = !company.paidActivatedAt;

    // Paid-plan tips count days from the first activation, so a renewal must not restart them.
    if (isFirstPaid) {
      await this.prisma.company.update({
        where: { id: args.companyId },
        data: { paidActivatedAt: new Date() },
      });
    }

    const invoice = await this.invoices.createInvoice({
      companyId: args.companyId,
      plan: args.plan,
      billingCycle: args.billingCycle,
      amountPaise: netPaise,
      taxPaise,
      gstPercent: args.gstPercent,
      paymentId: args.paymentId,
      billingAddress: {
        companyName: args.billingDetails?.legalName || company.companyName,
        address: args.billingDetails?.address || company.address || undefined,
        gstNumber: args.billingDetails?.gstin || undefined,
        stateCode: args.billingDetails?.stateCode || undefined,
      },
      periodStartsAt: args.periodStartsAt,
      periodEndsAt: args.periodEndsAt,
    });

    // The receipt still goes out when the PDF cannot be made; the invoice stays downloadable in the app.
    let pdfBuffer: Buffer | undefined;
    try {
      const fullInvoice = await this.invoices.getForCompany(args.companyId, invoice.id);
      pdfBuffer = await renderHtmlToPdfBuffer(buildSubscriptionInvoicePdfHtml(fullInvoice));
    } catch (err) {
      this.logger.warn(`Invoice PDF for ${invoice.invoiceNumber} could not be made: ${(err as Error).message}`);
    }

    try {
      const receipt = await this.receiptDetails(args, isFirstPaid);
      await this.mail.sendPaymentReceipt({
        companyId: args.companyId,
        recipient: args.ownerEmail,
        paymentId: args.paymentId,
        receipt: {
          ...receipt,
          companyName: args.companyName,
          planName: planLabel(args.plan, taxPaise),
          billingCycle: cycleLabel(args.billingCycle),
          amountDisplay: formatInr(args.amountPaise),
          invoiceNumber: invoice.invoiceNumber,
        },
        invoicePdf: pdfBuffer,
      });
    } catch (err) {
      this.logger.error(`Payment receipt for company ${args.companyId} was not sent: ${(err as Error).message}`);
    }

    if (isFirstPaid || company.subscriptionPlan === SubscriptionPlan.TRIAL) {
      await this.platformRevenue
        ?.onTrialConverted({
          companyId: args.companyId,
          companyName: args.companyName,
          plan: args.plan,
          amountPaise: netPaise,
        })
        .catch(() => undefined);
    } else if (args.paymentId) {
      await this.platformRevenue
        ?.onSubscriptionRenewed({
          companyId: args.companyId,
          companyName: args.companyName,
          plan: args.plan,
          amountPaise: netPaise,
          paymentId: args.paymentId,
        })
        .catch(() => undefined);
    }

    this.logger.log(`Subscription activated lifecycle for company ${args.companyId}`);
  }

  /**
   * Which receipt this payment gets, from the payment before it: none is the first paid plan, a
   * different plan or cycle is a plan change, the same plan again is a renewal.
   */
  private async receiptDetails(
    args: { companyId: string; plan: SubscriptionPlan; billingCycle: BillingCycle; paymentId?: string },
    isFirstPaid: boolean,
  ): Promise<Pick<PaymentReceiptContext, 'variant' | 'previousPlan' | 'paidUntil' | 'paymentRef'>> {
    const [company, payment] = await Promise.all([
      this.prisma.company.findUnique({ where: { id: args.companyId }, select: { subscriptionEndsAt: true } }),
      args.paymentId
        ? this.prisma.subscriptionPayment.findUnique({
            where: { id: args.paymentId },
            select: { createdAt: true, razorpayPaymentId: true },
          })
        : null,
    ]);
    const previous = payment
      ? await this.prisma.subscriptionPayment.findFirst({
          where: {
            companyId: args.companyId,
            status: 'paid',
            id: { not: args.paymentId },
            createdAt: { lt: payment.createdAt },
          },
          orderBy: { createdAt: 'desc' },
          select: { plan: true, billingCycle: true, taxPaise: true },
        })
      : null;

    let variant: PaymentReceiptVariant;
    if (payment) {
      if (!previous) variant = 'first';
      else if (previous.plan !== args.plan || previous.billingCycle !== args.billingCycle) variant = 'plan_changed';
      else variant = 'renewed';
    } else {
      variant = isFirstPaid ? 'first' : 'renewed';
    }

    return {
      variant,
      previousPlan:
        variant === 'plan_changed' && previous
          ? `${planLabel(previous.plan, previous.taxPaise)} (${cycleLabel(previous.billingCycle)})`
          : undefined,
      paidUntil: company?.subscriptionEndsAt ? formatDate(company.subscriptionEndsAt) : undefined,
      paymentRef: payment?.razorpayPaymentId ?? undefined,
    };
  }

  async onPaymentFailed(args: {
    companyId: string;
    ownerEmail: string;
    companyName: string;
    paymentId: string;
    failureReason?: string;
    renewalAttempt: number;
  }) {
    await this.prisma.subscriptionPayment.update({
      where: { id: args.paymentId },
      data: {
        status: 'failed',
        failureReason: args.failureReason,
        renewalAttempt: args.renewalAttempt,
      },
    });

    const campaignKeys = ['dunning_immediate', 'dunning_1d', 'dunning_3d', 'dunning_7d', 'dunning_14d'] as const;
    const key = campaignKeys[Math.min(args.renewalAttempt, campaignKeys.length - 1)];

    // Only a company whose paid period has already ended is suspended or
    // expired; a failed checkout must not cut off time it has paid for.
    if (args.renewalAttempt >= 3) {
      await this.prisma.company.updateMany({
        where: {
          id: args.companyId,
          AND: [
            { OR: [{ subscriptionEndsAt: null }, { subscriptionEndsAt: { lt: new Date() } }] },
            { OR: [{ trialEndsAt: null }, { trialEndsAt: { lt: new Date() } }] },
          ],
        },
        data: { subscriptionStatus: args.renewalAttempt >= 4 ? 'EXPIRED' : 'SUSPENDED' },
      });
    }

    await this.mail.sendCampaignEmail({
      companyId: args.companyId,
      companyName: args.companyName,
      recipient: args.ownerEmail,
      campaignKey: key,
      cycleKey: args.paymentId,
    });

    await this.platformRevenue
      ?.onFailedRenewal({
        companyId: args.companyId,
        companyName: args.companyName,
        paymentId: args.paymentId,
        failureReason: args.failureReason,
        renewalAttempt: args.renewalAttempt,
      })
      .catch(() => undefined);

    if (args.renewalAttempt >= 4) {
      await this.platformRevenue
        ?.onSubscriptionCancelled({ companyId: args.companyId, companyName: args.companyName })
        .catch(() => undefined);
    }
  }

  async onTrialExpired(args: { companyId: string; ownerEmail: string; companyName: string }) {
    const trialDates = await this.prisma.company.findUnique({ where: { id: args.companyId }, select: { trialStartsAt: true, trialEndsAt: true } });
    await this.prisma.company.update({
      where: { id: args.companyId },
      data: { subscriptionStatus: 'EXPIRED' },
    });

    await this.mail.sendCampaignEmail({
      companyId: args.companyId,
      companyName: args.companyName,
      recipient: args.ownerEmail,
      campaignKey: 'trial_expired_day_0',
      context: { trialDays: trialDates ? trialLengthDays(trialDates) : getTrialDays() },
    });
  }

  /**
   * Reminds workspaces whose subscription payment failed and was never completed: one mail on each of the days in
   * PAYMENT_FOLLOW_UP_DAYS after the order, for the latest failed order only, while nothing has been paid since and the
   * workspace has no paid period well ahead of it. Each reminder goes out once per order.
   */
  async sendPaymentFollowUps(today: Date): Promise<{ sent: number; failed: number }> {
    const dayStart = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
    const oldest = new Date(dayStart - (Math.max(...PAYMENT_FOLLOW_UP_DAYS) + 1) * DAY);
    const orders = await this.prisma.subscriptionPayment.findMany({
      where: { status: 'failed', companyId: { not: null }, createdAt: { gte: oldest } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, companyId: true, createdAt: true },
      take: 1000,
    });
    const seen = new Set<string>();
    let sent = 0;
    let failed = 0;
    for (const order of orders) {
      const companyId = order.companyId as string;
      if (seen.has(companyId)) continue;
      seen.add(companyId);
      const created = order.createdAt;
      const days = Math.round((dayStart - Date.UTC(created.getUTCFullYear(), created.getUTCMonth(), created.getUTCDate())) / DAY);
      if (!(PAYMENT_FOLLOW_UP_DAYS as readonly number[]).includes(days)) continue;
      try {
        const paidSince = await this.prisma.subscriptionPayment.findFirst({
          where: { companyId, createdAt: { gte: created }, OR: [{ status: 'paid' }, { verifiedAt: { not: null } }, { consumedAt: { not: null } }] },
          select: { id: true },
        });
        if (paidSince) continue;
        const company = await this.prisma.company.findUnique({
          where: { id: companyId },
          select: { isActive: true, subscriptionPlan: true, subscriptionEndsAt: true, suspendedAt: true, suspendedReason: true },
        });
        if (!company?.isActive || isClosedOnRequest(company)) continue;
        if (company.subscriptionPlan !== SubscriptionPlan.TRIAL && company.subscriptionEndsAt && company.subscriptionEndsAt.getTime() > dayStart + 7 * DAY) continue;
        const owner = await this.resolveOwnerEmail(companyId);
        if (!owner) continue;
        const result = await this.mail.sendCampaignEmail({
          companyId,
          companyName: owner.companyName,
          recipient: owner.email,
          campaignKey: `payment_followup_${days}d`,
          cycleKey: order.id,
          context: { failedOn: formatDate(created) },
        });
        if (result.sent) sent += 1;
      } catch (err) {
        failed += 1;
        this.logger.error(`Payment reminder for company ${companyId} failed: ${(err as Error).message}`);
      }
    }
    return { sent, failed };
  }

  async resolveOwnerEmail(companyId: string): Promise<{ email: string; companyName: string } | null> {
    const owner = await this.prisma.user.findFirst({
      where: {
        ...memberOf(companyId, { roles: [RoleName.OWNER] }),
        isActive: true,
        deletedAt: null,
      },
      select: { email: true },
      orderBy: { createdAt: 'asc' },
    });
    if (!owner?.email) return null;
    const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { companyName: true } });
    return {
      email: owner.email,
      companyName: company?.companyName ?? 'there',
    };
  }
}
