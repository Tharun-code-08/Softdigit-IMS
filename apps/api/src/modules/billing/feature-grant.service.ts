import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { SubscriptionPlan } from '@prisma/client';
import { grantedFeatures, isPlanFeature, PLAN_FEATURE_KEYS } from '../../common/plans/feature-grants';
import { planAllowsFeature, type PlanFeature } from '../../common/plans/plan-config';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import { runOnce } from '../platform/platform-once';
import { SubscriptionService } from './subscription.service';

export type GrantInput = { feature: string; reason: string; endsAt?: string | null; requestId: string };

/**
 * Features unlocked for one workspace as a deal. Written only by platform admins (the controller audits); every plan
 * check reads them through SubscriptionService.entitlements, whose cache is cleared here on every change so the shop
 * sees the change at once on this server (and within 60 seconds on any other).
 */
@Injectable()
export class FeatureGrantService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptions: SubscriptionService,
  ) {}

  private sys<T>(fn: () => Promise<T>) {
    return TenantContext.runWithSystemAccess(fn);
  }

  /** Every feature with whether the plan includes it, and the grant (in force, ended or revoked) for this shop. */
  list(companyId: string, now = new Date()) {
    return this.sys(async () => {
      const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { subscriptionPlan: true } });
      if (!company) throw new NotFoundException('That tenant does not exist.');
      const rows = await this.prisma.companyFeatureGrant.findMany({ where: { companyId }, orderBy: { createdAt: 'desc' } });
      const inForce = grantedFeatures(rows, now);
      return {
        plan: company.subscriptionPlan,
        features: PLAN_FEATURE_KEYS.map((feature) => {
          const row = rows.find((r) => r.feature === feature) ?? null;
          return {
            feature,
            inPlan: planAllowsFeature(company.subscriptionPlan, feature),
            granted: inForce.has(feature),
            grant: row && {
              id: row.id,
              reason: row.reason,
              endsAt: row.endsAt?.toISOString() ?? null,
              grantedByEmail: row.grantedByEmail,
              createdAt: row.createdAt.toISOString(),
              updatedAt: row.updatedAt.toISOString(),
              revokedAt: row.revokedAt?.toISOString() ?? null,
              revokedByEmail: row.revokedByEmail,
              state: row.revokedAt ? 'revoked' : row.endsAt && row.endsAt <= now ? 'ended' : 'active',
            },
          };
        }),
      };
    });
  }

  /** Grants (or re-grants) one feature. Refused when the plan already includes it, or the end date is not in the future. */
  grant(companyId: string, input: GrantInput, adminId: string, adminEmail: string, now = new Date()) {
    if (!isPlanFeature(input.feature)) throw new BadRequestException({ code: 'UNKNOWN_FEATURE', message: `Unknown feature "${input.feature}".` });
    const feature: PlanFeature = input.feature;
    const endsAt = input.endsAt ? new Date(input.endsAt) : null;
    if (endsAt && endsAt.getTime() <= now.getTime()) throw new BadRequestException({ code: 'END_IN_PAST', message: 'The end date must be in the future.' });
    return runOnce(this.prisma, { scope: 'platform_feature_grant', requestId: input.requestId, payload: { companyId, ...input }, adminId }, async (tx) => {
      const company = await tx.company.findUnique({ where: { id: companyId }, select: { subscriptionPlan: true } });
      if (!company) throw new NotFoundException('That tenant does not exist.');
      if (planAllowsFeature(company.subscriptionPlan, feature)) {
        throw new BadRequestException({ code: 'ALREADY_IN_PLAN', message: 'The shop’s plan already includes this feature.' });
      }
      const before = await tx.companyFeatureGrant.findUnique({ where: { companyId_feature: { companyId, feature } } });
      const row = await tx.companyFeatureGrant.upsert({
        where: { companyId_feature: { companyId, feature } },
        create: { companyId, feature, reason: input.reason.trim(), endsAt, grantedByEmail: adminEmail },
        update: { reason: input.reason.trim(), endsAt, grantedByEmail: adminEmail, revokedAt: null, revokedByEmail: null },
      });
      return { before: before && { reason: before.reason, endsAt: before.endsAt?.toISOString() ?? null, revokedAt: before.revokedAt?.toISOString() ?? null }, grantId: row.id, plan: company.subscriptionPlan as SubscriptionPlan };
    }).then((r) => {
      this.subscriptions.clearWriteBlockCache(companyId);
      return r;
    });
  }

  /** Closes a grant now. A grant already closed is reported unchanged. */
  revoke(companyId: string, feature: string, input: { reason: string; requestId: string }, adminId: string, adminEmail: string) {
    if (!isPlanFeature(feature)) throw new BadRequestException({ code: 'UNKNOWN_FEATURE', message: `Unknown feature "${feature}".` });
    return runOnce(this.prisma, { scope: 'platform_feature_grant_revoke', requestId: input.requestId, payload: { companyId, feature, reason: input.reason }, adminId }, async (tx) => {
      const row = await tx.companyFeatureGrant.findUnique({ where: { companyId_feature: { companyId, feature } } });
      if (!row) throw new NotFoundException('This shop has no grant for that feature.');
      if (row.revokedAt) return { changed: false, grantId: row.id };
      await tx.companyFeatureGrant.update({ where: { id: row.id }, data: { revokedAt: new Date(), revokedByEmail: adminEmail } });
      return { changed: true, grantId: row.id };
    }).then((r) => {
      this.subscriptions.clearWriteBlockCache(companyId);
      return r;
    });
  }
}
