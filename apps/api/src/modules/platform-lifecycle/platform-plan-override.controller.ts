import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuditAction } from '@prisma/client';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import type { RequestUser } from '@/common/types/request-user';
import { OfflinePaymentService } from '../billing/offline-payment.service';
import { PlanOverrideService } from '../billing/plan-override.service';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PlatformAuditService } from '../platform/platform-audit.service';
import { EnterpriseTermsService } from './enterprise-terms.service';
import { ClearPlanOverrideDto, RecordOfflinePaymentDto, SetPlanOverrideDto } from './platform-lifecycle.dto';

/** The record as the workspace's audit copy holds it: the internal note stays on the platform trail. */
const forWorkspace = <T extends object>(record: T | null) => (record ? { ...record, notes: undefined } : undefined);

/**
 * Enterprise in the Control Center: one customer's own limits, label and agreed price, and payments that arrived by
 * bank transfer. Every change needs a reason and a per-dialog requestId and is audited.
 */
@ApiTags('platform')
@ApiBearerAuth()
@Controller('platform/tenants/:companyId')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: 60 } })
export class PlatformPlanOverrideController {
  constructor(
    private readonly overrides: PlanOverrideService,
    private readonly offline: OfflinePaymentService,
    private readonly platformAudit: PlatformAuditService,
    private readonly terms: EnterpriseTermsService,
  ) {}

  @Get('plan-override')
  @ApiOperation({ summary: "A tenant's Enterprise record, the limits in force and what it uses against them" })
  summary(@Param('companyId', ParseUUIDPipe) companyId: string) {
    return this.overrides.summary(companyId);
  }

  @Get('plan-override/history')
  @ApiOperation({ summary: 'Every change of the Enterprise terms: before, after, reason, who, and how many people were told' })
  history(@Param('companyId', ParseUUIDPipe) companyId: string) {
    return this.terms.history(companyId);
  }

  @Put('plan-override')
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Set or replace the Enterprise limits, label and agreed yearly price' })
  async set(@CurrentUser() admin: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Body() dto: SetPlanOverrideDto) {
    const { before, after, changed } = await this.overrides.set(companyId, dto, admin.email);
    if (changed) {
      await this.platformAudit.logPlatformAction({
        userId: admin.id,
        adminEmail: admin.email,
        companyId,
        action: 'platform_plan_override_set',
        entityType: 'CompanyPlanOverride',
        entityId: companyId,
        reason: dto.reason,
        auditAction: before ? AuditAction.UPDATE : AuditAction.CREATE,
        oldValues: (before ?? undefined) as unknown as Record<string, unknown> | undefined,
        extra: { override: after },
        tenantValues: { oldValues: forWorkspace(before), extra: { override: forWorkspace(after) } },
      });
      // Release 13: kept in the terms history, and the workspace is told.
      await this.terms.record({ companyId, change: 'set', before, after, reason: dto.reason, adminEmail: admin.email });
    }
    return { ...(await this.overrides.summary(companyId)), changed };
  }

  @Delete('plan-override')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Remove the Enterprise record: the tenant returns to its plan limits and price' })
  async clear(@CurrentUser() admin: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Body() dto: ClearPlanOverrideDto) {
    const { before, changed } = await this.overrides.clear(companyId);
    if (changed) {
      await this.platformAudit.logPlatformAction({
        userId: admin.id,
        adminEmail: admin.email,
        companyId,
        action: 'platform_plan_override_clear',
        entityType: 'CompanyPlanOverride',
        entityId: companyId,
        reason: dto.reason,
        auditAction: AuditAction.DELETE,
        oldValues: before as unknown as Record<string, unknown>,
        tenantValues: { oldValues: forWorkspace(before) },
      });
      await this.terms.record({ companyId, change: 'clear', before, after: null, reason: dto.reason, adminEmail: admin.email });
    }
    return { ...(await this.overrides.summary(companyId)), changed };
  }

  @Post('billing/offline-payment')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: 'Record a bank-transfer payment: activates the plan and issues the GST invoice' })
  async recordOffline(@CurrentUser() admin: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Body() dto: RecordOfflinePaymentDto) {
    const result = await this.offline.record(
      companyId,
      {
        requestId: dto.requestId,
        plan: dto.plan,
        billingCycle: dto.billingCycle,
        netPaise: dto.netPaise,
        gstPercent: dto.gstPercent,
        reference: dto.reference,
        receivedOn: new Date(dto.receivedOn),
        billingDetails: dto.billingDetails ?? null,
      },
      admin.email,
    );
    if (!result.replayed) {
      await this.platformAudit.logPlatformAction({
        userId: admin.id,
        adminEmail: admin.email,
        companyId,
        action: 'platform_offline_payment_record',
        entityType: 'SubscriptionPayment',
        entityId: result.paymentId,
        reason: dto.reason,
        auditAction: AuditAction.CREATE,
        extra: { plan: dto.plan, billingCycle: dto.billingCycle, netPaise: dto.netPaise, reference: dto.reference, receivedOn: dto.receivedOn },
      });
    }
    return result;
  }
}
