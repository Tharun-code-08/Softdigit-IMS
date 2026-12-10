import { BadRequestException, Injectable } from '@nestjs/common';
import { SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { LEGACY_PRICING_VERSION } from '../../common/plans/billing-quote';
import { NEW_TRIAL_DAYS, PLAN_PRICING_2027, planDisplayName } from '../../common/plans/plan-config';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import { appendPaymentStatus } from '../billing/payment-history';
import { RENEWAL_DISCOUNT_PERCENT } from '../billing/billing-quote.service';
import { LifecycleOrchestratorService } from '../subscription-lifecycle/lifecycle-orchestrator.service';
import { PlatformLifecycleMailService } from '../subscription-lifecycle/platform-lifecycle-mail.service';
import type { SwitchoverStep } from './platform-lifecycle.dto';

const DAY = 86_400_000;
/** A paid period that ended no more than this many days ago is still in its grace days and is treated as running. */
const GRACE_DAYS = 3;
export const NOTICE_DAYS = 30;

export type SwitchoverResult = {
  dryRun: boolean;
  noticeOn: string;
  effectiveOn: string;
  steps: Record<string, { matched: number; changed: number; skipped?: number; note?: string }>;
};

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN')}`;
const longDate = (d: Date) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });

/**
 * The one-time steps that go with turning the 2027 prices on: give every paying workspace at least 30 days from the
 * notice, give running trials the new 15 days, cancel checkouts opened at the old prices, and send the notice. Each
 * step can be run alone and again (the targets are fixed dates, not "now"), and with dryRun it only counts.
 */
@Injectable()
export class PricingSwitchoverService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly lifecycle: LifecycleOrchestratorService,
    private readonly mail: PlatformLifecycleMailService,
  ) {}

  private sys<T>(fn: () => Promise<T>) {
    return TenantContext.runWithSystemAccess(fn);
  }

  async run(args: { steps: SwitchoverStep[]; noticeOn: string; dryRun: boolean; now?: Date }): Promise<SwitchoverResult> {
    const noticeOn = new Date(`${args.noticeOn}T00:00:00.000Z`);
    if (Number.isNaN(noticeOn.getTime())) throw new BadRequestException('The notice day is not a date.');
    const now = args.now ?? new Date();
    if (noticeOn.getTime() < now.getTime() - 2 * DAY) throw new BadRequestException('The notice day cannot be in the past.');
    const effective = new Date(noticeOn.getTime() + NOTICE_DAYS * DAY);
    const result: SwitchoverResult = { dryRun: args.dryRun, noticeOn: args.noticeOn, effectiveOn: effective.toISOString().slice(0, 10), steps: {} };
    for (const step of new Set(args.steps)) {
      result.steps[step] = await this.sys(() => this.step(step, { now, effective, dryRun: args.dryRun }));
    }
    return result;
  }

  private step(step: SwitchoverStep, ctx: { now: Date; effective: Date; dryRun: boolean }) {
    switch (step) {
      case 'extend_ending_periods':
        return this.extendEndingPeriods(ctx);
      case 'extend_running_trials':
        return this.extendRunningTrials(ctx);
      case 'cancel_open_checkouts':
        return this.cancelOpenCheckouts(ctx);
      case 'send_notice':
        return this.sendNotice(ctx);
    }
  }

  /** A paying workspace whose period ends before the effective day is extended, free, to that day. */
  private async extendEndingPeriods(ctx: { now: Date; effective: Date; dryRun: boolean }) {
    const where = {
      subscriptionPlan: { in: [SubscriptionPlan.PRO, SubscriptionPlan.PLUS] },
      subscriptionStatus: SubscriptionStatus.ACTIVE,
      subscriptionEndsAt: { gte: new Date(ctx.now.getTime() - GRACE_DAYS * DAY), lt: ctx.effective },
    };
    const matched = await this.prisma.company.count({ where });
    if (ctx.dryRun || matched === 0) return { matched, changed: 0 };
    const { count } = await this.prisma.company.updateMany({ where, data: { subscriptionEndsAt: ctx.effective } });
    return { matched, changed: count, note: 'Paid periods now end no earlier than the day the new prices apply' };
  }

  /** A running trial gets the new length, counted from its own start. A trial never gets shorter. */
  private async extendRunningTrials(ctx: { now: Date; dryRun: boolean }) {
    const trials = await this.prisma.company.findMany({
      where: { subscriptionPlan: SubscriptionPlan.TRIAL, subscriptionStatus: SubscriptionStatus.ACTIVE, trialStartsAt: { not: null }, trialEndsAt: { gt: ctx.now } },
      select: { id: true, trialStartsAt: true, trialEndsAt: true },
    });
    const todo = trials
      .map((t) => ({ id: t.id, to: new Date((t.trialStartsAt as Date).getTime() + NEW_TRIAL_DAYS * DAY), from: t.trialEndsAt as Date }))
      .filter((t) => t.to.getTime() > t.from.getTime());
    if (ctx.dryRun) return { matched: todo.length, changed: 0 };
    for (const t of todo) await this.prisma.company.update({ where: { id: t.id }, data: { trialEndsAt: t.to } });
    return { matched: todo.length, changed: todo.length, skipped: trials.length - todo.length };
  }

  /** Checkouts opened at the old prices and not paid are cancelled, so nobody pays an old price after the switch. */
  private async cancelOpenCheckouts(ctx: { dryRun: boolean }) {
    const open = await this.prisma.subscriptionPayment.findMany({
      where: { status: 'created', pricingVersion: LEGACY_PRICING_VERSION },
      select: { id: true, razorpayOrderId: true },
    });
    if (ctx.dryRun) return { matched: open.length, changed: 0 };
    for (const payment of open) {
      await this.prisma.subscriptionPayment.update({ where: { id: payment.id }, data: { status: 'cancelled' } });
      await appendPaymentStatus(this.prisma, payment.razorpayOrderId, 'cancelled', 'pricing_switchover');
    }
    return { matched: open.length, changed: open.length };
  }

  /** The notice goes once to each paying workspace's owner (and billing contact); a repeat is skipped by the mail log. */
  private async sendNotice(ctx: { effective: Date; dryRun: boolean }) {
    const companies = await this.prisma.company.findMany({
      where: {
        subscriptionPlan: { in: [SubscriptionPlan.PRO, SubscriptionPlan.PLUS] },
        subscriptionStatus: SubscriptionStatus.ACTIVE,
        subscriptionPayments: { some: { status: 'paid', pricingVersion: LEGACY_PRICING_VERSION } },
      },
      select: { id: true, name: true, subscriptionPlan: true, subscriptionEndsAt: true, platformMarketingOptOut: true },
    });
    if (ctx.dryRun) return { matched: companies.length, changed: 0 };
    let sent = 0;
    let skipped = 0;
    for (const company of companies) {
      const owner = await this.lifecycle.resolveOwnerEmail(company.id);
      if (!owner) {
        skipped += 1;
        continue;
      }
      const price = (company.subscriptionPlan === SubscriptionPlan.PLUS ? PLAN_PRICING_2027.plus : PLAN_PRICING_2027.pro).yearlyPaise;
      const outcome = await this.mail.sendCampaignEmail({
        companyId: company.id,
        companyName: owner.companyName,
        recipient: owner.email,
        campaignKey: 'platform_pricing_notice',
        cycleKey: 'pricing-2027',
        context: {
          planName: planDisplayName(company.subscriptionPlan, false),
          endsOn: company.subscriptionEndsAt ? longDate(company.subscriptionEndsAt) : '',
          effectiveOn: longDate(ctx.effective),
          newPrice: rupees(price),
          renewalPrice: rupees(Math.floor((price * (100 - RENEWAL_DISCOUNT_PERCENT)) / 100)),
        },
      });
      if (outcome.sent) sent += 1;
      else skipped += 1;
    }
    return { matched: companies.length, changed: sent, skipped };
  }
}
