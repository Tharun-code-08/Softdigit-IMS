import { BadRequestException, Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../decorators/current-user.decorator';
import { AuthenticatedOnly } from '../decorators/authenticated-only.decorator';
import type { RequestUser } from '../types/request-user';
import { TenantUsageService } from './tenant-usage.service';
import { PlatformAdminGuard } from '../../modules/platform/platform-admin.guard';
import { TenantContext } from '../tenant/tenant-context';
import { operationalPoliciesSchema, policiesSchema } from './usage-policy';
import { OperationalAlertsService } from './operational-alerts.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../modules/audit/audit.service';
import { AuditAction } from '@prisma/client';

@AuthenticatedOnly('Usage summaries are further limited to tenant administrators by TenantUsageService')
@Controller('tenant-usage')
export class TenantUsageController {
  constructor(private readonly usage: TenantUsageService) {}
  @Get()
  summary(@CurrentUser() user: RequestUser, @Query('days') days?: string) { return this.usage.summary(user, days === undefined ? 30 : Number(days)); }
  @Get('alerts')
  alerts(@CurrentUser() user: RequestUser, @Query('after') after?: string) { return this.usage.alerts(user, after); }
  @Post('alerts/:id/acknowledge')
  acknowledge(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) { return this.usage.acknowledgeAlert(user, id); }
  @Get('correlations/:id')
  correlation(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) { return this.usage.correlation(user, id); }
  @Get('performance')
  performance(@CurrentUser() user: RequestUser, @Query('days') days?: string) { return this.usage.performance(user, days === undefined ? 7 : Number(days)); }
}

@AuthenticatedOnly('PlatformAdminGuard restricts aggregate operational views and quota changes')
@UseGuards(PlatformAdminGuard)
@Controller('platform/tenant-usage')
export class OperatorUsageController {
  constructor(private readonly usage: TenantUsageService, private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly operational: OperationalAlertsService) {}
  @Get(':companyId/alert-policy')
  alertPolicy(@CurrentUser() user: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string) {
    return TenantContext.runWithSystemAccess(async () => {
      await this.audit.logRequired({ companyId, userId: user.id, action: AuditAction.EXPORT_REPORT, entityType: 'OPERATOR_USAGE_ALERT_POLICY_VIEW' });
      return this.operational.policy(companyId);
    });
  }
  @Put(':companyId/alert-policy')
  updateAlertPolicy(@CurrentUser() user: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Body() body: unknown) {
    const parsed = operationalPoliciesSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('Invalid operational alert policy');
    return TenantContext.runWithSystemAccess(async () => {
      await this.prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { id: true } });
      await this.audit.logRequired({ companyId, userId: user.id, action: AuditAction.UPDATE, entityType: 'TENANT_OPERATIONAL_ALERT_POLICY', newValues: parsed.data });
      await this.prisma.$transaction(async (tx) => {
        await tx.companySetting.upsert({ where: { companyId_key: { companyId, key: 'tenant-operational-alerts-v1' } }, create: { companyId, key: 'tenant-operational-alerts-v1', value: JSON.stringify(parsed.data) }, update: { value: JSON.stringify(parsed.data) } });
        await tx.tenantUsageAlert.updateMany({ where: { companyId, category: 'operational', fingerprint: { startsWith: 'operational:' }, status: { not: 'RESOLVED' } }, data: { status: 'RESOLVED', resolvedAt: new Date() } });
      });
      return this.operational.policy(companyId);
    });
  }
  @Get()
  noisy(@CurrentUser() user: RequestUser, @Query('threshold') threshold?: string, @Query('after') after?: string) {
    return TenantContext.runWithSystemAccess(async () => {
      await this.audit.logRequired({ userId: user.id, action: AuditAction.EXPORT_REPORT, entityType: 'NOISY_TENANT_AGGREGATES' });
      return this.usage.noisyTenants(Number(threshold), after);
    });
  }
  @Get(':companyId')
  summary(@CurrentUser() user: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string) {
    return TenantContext.runWithSystemAccess(async () => {
      await this.audit.logRequired({ companyId, userId: user.id, action: AuditAction.EXPORT_REPORT, entityType: 'OPERATOR_USAGE_VIEW' });
      // Aggregates contain normalized route/type dimensions, never business payloads.
      return this.usage.summary({ ...user, companyId, role: 'ADMIN' } as RequestUser);
    });
  }
  @Get(':companyId/alerts')
  alerts(@CurrentUser() user: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Query('after') after?: string) {
    return TenantContext.runWithSystemAccess(async () => {
      await this.audit.logRequired({ companyId, userId: user.id, action: AuditAction.EXPORT_REPORT, entityType: 'OPERATOR_USAGE_ALERT_VIEW' });
      return this.usage.alerts({ ...user, companyId, role: 'ADMIN' }, after);
    });
  }
  @Post(':companyId/alerts/:id/acknowledge')
  acknowledge(@CurrentUser() user: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Param('id', ParseUUIDPipe) id: string) {
    return TenantContext.runWithSystemAccess(async () => this.usage.acknowledgeAlert({ ...user, companyId, role: 'ADMIN' }, id));
  }
  @Get(':companyId/correlations/:id')
  correlation(@CurrentUser() user: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Param('id', ParseUUIDPipe) id: string) {
    return TenantContext.runWithSystemAccess(async () => {
      await this.audit.logRequired({ companyId, userId: user.id, action: AuditAction.EXPORT_REPORT, entityType: 'OPERATOR_USAGE_CORRELATION_VIEW', entityId: id });
      return this.usage.correlation({ ...user, companyId, role: 'ADMIN' }, id);
    });
  }
  @Get(':companyId/performance')
  performance(@CurrentUser() user: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Query('days') days?: string) {
    return TenantContext.runWithSystemAccess(async () => {
      await this.audit.logRequired({ companyId, userId: user.id, action: AuditAction.EXPORT_REPORT, entityType: 'OPERATOR_USAGE_PERFORMANCE_VIEW' });
      return this.usage.performance({ ...user, companyId, role: 'ADMIN' }, days === undefined ? 7 : Number(days));
    });
  }
  @Put(':companyId/quotas')
  overrides(@CurrentUser() user: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Body() body: unknown) {
    const parsed = policiesSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('Invalid quota policy');
    const policies = parsed.data;
    return TenantContext.runWithSystemAccess(async () => {
      await this.prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { id: true } });
      await this.audit.logRequired({ companyId, userId: user.id, action: AuditAction.UPDATE, entityType: 'TENANT_QUOTA_OVERRIDE', newValues: policies });
      await this.prisma.companySetting.upsert({ where: { companyId_key: { companyId, key: 'tenant-quota-overrides-v1' } }, create: { companyId, key: 'tenant-quota-overrides-v1', value: JSON.stringify(policies) }, update: { value: JSON.stringify(policies) } });
      return { policies };
    });
  }
}
