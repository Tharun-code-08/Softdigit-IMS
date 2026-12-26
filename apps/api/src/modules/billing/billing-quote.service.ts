import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BillingCycle, SubscriptionPlan } from '@prisma/client';
import { memberOf } from '../../common/auth/company-members';
import {
  chooseChangeMode,
  type ChangeMode,
  LEGACY_PRICING_VERSION,
  orderTotals,
  RULES_PRICING_VERSION,
  upgradeCreditPaise,
  usageOverLimits,
  type PlanUsage,
} from '../../common/plans/billing-quote';
import {
  type BillingInterval,
  orderAmountPaise,
  getTrialDays,
  PLAN_LIMITS,
  planDisplayName,
  trialLengthDays,
  yearlyAmountPaise2027,
  toBillingCycle,
  toSubscriptionPlan,
  type PlanId,
} from '../../common/plans/plan-config';
import type { CatalogueVersion } from '../../common/plans/plan-catalogue';
import { countActiveSkus } from '../../common/plans/plan-override';
import { TenantContext } from '../../common/tenant/tenant-context';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { PrismaService } from '../../prisma/prisma.service';
import { CouponService, type CouponQuote } from '../coupons/coupon.service';

/** Per-workspace pricing facts that signed-in screens read next to the subscription. */
export type PricingContext = {
  version: CatalogueVersion;
  planName: string;
  renewalDiscountPercent: number | null;
  trialDays: number;
};

export type QuoteRequest = {
  /** The workspace paying; null for a sign-up checkout, where the workspace does not exist yet. */
  companyId: string | null;
  plan: Exclude<PlanId, 'trial'>;
  billing: BillingInterval;
  couponCode?: string | null;
  /** An upgrade can start now (with a credit) or when the current period ends. */
  changeMode?: 'now' | 'at_renewal' | null;
  now?: Date;
};

/** Everything an order costs and buys, worked out once. amountPaise on the payment is totalPaise. */
export type OrderQuote = {
  plan: SubscriptionPlan;
  billingCycle: BillingCycle;
  newRules: boolean;
  pricingVersion: string;
  changeMode: ChangeMode;
  /** The plan's price before any promotion. */
  listPaise: number;
  /** Taken off by a percent or amount coupon. */
  discountPaise: number;
  /** The unused part of the earlier plan, taken off an upgrade. */
  creditPaise: number;
  /** The price before GST: list − discount − credit. */
  netPaise: number;
  taxPaise: number;
  gstPercent: number;
  /** What the buyer pays: net + tax. */
  totalPaise: number;
  /** Free months added to the period. */
  bonusMonths: number;
  coupon: CouponQuote | null;
  /** Which promotion lowered the price, if any: a coupon the buyer typed, or the renewal discount for old-price payers. */
  promotion: 'coupon' | 'renewal_discount' | null;
};

/** The renewal discount for workspaces that paid under the old prices: half off their first yearly payment under the new ones. */
export const RENEWAL_DISCOUNT_PERCENT = 50;

/**
 * Works out an order once: price, promotion, upgrade credit and GST. While the new-pricing switch is off for the
 * workspace it reproduces today's numbers exactly (the coupon price or the list price, no credit, no tax).
 */
@Injectable()
export class BillingQuoteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly flags: FeatureFlagsService,
    private readonly coupons: CouponService,
  ) {}

  /** Whether the 2027 rules apply to this workspace; a sign-up checkout (no workspace yet) follows the platform default. */
  async newRulesFor(companyId: string | null): Promise<boolean> {
    if (!companyId) {
      if ((await this.flags.killed())['new-pricing']) return false;
      return this.flags.defaults('new-pricing').effective;
    }
    return TenantContext.runWithSystemAccess(() => this.flags.isEnabled(companyId, 'new-pricing'));
  }

  gstPercent(): number {
    const value = Number(this.config.get<string | number>('SUBSCRIPTION_GST_PERCENT') ?? 0);
    return Number.isFinite(value) && value > 0 ? value : 0;
  }

  /**
   * The plan's price before any promotion. Prices change in one place, here: today's table while the switch is off, the
   * 2027 yearly price once it is on (plans are billed yearly only then).
   */
  listPaise(plan: Exclude<PlanId, 'trial'>, billing: BillingInterval, newRules = false): number {
    if (!newRules) return orderAmountPaise(plan, billing);
    if (billing !== 'yearly') throw new BadRequestException('Plans are billed yearly. Choose the yearly option.');
    return yearlyAmountPaise2027(plan);
  }

  /**
   * Half off the first yearly payment under the new rules, for a workspace that has paid under the old prices and has
   * not yet paid under the new ones. Worked out from the payment history, so there is nothing to switch on or clear.
   */
  private async renewalDiscountApplies(companyId: string | null | undefined): Promise<boolean> {
    if (!companyId) return false;
    const paid = await this.prisma.subscriptionPayment.findMany({
      where: { companyId, status: 'paid' },
      select: { pricingVersion: true },
      distinct: ['pricingVersion'],
    });
    const versions = new Set(paid.map((p) => p.pricingVersion));
    return versions.has(LEGACY_PRICING_VERSION) && !versions.has(RULES_PRICING_VERSION);
  }

  /** The yearly price (before GST) agreed with one Enterprise customer, or null when there is none. */
  private async agreedYearlyPaise(companyId: string | null | undefined, plan: SubscriptionPlan, cycle: BillingCycle): Promise<number | null> {
    if (!companyId || plan !== SubscriptionPlan.PLUS || cycle !== BillingCycle.YEARLY) return null;
    const row = await TenantContext.runWithSystemAccess(() =>
      this.prisma.companyPlanOverride.findUnique({ where: { companyId }, select: { agreedYearlyPaise: true } }),
    );
    return row?.agreedYearlyPaise ?? null;
  }

  /**
   * What a signed-in screen needs to price and name things for one workspace: which rules apply, the name of its plan
   * (an Enterprise customer's own label when it has one), whether the renewal discount is waiting, and the trial length.
   */
  async pricingContext(companyId: string): Promise<PricingContext> {
    const newRules = await this.newRulesFor(companyId);
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { subscriptionPlan: true, trialStartsAt: true, trialEndsAt: true },
    });
    const plan = company?.subscriptionPlan ?? SubscriptionPlan.TRIAL;
    const override = plan === SubscriptionPlan.PLUS ? await this.prisma.companyPlanOverride.findUnique({ where: { companyId }, select: { label: true } }) : null;
    return {
      version: newRules ? '2027' : 'legacy',
      planName: override?.label?.trim() || planDisplayName(plan, newRules),
      renewalDiscountPercent: newRules && (await this.renewalDiscountApplies(companyId)) ? RENEWAL_DISCOUNT_PERCENT : null,
      trialDays: company ? trialLengthDays(company, newRules) : getTrialDays(newRules),
    };
  }

  async quote(req: QuoteRequest): Promise<OrderQuote> {
    const now = req.now ?? new Date();
    const plan = toSubscriptionPlan(req.plan);
    const billingCycle = toBillingCycle(req.billing);
    const newRules = await this.newRulesFor(req.companyId);
    // An Enterprise customer's agreed yearly price replaces the catalogue price, once the new rules are on.
    const agreed = newRules ? await this.agreedYearlyPaise(req.companyId, plan, billingCycle) : null;
    const listPaise = agreed ?? this.listPaise(req.plan, req.billing, newRules);

    const code = req.couponCode?.trim();
    const coupon = code
      ? await this.coupons.quote({ code, plan: req.plan, billing: req.billing, companyId: req.companyId, now, basePaise: listPaise })
      : null;

    if (!newRules) {
      // Today's rules: the coupon price or the list price, nothing else.
      const netPaise = coupon ? coupon.amountPaise : listPaise;
      return {
        plan,
        billingCycle,
        newRules,
        pricingVersion: LEGACY_PRICING_VERSION,
        changeMode: 'legacy',
        listPaise,
        discountPaise: coupon?.discountPaise ?? 0,
        creditPaise: 0,
        netPaise,
        taxPaise: 0,
        gstPercent: 0,
        totalPaise: netPaise,
        bonusMonths: coupon?.bonusMonths ?? 0,
        coupon,
        promotion: coupon ? 'coupon' : null,
      };
    }

    let changeMode: ChangeMode = 'now';
    let creditPaise = 0;
    if (req.companyId) {
      const company = await this.prisma.company.findUnique({
        where: { id: req.companyId },
        select: { subscriptionPlan: true, subscriptionEndsAt: true, pendingPlan: true },
      });
      if (!company) throw new BadRequestException('Organisation not found');
      const decision = chooseChangeMode({
        newRules,
        now,
        current: { plan: company.subscriptionPlan, endsAt: company.subscriptionEndsAt, pendingPlan: company.pendingPlan },
        targetPlan: plan,
        requested: req.changeMode,
      });
      if ('error' in decision) throw new BadRequestException(decision.error);
      changeMode = decision.mode;
      if (changeMode === 'now') creditPaise = await this.unusedCreditPaise(req.companyId, company.subscriptionEndsAt, now);
      if (changeMode === 'at_renewal' && company.subscriptionPlan !== plan) {
        await this.assertFits(req.companyId, plan);
      }
    }

    // One promotion per order: the renewal discount and a coupon are never combined, and neither stacks on an Enterprise agreed price.
    const renewalDiscount = agreed === null && (await this.renewalDiscountApplies(req.companyId));
    if (renewalDiscount && coupon) {
      throw new BadRequestException('Your renewal discount cannot be combined with a coupon. Remove the coupon to keep the discount.');
    }
    const renewalDiscountPaise = renewalDiscount ? Math.floor((listPaise * RENEWAL_DISCOUNT_PERCENT) / 100) : 0;
    const afterDiscountPaise = coupon ? coupon.amountPaise : listPaise - renewalDiscountPaise;
    const totals = orderTotals({ afterDiscountPaise, creditPaise, gstPercent: this.gstPercent() });
    return {
      plan,
      billingCycle,
      newRules,
      pricingVersion: RULES_PRICING_VERSION,
      changeMode,
      listPaise,
      discountPaise: (coupon?.discountPaise ?? 0) + renewalDiscountPaise,
      creditPaise: totals.creditPaise,
      netPaise: totals.netPaise,
      taxPaise: totals.taxPaise,
      gstPercent: this.gstPercent(),
      totalPaise: totals.totalPaise,
      bonusMonths: coupon?.bonusMonths ?? 0,
      coupon,
      promotion: coupon ? 'coupon' : renewalDiscount ? 'renewal_discount' : null,
    };
  }

  /**
   * What is left of every paid period still running, before GST and less what was refunded. A payment made under the
   * new rules carries its own period; an older one has none, so the latest of those is spread over the time up to the
   * company's end date.
   */
  private async unusedCreditPaise(companyId: string, companyEndsAt: Date | null, now: Date): Promise<number> {
    const payments = await this.prisma.subscriptionPayment.findMany({
      where: { companyId, status: 'paid', consumedAt: { not: null } },
      orderBy: { consumedAt: 'desc' },
      select: { amountPaise: true, netPaise: true, taxPaise: true, refundedPaise: true, periodStartsAt: true, periodEndsAt: true, consumedAt: true },
    });
    let credit = 0;
    let legacyCounted = false;
    for (const payment of payments) {
      if (payment.refundedPaise >= payment.amountPaise) continue;
      const netPaise = payment.netPaise ?? payment.amountPaise - payment.taxPaise;
      const paidNetPaise = netPaise - Math.round((netPaise * payment.refundedPaise) / payment.amountPaise);
      if (payment.periodStartsAt && payment.periodEndsAt) {
        credit += upgradeCreditPaise({ paidNetPaise, periodStartsAt: payment.periodStartsAt, periodEndsAt: payment.periodEndsAt, now });
      } else if (!legacyCounted && payment.consumedAt && companyEndsAt) {
        legacyCounted = true;
        credit += upgradeCreditPaise({ paidNetPaise, periodStartsAt: payment.consumedAt, periodEndsAt: companyEndsAt, now });
      }
    }
    return credit;
  }

  /** What a workspace uses today, for the "does it fit" check before a downgrade. */
  async usage(companyId: string): Promise<PlanUsage> {
    const shops = await this.prisma.shop.findMany({ where: { companyId }, select: { id: true } });
    const [users, skus, integrations] = await Promise.all([
      this.prisma.user.count({ where: { ...memberOf(companyId), deletedAt: null } }),
      countActiveSkus(this.prisma, companyId),
      this.prisma.integrationConnection.count({ where: { companyId } }),
    ]);
    return { users, warehouses: shops.length, skus, integrations };
  }

  /** Refuses a lower plan the workspace has outgrown, naming what is over. Nothing is ever deleted by a plan change. */
  async assertFits(companyId: string, plan: SubscriptionPlan): Promise<void> {
    const over = usageOverLimits(await this.usage(companyId), PLAN_LIMITS[plan]);
    if (over.length > 0) {
      throw new BadRequestException(`This workspace is over the limits of the plan you chose: ${over.join(', ')}. Reduce them first, or stay on your current plan.`);
    }
  }
}
