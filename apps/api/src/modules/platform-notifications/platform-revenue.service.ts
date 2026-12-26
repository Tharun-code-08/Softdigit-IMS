import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  PlatformNotificationCategory,
  PlatformNotificationSeverity,
  SubscriptionPlan,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { RevenueFiguresService } from '../platform/revenue-figures.service';
import { PLATFORM_NOTIFICATION_KEYS } from './platform-notification.constants';
import { PlatformNotificationService } from './platform-notification.service';

@Injectable()
export class PlatformRevenueService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: PlatformNotificationService,
    private readonly config: ConfigService,
    private readonly figures: RevenueFiguresService,
  ) {}

  async onTrialStarted(args: { companyId: string; companyName: string }) {
    return this.notifications.dispatch({
      category: PlatformNotificationCategory.REVENUE,
      severity: PlatformNotificationSeverity.INFO,
      notificationKey: PLATFORM_NOTIFICATION_KEYS.TRIAL_STARTED,
      title: 'New trial started',
      message: `${args.companyName} started a trial.`,
      actionUrl: '/platform/subscriptions',
      referenceType: 'COMPANY',
      referenceId: args.companyId,
      companyId: args.companyId,
      dedupeHours: 24,
      emailImmediate: true,
      emailDedupe: {
        templateId: 'platform_trial_started',
        entityType: 'company',
        entityId: args.companyId,
      },
    });
  }

  async onTrialConverted(args: {
    companyId: string;
    companyName: string;
    plan: SubscriptionPlan;
    amountPaise: number;
  }) {
    const amount = new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
    }).format(args.amountPaise / 100);

    return this.notifications.dispatch({
      category: PlatformNotificationCategory.REVENUE,
      severity: PlatformNotificationSeverity.HIGH,
      notificationKey: PLATFORM_NOTIFICATION_KEYS.TRIAL_CONVERTED,
      title: 'Trial converted to paid',
      message: `${args.companyName} upgraded to ${args.plan} (${amount}).`,
      actionUrl: '/platform/subscriptions',
      referenceType: 'COMPANY',
      referenceId: args.companyId,
      companyId: args.companyId,
      dedupeHours: 48,
      emailImmediate: true,
      emailDedupe: {
        templateId: 'platform_trial_converted',
        entityType: 'company',
        entityId: args.companyId,
      },
    });
  }

  async onSubscriptionRenewed(args: {
    companyId: string;
    companyName: string;
    plan: SubscriptionPlan;
    amountPaise: number;
    paymentId: string;
  }) {
    const amount = new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
    }).format(args.amountPaise / 100);

    return this.notifications.dispatch({
      category: PlatformNotificationCategory.REVENUE,
      severity: PlatformNotificationSeverity.INFO,
      notificationKey: PLATFORM_NOTIFICATION_KEYS.SUBSCRIPTION_RENEWED,
      title: 'Subscription payment received',
      message: `${args.companyName} paid ${amount} for ${args.plan}.`,
      actionUrl: '/platform/subscriptions',
      referenceType: 'SUBSCRIPTION_PAYMENT',
      referenceId: args.paymentId,
      companyId: args.companyId,
      dedupeHours: 12,
      emailImmediate: false,
    });
  }

  async onFailedRenewal(args: {
    companyId: string;
    companyName: string;
    paymentId: string;
    failureReason?: string | null;
    renewalAttempt: number;
  }) {
    return this.notifications.dispatch({
      category: PlatformNotificationCategory.REVENUE,
      severity: PlatformNotificationSeverity.CRITICAL,
      notificationKey: PLATFORM_NOTIFICATION_KEYS.FAILED_RENEWAL,
      title: 'Failed subscription payment',
      message: `${args.companyName} payment failed (attempt ${args.renewalAttempt})${args.failureReason ? `: ${args.failureReason}` : ''}.`,
      actionUrl: '/platform/subscriptions',
      referenceType: 'SUBSCRIPTION_PAYMENT',
      referenceId: args.paymentId,
      companyId: args.companyId,
      dedupeHours: 6,
      emailImmediate: true,
      emailDedupe: {
        templateId: 'platform_failed_renewal',
        entityType: 'subscription_payment',
        entityId: args.paymentId,
      },
    });
  }

  /**
   * Told once for each refund, so the last part is told too. `recordedPaise`: another amount that was recorded by hand for it.
   * `wrongPayment`: the payment on which it was recorded by hand, when it is another one; it was taken off there.
   */
  async onPaymentRefunded(args: {
    companyId: string;
    companyName: string;
    paymentId: string;
    refundId: string | null;
    refundedPaise: number;
    totalPaise: number;
    recordedPaise: number | null;
    isWhole: boolean;
    isClosed: boolean;
    wrongPayment: { companyName: string; recordedPaise: number; isClosed: boolean } | null;
    hasCreditNotes: boolean;
  }) {
    const id = args.refundId ?? args.paymentId;
    const inr = (paise: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100);
    const wrong = args.wrongPayment;
    const plan = !args.isClosed
      ? 'Their plan is unchanged; end it and issue the credit note if this was a cancellation.'
      : args.isWhole
        ? 'Everything is refunded, so the workspace was closed.'
        : 'Not everything is refunded, but the workspace was closed. Check it and open it again.';
    const message = [
      `${args.companyName}: ${inr(args.refundedPaise)} of ${inr(args.totalPaise)} was refunded.`,
      args.recordedPaise !== null && `${inr(args.recordedPaise)} was recorded by hand for this refund; the amount of Razorpay counts.`,
      plan,
      wrong && `${inr(wrong.recordedPaise)} was recorded by hand for this refund on another payment, of ${wrong.companyName}, and was taken off there.`,
      wrong?.isClosed && `Not everything of that payment is refunded, but the workspace ${wrong.companyName} was closed. Check it and open it again.`,
      args.hasCreditNotes && 'Check the credit notes.',
    ].filter(Boolean).join(' ');
    return this.notifications.dispatch({
      category: PlatformNotificationCategory.REVENUE,
      severity: PlatformNotificationSeverity.HIGH,
      notificationKey: `${PLATFORM_NOTIFICATION_KEYS.PAYMENT_REFUNDED}:${id}`,
      title: 'Subscription payment refunded',
      message,
      actionUrl: '/platform/subscriptions',
      referenceType: 'SUBSCRIPTION_PAYMENT',
      referenceId: args.paymentId,
      companyId: args.companyId,
      dedupeHours: 1,
      emailImmediate: true,
      emailDedupe: {
        templateId: 'platform_payment_refunded',
        entityType: 'subscription_refund',
        entityId: id,
      },
    });
  }

  async onSubscriptionCancelled(args: { companyId: string; companyName: string }) {
    return this.notifications.dispatch({
      category: PlatformNotificationCategory.REVENUE,
      severity: PlatformNotificationSeverity.HIGH,
      notificationKey: PLATFORM_NOTIFICATION_KEYS.SUBSCRIPTION_CANCELLED,
      title: 'Subscription expired or cancelled',
      message: `${args.companyName} subscription is no longer active.`,
      actionUrl: '/platform/subscriptions',
      referenceType: 'COMPANY',
      referenceId: args.companyId,
      companyId: args.companyId,
      dedupeHours: 48,
      emailImmediate: true,
      emailDedupe: {
        templateId: 'platform_subscription_cancelled',
        entityType: 'company',
        entityId: args.companyId,
      },
    });
  }

  async checkRevenueMilestones() {
    const milestonesRaw =
      this.config.get<string>('PLATFORM_MRR_MILESTONES_INR') ??
      process.env.PLATFORM_MRR_MILESTONES_INR ??
      '50000,100000,250000,500000';
    const milestones = milestonesRaw
      .split(',')
      .map((v) => Number(v.trim()))
      .filter((v) => Number.isFinite(v) && v > 0)
      .sort((a, b) => a - b);

    // The same figure the Overview and Revenue page show: money actually paid, before GST, minus refunds.
    const { mrrInr: mrr } = await this.figures.compute();

    let dispatched = 0;
    for (const milestone of milestones) {
      if (mrr < milestone) continue;

      const result = await this.notifications.dispatch({
        category: PlatformNotificationCategory.REVENUE,
        severity: PlatformNotificationSeverity.HIGH,
        notificationKey: `${PLATFORM_NOTIFICATION_KEYS.REVENUE_MILESTONE}:${milestone}`,
        title: `Revenue milestone: ₹${milestone.toLocaleString('en-IN')}`,
        message: `MRR has reached ₹${Math.round(mrr).toLocaleString('en-IN')} (milestone ₹${milestone.toLocaleString('en-IN')}).`,
        actionUrl: '/platform/subscriptions',
        referenceType: 'MRR_MILESTONE',
        referenceId: null,
        dedupeHours: 24 * 365,
        emailImmediate: true,
        emailDedupe: {
          templateId: 'platform_revenue_milestone',
          entityType: 'milestone_inr',
          entityId: String(milestone),
        },
      });
      if (!('skipped' in result)) dispatched += 1;
    }

    return { mrr, dispatched };
  }
}
