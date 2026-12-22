import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuditAction, SubscriptionPlan } from '@prisma/client';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { PLAN_FEATURE_KEYS } from '@/common/plans/feature-grants';
import {
  BUSINESS_RELAY_DAILY_CAP,
  CUSTOM_FIELDS_PER_MODULE,
  getTrialDays,
  IMPORT_LIMITS,
  PLAN_LIMITS,
  planAllowanceCents,
  planAllowsFeature,
  TRIAL_DOCUMENT_CAPS,
  WORKSPACE_MAIL_DAILY_CAP,
} from '@/common/plans/plan-config';
import { TenantContext } from '@/common/tenant/tenant-context';
import type { RequestUser } from '@/common/types/request-user';
import { PrismaService } from '@/prisma/prisma.service';
import { FeatureGrantService } from '../billing/feature-grant.service';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PlatformAuditService } from '../platform/platform-audit.service';
import { GrantFeatureDto, RevokeFeatureDto } from './platform-lifecycle.dto';

const PLANS = [SubscriptionPlan.TRIAL, SubscriptionPlan.PRO, SubscriptionPlan.PLUS] as const;
/** Settings on the server that change what a plan gives without a deploy. Only names and values that are not secrets. */
const PLAN_ENV = ['TRIAL_DAYS', 'TRIAL_NURTURE_DAYS', 'SUBSCRIPTION_GRACE_DAYS', 'AI_ALLOWANCE_CENTS_TRIAL', 'AI_ALLOWANCE_CENTS_PRO', 'AI_ALLOWANCE_CENTS_PLUS'] as const;

/** The plans as the server enforces them (read only), and features unlocked for one shop as a deal. */
@ApiTags('platform')
@ApiBearerAuth()
@Controller('platform')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: 60 } })
export class PlatformFeatureGrantsController {
  constructor(
    private readonly grants: FeatureGrantService,
    private readonly prisma: PrismaService,
    private readonly platformAudit: PlatformAuditService,
  ) {}

  @Get('plans')
  @ApiOperation({ summary: 'Plans page: features by plan, limits, trial caps, AI credits and any server override in force (read only)' })
  async plans() {
    const [enterprise, grants] = await TenantContext.runWithSystemAccess(() =>
      Promise.all([
        this.prisma.companyPlanOverride.count(),
        this.prisma.companyFeatureGrant.count({ where: { revokedAt: null, OR: [{ endsAt: null }, { endsAt: { gt: new Date() } }] } }),
      ]),
    );
    return {
      plans: PLANS,
      features: PLAN_FEATURE_KEYS.map((feature) => ({ feature, plans: Object.fromEntries(PLANS.map((p) => [p, planAllowsFeature(p, feature)])) })),
      limits: Object.fromEntries(PLANS.map((p) => [p, PLAN_LIMITS[p]])),
      trial: { daysNow: getTrialDays(false), daysNewPricing: getTrialDays(true), documentCaps: TRIAL_DOCUMENT_CAPS },
      aiAllowanceCents: Object.fromEntries(PLANS.map((p) => [p, planAllowanceCents(p)])),
      imports: IMPORT_LIMITS,
      customFieldsPerModule: CUSTOM_FIELDS_PER_MODULE,
      mailPerDay: { workspaceAddress: WORKSPACE_MAIL_DAILY_CAP, platformRelay: BUSINESS_RELAY_DAILY_CAP },
      serverOverrides: PLAN_ENV.filter((name) => process.env[name]?.trim()).map((name) => ({ name, value: process.env[name]!.trim() })),
      perShop: { enterpriseRecords: enterprise, featureGrantsInForce: grants },
    };
  }

  @Get('tenants/:companyId/feature-grants')
  @ApiOperation({ summary: "Every feature for one shop: whether its plan includes it, and its grant if any" })
  list(@Param('companyId', ParseUUIDPipe) companyId: string) {
    return this.grants.list(companyId);
  }

  @Post('tenants/:companyId/feature-grants')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Unlock one feature for this shop as a deal, with a reason and an optional end date' })
  async grant(@CurrentUser() admin: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Body() dto: GrantFeatureDto) {
    const { replayed, value } = await this.grants.grant(companyId, dto, admin.id, admin.email);
    if (!replayed) {
      const extra = { feature: dto.feature, endsAt: dto.endsAt ?? null, plan: value.plan };
      await this.platformAudit.logPlatformAction({
        userId: admin.id,
        adminEmail: admin.email,
        companyId,
        action: 'platform_feature_grant',
        entityType: 'CompanyFeatureGrant',
        entityId: value.grantId,
        reason: dto.reason,
        auditAction: value.before ? AuditAction.UPDATE : AuditAction.CREATE,
        oldValues: value.before ?? undefined,
        extra,
        // Why the grant was given stays internal, so the copy's "before" leaves it out.
        tenantValues: { oldValues: value.before ? { ...value.before, reason: undefined } : undefined, extra },
      });
    }
    return { replayed, ...(await this.grants.list(companyId)) };
  }

  @Post('tenants/:companyId/feature-grants/:feature/revoke')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Close a feature grant now' })
  async revoke(@CurrentUser() admin: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Param('feature') feature: string, @Body() dto: RevokeFeatureDto) {
    const { replayed, value } = await this.grants.revoke(companyId, feature, dto, admin.id, admin.email);
    if (!replayed && value.changed) {
      await this.platformAudit.logPlatformAction({
        userId: admin.id,
        adminEmail: admin.email,
        companyId,
        action: 'platform_feature_grant_revoke',
        entityType: 'CompanyFeatureGrant',
        entityId: value.grantId,
        reason: dto.reason,
        auditAction: AuditAction.UPDATE,
        extra: { feature },
      });
    }
    return { replayed, changed: value.changed, ...(await this.grants.list(companyId)) };
  }
}
