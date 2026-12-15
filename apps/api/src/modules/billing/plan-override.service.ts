import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, SubscriptionPlan } from '@prisma/client';
import { limitsFor } from '../../common/plans/plan-override';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import { BillingQuoteService } from './billing-quote.service';
import { SubscriptionService } from './subscription.service';

export type PlanOverrideInput = {
  label?: string | null;
  maxUsers?: number | null;
  maxShops?: number | null;
  maxSkus?: number | null;
  maxIntegrations?: number | null;
  agreedYearlyPaise?: number | null;
  notes?: string | null;
};

const FIELDS = ['label', 'maxUsers', 'maxShops', 'maxSkus', 'maxIntegrations', 'agreedYearlyPaise', 'notes'] as const;

/**
 * Enterprise: one customer's own limits, label and yearly price on top of the Growth plan. Written only by platform
 * admins (the controller audits each change); the workspace itself only ever reads its limits through
 * SubscriptionService. An override counts on the Growth plan only, so `effective` says whether it applies today.
 */
@Injectable()
export class PlanOverrideService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly quotes: BillingQuoteService,
    private readonly subscriptions: SubscriptionService,
  ) {}

  private sys<T>(fn: () => Promise<T>) {
    return TenantContext.runWithSystemAccess(fn);
  }

  /** The override, the limits in force today, and what the workspace uses against them. */
  summary(companyId: string) {
    return this.sys(async () => {
      const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { id: true, subscriptionPlan: true } });
      if (!company) throw new NotFoundException('That tenant does not exist.');
      const override = await this.prisma.companyPlanOverride.findUnique({ where: { companyId } });
      const limits = limitsFor(company.subscriptionPlan, override);
      return {
        plan: company.subscriptionPlan,
        override,
        effective: Boolean(override) && company.subscriptionPlan === SubscriptionPlan.PLUS,
        limits,
        usage: await this.quotes.usage(companyId),
      };
    });
  }

  /** Creates or replaces the override. Returns what it was and is, and whether anything changed (nothing to audit if not). */
  set(companyId: string, input: PlanOverrideInput, adminEmail: string) {
    return this.sys(async () => {
      const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { id: true } });
      if (!company) throw new NotFoundException('That tenant does not exist.');
      const before = await this.prisma.companyPlanOverride.findUnique({ where: { companyId } });
      const data = Object.fromEntries(FIELDS.map((f) => [f, input[f] ?? null])) as Required<PlanOverrideInput>;
      const changed = !before || FIELDS.some((f) => (before[f] ?? null) !== data[f]);
      if (!changed) return { before, after: before!, changed: false };
      const after = await this.prisma.companyPlanOverride.upsert({
        where: { companyId },
        create: { companyId, ...data, updatedByEmail: adminEmail },
        update: { ...data, updatedByEmail: adminEmail },
      });
      this.subscriptions.clearWriteBlockCache(companyId);
      return { before, after, changed: true };
    });
  }

  /** Removes the override: the workspace goes back to its plan's own limits and price. */
  clear(companyId: string) {
    return this.sys(async () => {
      const before = await this.prisma.companyPlanOverride.findUnique({ where: { companyId } });
      if (!before) return { before: null, changed: false };
      await this.prisma.companyPlanOverride.delete({ where: { companyId } });
      this.subscriptions.clearWriteBlockCache(companyId);
      return { before, changed: true };
    });
  }

  /** Release 13: keeps one change of the Enterprise terms, and how many people the notice went to. */
  recordHistory(args: { companyId: string; change: 'set' | 'clear'; before: Record<string, unknown> | null; after: Record<string, unknown> | null; reason: string; changedByEmail: string; noticeSentTo: number }) {
    return this.sys(() =>
      this.prisma.companyPlanOverrideHistory.create({
        data: {
          companyId: args.companyId,
          change: args.change,
          before: (args.before ?? Prisma.DbNull) as Prisma.InputJsonValue,
          after: (args.after ?? Prisma.DbNull) as Prisma.InputJsonValue,
          reason: args.reason,
          changedByEmail: args.changedByEmail,
          noticeSentTo: args.noticeSentTo,
        },
      }),
    );
  }

  history(companyId: string) {
    return this.sys(() => this.prisma.companyPlanOverrideHistory.findMany({ where: { companyId }, orderBy: { createdAt: 'desc' }, take: 100 }));
  }
}
