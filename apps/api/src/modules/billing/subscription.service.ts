import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  BillingCycle,
  Prisma,
  RoleName,
  SubscriptionPlan,
  SubscriptionStatus,
} from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { companyPeriodData, resolvePaidPeriod, type ChangeMode, type PaidPeriod } from '../../common/plans/billing-quote';
import {
  isDowngrade,
  planAllowsFeature,
  isSubscriptionEntitled,
  lowestPaidPlanWith,
  planNeededFor,
  trialEndDate,
  trialLengthDays,
  TRIAL_DOCUMENT_CAPS,
  type TrialDocumentKind,
} from '../../common/plans/plan-config';
import { countActiveSkus, limitsFor, loadLimitOverride, type LimitOverride } from '../../common/plans/plan-override';
import { entitledTo, grantedFeatures, type FeatureGrantRow } from '../../common/plans/feature-grants';
import type { PlanFeature } from '../../common/plans/plan-config';
import { PrismaService } from '../../prisma/prisma.service';
import { TenantContext } from '../../common/tenant/tenant-context';
import { memberOf } from '../../common/auth/company-members';

export type SubscriptionSnapshot = {
  plan: SubscriptionPlan;
  billingCycle: BillingCycle | null;
  status: SubscriptionStatus;
  trialStartsAt: string | null;
  trialEndsAt: string | null;
  subscriptionEndsAt: string | null;
  daysLeftInTrial: number | null;
  isTrialExpired: boolean;
  lifecycleStage: string | null;
  trialProgressPct: number | null;
  limits: {
    maxUsers: number | null;
    maxWarehouses: number | null;
    maxSkus: number | null;
    maxIntegrations: number | null;
  };
  features: {
    reports: boolean;
    purchaseOrders: boolean;
    rfqs: boolean;
    contracts: boolean;
    salesOrders: boolean;
    salesQuotations: boolean;
    invoices: boolean;
    payments: boolean;
    supplierPortal: boolean;
    integrations: boolean;
    api: boolean;
    vendorPortal: boolean;
    auditRbac: boolean;
    backups: boolean;
    accounting: boolean;
    pos: boolean;
    accountingStandard: boolean;
    accountingAdvanced: boolean;
    gstReturns: boolean;
    einvoicing: boolean;
    enterpriseReports: boolean;
    customization: boolean;
    backupAutomation: boolean;
    reportExport: boolean;
  };
};

/** So long after the end of the plan or trial check-ins of staff are still taken. */
const CHECK_INS_AFTER_END_MS = 30 * 24 * 60 * 60 * 1000;

/** Refusals of the plan's tier and caps name the plan in `details`, for clients that show their own words. */
function featureRefusal(feature: PlanFeature, plan: SubscriptionPlan) {
  return new ForbiddenException({
    message: `This feature requires ${planNeededFor(feature)}. Upgrade from Settings → Upgrade.`,
    details: { feature, plan, requiredPlan: lowestPaidPlanWith(feature) },
  });
}

function limitRefusal(message: string, limit: number, plan: SubscriptionPlan) {
  return new ForbiddenException({ message, details: { limit, plan } });
}

@Injectable()
export class SubscriptionService {
  constructor(private readonly prisma: PrismaService) {}

  async resolveCompanyIdForUser(user: RequestUser): Promise<string | null> {
    // The request's active company (from the membership); older callers without one use the shop.
    if (user.companyId) return user.companyId;
    if (!user.shopId) return null;
    const shop = await this.prisma.shop.findUnique({
      where: { id: user.shopId },
      select: { companyId: true },
    });
    return shop?.companyId ?? null;
  }

  async getSnapshotForUser(user: RequestUser): Promise<SubscriptionSnapshot | null> {
    const companyId = await this.resolveCompanyIdForUser(user);
    if (!companyId) return null;
    const company = await this.prisma.company.findUnique({ where: { id: companyId } });
    if (!company) return null;

    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const snapshot = await this.prisma.companyEngagementSnapshot.findUnique({
      where: { companyId_snapshotDate: { companyId, snapshotDate: today } },
      select: { lifecycleStage: true, trialProgressPct: true },
    });

    const { grants } = await this.entitlements(companyId);
    const base = this.toSnapshot(company, await loadLimitOverride(this.prisma, companyId), grants);
    return {
      ...base,
      lifecycleStage: snapshot?.lifecycleStage ?? null,
      trialProgressPct: snapshot?.trialProgressPct ?? null,
    };
  }

  toSnapshot(company: {
    subscriptionPlan: SubscriptionPlan;
    billingCycle: BillingCycle | null;
    subscriptionStatus: SubscriptionStatus;
    trialStartsAt: Date | null;
    trialEndsAt: Date | null;
    subscriptionEndsAt: Date | null;
  }, override?: LimitOverride | null, grants?: ReadonlySet<PlanFeature>): SubscriptionSnapshot {
    const now = Date.now();
    const trialEnds = company.trialEndsAt?.getTime() ?? null;
    const isTrial = company.subscriptionPlan === SubscriptionPlan.TRIAL;
    const isTrialExpired =
      isTrial && company.subscriptionStatus === SubscriptionStatus.EXPIRED
        ? true
        : isTrial && trialEnds != null
          ? trialEnds < now
          : false;

    const limits = limitsFor(company.subscriptionPlan, override);
    const entitled = isSubscriptionEntitled(company, now);
    // Web and desktop read these flags (FeatureGate planAllows), so a feature granted to this shop shows as open there too.
    const allows = (feature: PlanFeature) => entitled && entitledTo(company.subscriptionPlan, feature, grants);
    // Taking your data out stays open when a plan or trial has ended (the workspace is read-only, not locked): manual
    // backups and report downloads follow the plan's tier alone. The write guard already lets /backups and /export through.
    const keepsWhenEnded = (feature: PlanFeature) =>
      company.subscriptionStatus !== SubscriptionStatus.SUSPENDED && entitledTo(company.subscriptionPlan, feature, grants);

    return {
      plan: company.subscriptionPlan,
      billingCycle: company.billingCycle,
      status: company.subscriptionStatus,
      trialStartsAt: company.trialStartsAt?.toISOString() ?? null,
      trialEndsAt: company.trialEndsAt?.toISOString() ?? null,
      subscriptionEndsAt: company.subscriptionEndsAt?.toISOString() ?? null,
      daysLeftInTrial:
        isTrial && trialEnds != null
          ? Math.max(0, Math.ceil((trialEnds - now) / (24 * 60 * 60 * 1000)))
          : null,
      isTrialExpired,
      lifecycleStage: null,
      trialProgressPct: null,
      limits: {
        maxUsers: limits.maxUsers,
        maxWarehouses: limits.maxWarehouses,
        maxSkus: limits.maxSkus,
        maxIntegrations: limits.maxIntegrations,
      },
      features: {
        reports: allows('reports'),
        purchaseOrders: allows('purchase_orders'),
        rfqs: allows('rfqs'),
        contracts: allows('contracts'),
        salesOrders: allows('sales_orders'),
        salesQuotations: allows('sales_quotations'),
        invoices: allows('invoices'),
        payments: allows('payments'),
        supplierPortal: allows('supplier_portal'),
        integrations: allows('integrations'),
        api: allows('api'),
        vendorPortal: allows('vendor_portal'),
        auditRbac: allows('audit_rbac'),
        backups: keepsWhenEnded('backups'),
        accounting: allows('accounting'),
        pos: allows('pos'),
        accountingStandard: allows('accounting_standard'),
        accountingAdvanced: allows('accounting_advanced'),
        gstReturns: allows('gst_returns'),
        einvoicing: allows('einvoicing'),
        enterpriseReports: allows('enterprise_reports'),
        customization: allows('customization'),
        backupAutomation: allows('backup_automation'),
        reportExport: keepsWhenEnded('report_export'),
      },
    };
  }

  private readonly writeBlockCache = new Map<string, { at: number; reason: string | null; endsAt: Date | null }>();

  /**
   * Why this company may not create or change data right now (null = it may).
   * A paid plan becomes read-only once `subscriptionEndsAt` is more than
   * SUBSCRIPTION_GRACE_DAYS (default 3) in the past, or when it is marked
   * EXPIRED/SUSPENDED; an ended trial is read-only straight away. Companies
   * with no end date recorded are never blocked. Cached briefly because the
   * guard runs on every write request.
   */
  async writeBlockReason(companyId: string): Promise<string | null> {
    return (await this.writeBlock(companyId)).reason;
  }

  /** Whether the plan or trial ended less than 30 days ago. Without a known end, or with one still to come, it did not. */
  async endedLately(companyId: string): Promise<boolean> {
    const { endsAt } = await this.writeBlock(companyId);
    const since = endsAt ? Date.now() - endsAt.getTime() : -1;
    return since >= 0 && since < CHECK_INS_AFTER_END_MS;
  }

  private async writeBlock(companyId: string): Promise<{ reason: string | null; endsAt: Date | null }> {
    const cached = this.writeBlockCache.get(companyId);
    if (cached && Date.now() - cached.at < 60_000) return cached;

    // Called from SubscriptionWriteGuard, before the tenant context exists, so the
    // lookup runs in this company's own context rather than with RLS bypassed.
    const company = await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () =>
      await this.prisma.company.findUnique({
        where: { id: companyId },
        select: {
          subscriptionPlan: true,
          billingCycle: true,
          subscriptionStatus: true,
          trialStartsAt: true,
          trialEndsAt: true,
          subscriptionEndsAt: true,
        },
      }),
    );
    let reason: string | null = null;
    if (company) {
      const graceDays = Number(process.env.SUBSCRIPTION_GRACE_DAYS ?? 3);
      const graceMs = (Number.isFinite(graceDays) && graceDays >= 0 ? graceDays : 3) * 24 * 60 * 60 * 1000;
      if (company.subscriptionPlan === SubscriptionPlan.TRIAL) {
        if (this.toSnapshot(company).isTrialExpired) {
          reason = `Your ${trialLengthDays(company)}-day trial has ended. Your data is read-only until you upgrade.`;
        }
      } else if (
        company.subscriptionStatus === SubscriptionStatus.EXPIRED ||
        company.subscriptionStatus === SubscriptionStatus.SUSPENDED ||
        (company.subscriptionEndsAt && company.subscriptionEndsAt.getTime() + graceMs < Date.now())
      ) {
        reason = 'Your subscription has expired. Your data is read-only until you renew.';
      }
    }
    const endsAt = (company?.subscriptionPlan === SubscriptionPlan.TRIAL ? company.trialEndsAt : company?.subscriptionEndsAt) ?? null;
    const found = { at: Date.now(), reason, endsAt };
    this.writeBlockCache.set(companyId, found);
    return found;
  }

  /** Drop the cached read-only state and plan after a plan change. */
  clearWriteBlockCache(companyId: string): void {
    this.writeBlockCache.delete(companyId);
    this.planCache.delete(companyId);
  }

  private readonly planCache = new Map<string, { at: number; plan: SubscriptionPlan | null; grants: FeatureGrantRow[] }>();

  /**
   * The company's plan and its feature grants, cached together for 60s like writeBlockReason (one lookup, so grants
   * add no query per request). Called from PlanFeatureGuard before the tenant context exists, so the lookup runs in
   * the company's own context. Grants are filtered by their end date when read, so one that ends mid-cache closes on
   * time. A grant change calls clearWriteBlockCache. Plan is null when the company does not exist.
   */
  async entitlements(companyId: string): Promise<{ plan: SubscriptionPlan | null; grants: ReadonlySet<PlanFeature> }> {
    let cached = this.planCache.get(companyId);
    if (!cached || Date.now() - cached.at >= 60_000) {
      const company = await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () =>
        await this.prisma.company.findUnique({
          where: { id: companyId },
          select: { subscriptionPlan: true, featureGrants: { where: { revokedAt: null }, select: { feature: true, endsAt: true, revokedAt: true } } },
        }),
      );
      cached = { at: Date.now(), plan: company?.subscriptionPlan ?? null, grants: company?.featureGrants ?? [] };
      this.planCache.set(companyId, cached);
    }
    return { plan: cached.plan, grants: grantedFeatures(cached.grants) };
  }

  /** The company's plan (see entitlements). */
  async currentPlan(companyId: string): Promise<SubscriptionPlan | null> {
    return (await this.entitlements(companyId)).plan;
  }

  /** Whether the company's plan, or a grant to it, includes `feature`. The tier check only; the subscription state is separate. */
  async isEntitled(companyId: string, feature: PlanFeature): Promise<boolean> {
    const { plan, grants } = await this.entitlements(companyId);
    return plan !== null && entitledTo(plan, feature, grants);
  }

  /**
   * How many documents of `kind` the company has made, for the trial's document caps
   * (TRIAL_DOCUMENT_CAPS). Opening documents and journal entries made by tools are not
   * counted. Runs in the company's own context, like currentPlan.
   */
  async trialDocumentCount(companyId: string, kind: TrialDocumentKind): Promise<number> {
    return TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => {
      const shop = { shop: { companyId } };
      switch (kind) {
        case 'invoices':
          return (await this.prisma.invoiceHeader.count({ where: { ...shop, isOpening: false } })) + (await this.prisma.creditNote.count({ where: shop }));
        case 'sales_orders':
          // Counter sales write an order of their own, so they count here as well as under invoices: the trial's
          // 100 counter bills therefore also fill the 100 sales orders, which is the same moment either cap bites.
          return this.prisma.salesOrderHeader.count({ where: shop });
        case 'purchase_orders':
          return this.prisma.purchaseOrderHeader.count({ where: shop });
        case 'supplier_bills':
          return this.prisma.supplierBillHeader.count({ where: { ...shop, isOpening: false } });
        case 'payments':
          return (
            (await this.prisma.paymentReceipt.count({ where: shop })) +
            (await this.prisma.supplierPayment.count({ where: shop })) +
            (await this.prisma.paymentEntry.count({ where: { companyId } }))
          );
        case 'journal_entries':
          return this.prisma.journalEntry.count({ where: { companyId, generatedBy: null } });
        case 'bank_accounts':
          return this.prisma.companyBankAccount.count({ where: { companyId } });
        case 'fiscal_years':
          return this.prisma.fiscalYear.count({ where: { companyId } });
      }
    });
  }

  /**
   * Refuses a document of `kind` when the company is on the trial and has made as many as the trial allows
   * (TRIAL_DOCUMENT_CAPS): what PlanFeatureGuard does for the routes, for callers that do not go through a route
   * (the assistant's create tools). Paid plans are not capped.
   */
  async assertTrialDocumentCap(companyId: string | null | undefined, kind: TrialDocumentKind): Promise<void> {
    if (!companyId) return;
    if ((await this.currentPlan(companyId)) !== SubscriptionPlan.TRIAL) return;
    const { limit, label } = TRIAL_DOCUMENT_CAPS[kind];
    if ((await this.trialDocumentCount(companyId, kind)) >= limit) {
      throw new ForbiddenException({
        code: 'PLAN_LIMIT_REACHED',
        message: `The trial allows up to ${limit} ${label}. Subscribe to add more.`,
        details: { limit, plan: 'TRIAL', document: kind },
      });
    }
  }

  async assertActiveSubscription(companyId: string, tx?: Prisma.TransactionClient): Promise<void> {
    const company = await (tx ?? this.prisma).company.findUnique({ where: { id: companyId } });
    if (!company) throw new NotFoundException('Company not found');
    const blocked = await this.writeBlockReason(companyId);
    if (blocked) throw new ForbiddenException(blocked);
    if (company.subscriptionStatus === SubscriptionStatus.SUSPENDED) throw new ForbiddenException('Subscription is suspended. Contact support.');
    const snap = this.toSnapshot(company);
    if (snap.isTrialExpired) {
      throw new ForbiddenException(
        `Your ${trialLengthDays(company)}-day trial has ended. Upgrade to continue using SoftdigitIMS.`,
      );
    }
    if (
      company.subscriptionStatus === SubscriptionStatus.EXPIRED &&
      company.subscriptionPlan !== SubscriptionPlan.TRIAL
    ) {
      throw new ForbiddenException('Your subscription has expired. Please renew to continue.');
    }
  }

  async assertFeature(companyId: string, feature: Parameters<typeof planAllowsFeature>[1]): Promise<void> {
    await this.assertActiveSubscription(companyId);
    const company = await this.prisma.company.findUnique({ where: { id: companyId } });
    if (!company) throw new NotFoundException('Company not found');
    if (!entitledTo(company.subscriptionPlan, feature, (await this.entitlements(companyId)).grants)) {
      throw featureRefusal(feature, company.subscriptionPlan);
    }
  }

  /**
   * For taking data out (manual backups): the plan's tier decides, and an ended plan or trial does not matter (the
   * workspace is read-only, not locked). A suspended workspace stays closed.
   */
  async assertFeatureWhileEnded(companyId: string, feature: Parameters<typeof planAllowsFeature>[1]): Promise<void> {
    const company = await this.prisma.company.findUnique({ where: { id: companyId } });
    if (!company) throw new NotFoundException('Company not found');
    if (company.subscriptionStatus === SubscriptionStatus.SUSPENDED) throw new ForbiddenException('Subscription is suspended. Contact support.');
    if (!entitledTo(company.subscriptionPlan, feature, (await this.entitlements(companyId)).grants)) {
      throw featureRefusal(feature, company.subscriptionPlan);
    }
  }

  async assertFeatureForShop(shopId: string, feature: Parameters<typeof planAllowsFeature>[1]): Promise<void> {
    const shop = await this.prisma.shop.findUnique({
      where: { id: shopId },
      select: { companyId: true },
    });
    if (!shop?.companyId) {
      throw new NotFoundException('Shop not found or missing company');
    }
    await this.assertFeature(shop.companyId, feature);
  }

  /**
   * Serialises plan-limit checks for one company and resource until `tx` ends.
   * Callers check and create in the same transaction, so of two concurrent
   * creates the second waits here and then counts the first one's row.
   */
  private async lockLimit(tx: Prisma.TransactionClient | undefined, kind: 'users' | 'warehouses' | 'skus', companyId: string) {
    if (!tx) return;
    const key = `plan-limit:${kind}:${companyId}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  }

  /**
   * Pass the transaction that creates the user, so the check and the create can't race, and the role
   * the person gets: a staff login takes no paid place and only needs an active subscription.
   */
  async assertUserLimit(companyId: string, tx?: Prisma.TransactionClient, role?: RoleName): Promise<void> {
    await this.assertActiveSubscription(companyId, tx);
    if (role === RoleName.STAFF) return;
    const company = await (tx ?? this.prisma).company.findUnique({ where: { id: companyId } });
    if (!company) return;
    const max = limitsFor(company.subscriptionPlan, await loadLimitOverride(tx ?? this.prisma, companyId)).maxUsers;
    if (max == null) return;
    await this.lockLimit(tx, 'users', companyId);
    const count = await (tx ?? this.prisma).user.count({
      // Seats = the company's ACTIVE members without staff logins; removed and suspended people free theirs.
      where: { ...memberOf(companyId), deletedAt: null },
    });
    if (count >= max) {
      throw limitRefusal(`Your plan allows ${max === 1 ? 'only 1 user' : `up to ${max} users`}. Upgrade to add more.`, max, company.subscriptionPlan);
    }
  }

  /** Pass the transaction that creates the shop, so the check and the create can't race. */
  async assertWarehouseLimit(companyId: string, tx?: Prisma.TransactionClient): Promise<void> {
    await this.assertActiveSubscription(companyId, tx);
    const company = await (tx ?? this.prisma).company.findUnique({ where: { id: companyId } });
    if (!company) return;
    const max = limitsFor(company.subscriptionPlan, await loadLimitOverride(tx ?? this.prisma, companyId)).maxWarehouses;
    if (max == null) return;
    await this.lockLimit(tx, 'warehouses', companyId);
    const count = await (tx ?? this.prisma).shop.count({ where: { companyId } });
    if (count >= max) {
      throw limitRefusal(`Your plan allows ${max === 1 ? 'only 1 warehouse' : `up to ${max} warehouses`}. Upgrade to add more.`, max, company.subscriptionPlan);
    }
  }

  /**
   * Pass the transaction that creates the product, so the check and the create
   * can't race and rows created earlier in the same transaction (bulk import) count.
   */
  async assertSkuLimit(companyId: string, tx?: Prisma.TransactionClient): Promise<void> {
    await this.assertActiveSubscription(companyId, tx);
    const company = await (tx ?? this.prisma).company.findUnique({ where: { id: companyId } });
    if (!company) return;
    const max = limitsFor(company.subscriptionPlan, await loadLimitOverride(tx ?? this.prisma, companyId)).maxSkus;
    if (max == null) return;
    await this.lockLimit(tx, 'skus', companyId);
    // Each product counts once, whatever number of shops stock it.
    const count = await countActiveSkus(tx ?? this.prisma, companyId);
    if (count >= max) {
      throw limitRefusal(`Your plan allows up to ${max} SKUs. Upgrade to add more products.`, max, company.subscriptionPlan);
    }
  }

  /**
   * The period a payment buys and the company columns it sets, read from the order's own record (its change mode and
   * bonus months, fixed when the order was made): activation never prices anything again. With the switch off every
   * order is 'legacy' and this reproduces the old rule exactly.
   */
  async paidPeriodFor(
    tx: Prisma.TransactionClient,
    companyId: string,
    payment: { plan: SubscriptionPlan; billingCycle: BillingCycle; changeMode?: string | null; bonusMonths?: number | null },
    now: Date,
  ): Promise<{ period: PaidPeriod; mode: ChangeMode; data: Prisma.CompanyUncheckedUpdateInput }> {
    const company = await tx.company.findUnique({
      where: { id: companyId },
      select: { subscriptionPlan: true, subscriptionEndsAt: true },
    });
    if (!company) throw new NotFoundException('Company not found');
    const mode = (['now', 'at_renewal'].includes(payment.changeMode ?? '') ? payment.changeMode : 'legacy') as ChangeMode;
    const period = resolvePaidPeriod({
      now,
      mode,
      current: { plan: company.subscriptionPlan, endsAt: company.subscriptionEndsAt },
      plan: payment.plan,
      cycle: payment.billingCycle,
      bonusMonths: payment.bonusMonths ?? 0,
    });
    return { period, mode, data: companyPeriodData(period, payment.plan, payment.billingCycle) };
  }

  async activatePaidPlan(args: {
    companyId: string;
    plan: SubscriptionPlan;
    billingCycle: BillingCycle;
    paymentId: string;
    orderId: string;
    amountPaise: number;
  }) {
    if (args.plan === SubscriptionPlan.TRIAL) {
      throw new BadRequestException('Cannot activate trial via payment');
    }
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const company = await tx.company.findUnique({
        where: { id: args.companyId },
        select: { subscriptionPlan: true },
      });
      if (!company) {
        throw new NotFoundException('Company not found');
      }
      const order = await tx.subscriptionPayment.findUnique({
        where: { razorpayOrderId: args.orderId },
        select: { changeMode: true, bonusMonths: true },
      });
      const { period, mode, data } = await this.paidPeriodFor(
        tx,
        args.companyId,
        { plan: args.plan, billingCycle: args.billingCycle, ...order },
        now,
      );
      // A lower plan is refused, except an order made under the new rules, which starts it at renewal.
      if (mode === 'legacy' && isDowngrade(company.subscriptionPlan, args.plan)) {
        throw new BadRequestException(
          `Downgrades are not allowed. Current plan: ${company.subscriptionPlan}, requested: ${args.plan}.`,
        );
      }
      await tx.company.update({ where: { id: args.companyId }, data });
      this.clearWriteBlockCache(args.companyId);
      const { count } = await tx.subscriptionPayment.updateMany({
        where: { razorpayOrderId: args.orderId, consumedAt: null },
        data: {
          companyId: args.companyId,
          razorpayPaymentId: args.paymentId,
          status: 'paid',
          verifiedAt: now,
          consumedAt: now,
          periodStartsAt: period.startsAt,
          periodEndsAt: period.endsAt,
        },
      });
      if (count === 0) {
        throw new BadRequestException('Payment already consumed by a concurrent request');
      }
    });
    // Again after commit: a request between the clear above and the commit could
    // have cached the old read-only state for up to a minute.
    this.clearWriteBlockCache(args.companyId);
  }

  /**
   * Applies a paid order that was created for a specific organisation (the
   * in-app upgrade checkout), so the plan activates even if the browser never
   * calls /billing/upgrade. Returns the company id when this call activated it.
   */
  /**
   * Whether `orderId` belongs to a Google onboarding session, which has its own
   * expiry, identity, membership and amount checks and must not be applied here.
   * signup_intents is platform data (RLS: system access only), so this looks
   * with system access: inside a tenant's request it would otherwise see nothing
   * and let the payment through this path.
   */
  async isOnboardingOrder(orderId: string): Promise<boolean> {
    const intent = await TenantContext.runWithSystemAccess(() =>
      this.prisma.signupIntent.findUnique({ where: { orderId }, select: { id: true } }),
    );
    return intent !== null;
  }

  async applyBoundPayment(orderId: string, paymentId: string): Promise<string | null> {
    if (await this.isOnboardingOrder(orderId)) return null;
    const payment = await this.prisma.subscriptionPayment.findUnique({
      where: { razorpayOrderId: orderId },
    });
    if (!payment?.companyId || payment.consumedAt || payment.status !== 'paid') return null;
    try {
      await this.activatePaidPlan({
        companyId: payment.companyId,
        plan: payment.plan,
        billingCycle: payment.billingCycle,
        paymentId,
        orderId,
        amountPaise: payment.amountPaise,
      });
      return payment.companyId;
    } catch (err) {
      // Already applied by a concurrent request, or no longer valid (a
      // downgrade): the upgrade endpoint reports those to the user.
      if (err instanceof BadRequestException) return null;
      throw err;
    }
  }

  async startTrial(companyId: string, newPricing = false) {
    const now = new Date();
    await this.prisma.company.update({
      where: { id: companyId },
      data: {
        subscriptionPlan: SubscriptionPlan.TRIAL,
        subscriptionStatus: SubscriptionStatus.ACTIVE,
        trialStartsAt: now,
        trialEndsAt: trialEndDate(now, newPricing),
        billingCycle: null,
        subscriptionEndsAt: null,
      },
    });
  }

  async consumeVerifiedPayment(orderId: string, companyId: string) {
    const payment = await this.prisma.subscriptionPayment.findUnique({
      where: { razorpayOrderId: orderId },
    });
    if (!payment || payment.status !== 'paid' || payment.consumedAt) {
      throw new BadRequestException('Invalid or already used payment');
    }
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const { period, data } = await this.paidPeriodFor(tx, companyId, payment, now);
      await tx.company.update({ where: { id: companyId }, data });
      await tx.subscriptionPayment.update({
        where: { id: payment.id },
        data: { companyId, consumedAt: now, periodStartsAt: period.startsAt, periodEndsAt: period.endsAt },
      });
      this.clearWriteBlockCache(companyId);
    });
    this.clearWriteBlockCache(companyId);
  }
}
