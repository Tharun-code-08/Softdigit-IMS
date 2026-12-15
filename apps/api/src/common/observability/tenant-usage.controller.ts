import { PlatformAuditService } from '../../modules/platform/platform-audit.service';
import { BadRequestException, NotFoundException, Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../decorators/current-user.decorator';
import { AuthenticatedOnly } from '../decorators/authenticated-only.decorator';
import type { RequestUser } from '../types/request-user';
import { TenantUsageService } from './tenant-usage.service';
import { PlatformAdminGuard } from '../../modules/platform/platform-admin.guard';
import { TenantContext } from '../tenant/tenant-context';
import { operationalPoliciesSchema, policiesSchema, ratePolicySchema } from './usage-policy';
import { OperationalAlertsService } from './operational-alerts.service';
import { TenantActivityService } from './tenant-activity.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../modules/audit/audit.service';
import { AuditAction } from '@prisma/client';
import { runOnce } from '../../modules/platform/platform-once';
import { assertLimitUnchanged, LIMIT_SETTING_KEYS, limitVersion, parseLimitsChange, type LimitSetting, type LimitsChange } from './limits-change';

@AuthenticatedOnly('Usage summaries are further limited to tenant administrators by TenantUsageService')
@Controller('tenant-usage')
export class TenantUsageController {
  constructor(private readonly usage: TenantUsageService, private readonly activity: TenantActivityService) {}
  @Get('history')
  history(@CurrentUser() user: RequestUser, @Query() query: Record<string, unknown>) { return this.usage.history(user, query); }
  @Get('activity')
  activityOverview(@CurrentUser() user: RequestUser, @Query('days') days?: string) { return this.activity.overview(user, days === undefined ? 7 : Number(days)); }
  @Get('storage')
  storage(@CurrentUser() user: RequestUser, @Query('days') days?: string) { return this.activity.storage(user, days === undefined ? 7 : Number(days)); }
  @Get('operations')
  operations(@CurrentUser() user: RequestUser, @Query() query: Record<string, unknown>) { return this.activity.operations(user, query); }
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
  constructor(private readonly usage: TenantUsageService, private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly operational: OperationalAlertsService, private readonly activity: TenantActivityService, private readonly platformAudit: PlatformAuditService) {}
  /** Writes also go to the platform trail (the tenant copy is the logRequired row above each change). */
  private platformTrail(user: RequestUser, companyId: string, setting: string, newValues?: unknown, reason?: string) {
    return this.platformAudit.logPlatformAction({ userId: user.id, adminEmail: user.email, companyId, action: 'platform_tenant_usage_set', entityType: setting, entityId: companyId, auditAction: AuditAction.UPDATE, extra: newValues === undefined ? undefined : { [setting]: newValues as Record<string, unknown> }, reason, tenantCopy: false });
  }
  /**
   * One limits save (quota, rate or alert rules): refused when the setting changed since the operator read it, run
   * once per request id, then written to both trails with the reason. `extra` runs in the same transaction.
   */
  private async saveLimit<T>(user: RequestUser, companyId: string, setting: LimitSetting, entityType: string, change: LimitsChange<T>, extra?: (tx: Parameters<Parameters<typeof runOnce>[2]>[0]) => Promise<void>) {
    await this.requireTenant(companyId);
    const key = LIMIT_SETTING_KEYS[setting];
    const result = await runOnce(this.prisma, { scope: `platform_limits_${setting}`, requestId: change.requestId, payload: { companyId, value: change.value, reason: change.reason, expectedVersion: change.expectedVersion }, adminId: user.id }, async (tx) => {
      await assertLimitUnchanged(tx, companyId, setting, change.expectedVersion);
      const value = JSON.stringify(change.value);
      const row = await tx.companySetting.upsert({ where: { companyId_key: { companyId, key } }, create: { companyId, key, value }, update: { value }, select: { updatedAt: true } });
      if (extra) await extra(tx);
      return { version: row.updatedAt.toISOString() };
    });
    if (!result.replayed) {
      await this.audit.logRequired({ companyId, userId: user.id, action: AuditAction.UPDATE, entityType, newValues: { value: change.value as never, reason: change.reason } });
      await this.platformTrail(user, companyId, entityType, change.value, change.reason);
    }
    return result.value;
  }
  private async requireTenant(companyId: string) {
    const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { id: true, subscriptionPlan: true } });
    if (!company) throw new NotFoundException('Organisation not found');
    return company;
  }
  private async auditTenantAccess(input: Parameters<AuditService['logRequired']>[0] & { companyId: string }) {
    await this.requireTenant(input.companyId);
    return this.audit.logRequired(input);
  }
  @Get(':companyId/history')
  history(@CurrentUser() user: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Query() query: Record<string, unknown>) {
    return TenantContext.runWithSystemAccess(async () => {
      await this.requireTenant(companyId);
      await this.auditTenantAccess({ companyId, userId: user.id, action: AuditAction.EXPORT_REPORT, entityType: 'OPERATOR_USAGE_HISTORY_VIEW' });
      return this.usage.history({ ...user, companyId, role: 'ADMIN' }, query);
    });
  }
  @Get(':companyId/rate-policy')
  ratePolicy(@CurrentUser() user: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string) {
    return TenantContext.runWithSystemAccess(async () => {
      const company = await this.requireTenant(companyId);
      await this.auditTenantAccess({ companyId, userId: user.id, action: AuditAction.EXPORT_REPORT, entityType: 'OPERATOR_RATE_POLICY_VIEW' });
      return { policy: await this.usage.effectiveRate(companyId, company.subscriptionPlan), version: await limitVersion(this.prisma, companyId, 'rate') };
    });
  }
  @Put(':companyId/rate-policy')
  updateRatePolicy(@CurrentUser() user: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Body() body: unknown) {
    const change = parseLimitsChange(body, ratePolicySchema, 'Invalid rate policy');
    return TenantContext.runWithSystemAccess(async () => {
      const saved = await this.saveLimit(user, companyId, 'rate', 'TENANT_RATE_OVERRIDE', change);
      return { policy: change.value, version: saved.version };
    });
  }
  @Get(':companyId/activity')
  activityOverview(@CurrentUser() user: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Query('days') days?: string) {
    return TenantContext.runWithSystemAccess(async () => {
      await this.auditTenantAccess({ companyId, userId: user.id, action: AuditAction.EXPORT_REPORT, entityType: 'OPERATOR_USAGE_ACTIVITY_VIEW' });
      return this.activity.overview({ ...user, companyId, role: 'ADMIN' }, days === undefined ? 7 : Number(days));
    });
  }
  @Get(':companyId/storage')
  storage(@CurrentUser() user: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Query('days') days?: string) {
    return TenantContext.runWithSystemAccess(async () => {
      await this.auditTenantAccess({ companyId, userId: user.id, action: AuditAction.EXPORT_REPORT, entityType: 'OPERATOR_USAGE_STORAGE_VIEW' });
      return this.activity.storage({ ...user, companyId, role: 'ADMIN' }, days === undefined ? 7 : Number(days));
    });
  }
  @Get(':companyId/operations')
  operations(@CurrentUser() user: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Query() query: Record<string, unknown>) {
    return TenantContext.runWithSystemAccess(async () => {
      await this.auditTenantAccess({ companyId, userId: user.id, action: AuditAction.EXPORT_REPORT, entityType: 'OPERATOR_USAGE_OPERATION_VIEW' });
      return this.activity.operations({ ...user, companyId, role: 'ADMIN' }, query);
    });
  }
  @Get(':companyId/alert-policy')
  alertPolicy(@CurrentUser() user: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string) {
    return TenantContext.runWithSystemAccess(async () => {
      await this.auditTenantAccess({ companyId, userId: user.id, action: AuditAction.EXPORT_REPORT, entityType: 'OPERATOR_USAGE_ALERT_POLICY_VIEW' });
      return { ...(await this.operational.policy(companyId)), version: await limitVersion(this.prisma, companyId, 'alerts') };
    });
  }
  @Put(':companyId/alert-policy')
  updateAlertPolicy(@CurrentUser() user: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Body() body: unknown) {
    const change = parseLimitsChange(body, operationalPoliciesSchema, 'Invalid operational alert policy');
    return TenantContext.runWithSystemAccess(async () => {
      const saved = await this.saveLimit(user, companyId, 'alerts', 'TENANT_OPERATIONAL_ALERT_POLICY', change, async (tx) => {
        await tx.tenantUsageAlert.updateMany({ where: { companyId, category: 'operational', fingerprint: { startsWith: 'operational:' }, status: { not: 'RESOLVED' } }, data: { status: 'RESOLVED', resolvedAt: new Date() } });
      });
      return { ...(await this.operational.policy(companyId)), version: saved.version };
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
      await this.auditTenantAccess({ companyId, userId: user.id, action: AuditAction.EXPORT_REPORT, entityType: 'OPERATOR_USAGE_VIEW' });
      // Aggregates contain normalized route/type dimensions, never business payloads.
      return this.usage.summary({ ...user, companyId, role: 'ADMIN' } as RequestUser);
    });
  }
  @Get(':companyId/alerts')
  alerts(@CurrentUser() user: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Query('after') after?: string) {
    return TenantContext.runWithSystemAccess(async () => {
      await this.auditTenantAccess({ companyId, userId: user.id, action: AuditAction.EXPORT_REPORT, entityType: 'OPERATOR_USAGE_ALERT_VIEW' });
      return this.usage.alerts({ ...user, companyId, role: 'ADMIN' }, after);
    });
  }
  @Post(':companyId/alerts/:id/acknowledge')
  acknowledge(@CurrentUser() user: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Param('id', ParseUUIDPipe) id: string) {
    return TenantContext.runWithSystemAccess(async () => {
      const result = await this.usage.acknowledgeAlert({ ...user, companyId, role: 'ADMIN' }, id);
      await this.platformTrail(user, companyId, 'TENANT_USAGE_ALERT_ACKNOWLEDGED', { alertId: id });
      return result;
    });
  }
  @Get(':companyId/correlations/:id')
  correlation(@CurrentUser() user: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Param('id', ParseUUIDPipe) id: string) {
    return TenantContext.runWithSystemAccess(async () => {
      await this.auditTenantAccess({ companyId, userId: user.id, action: AuditAction.EXPORT_REPORT, entityType: 'OPERATOR_USAGE_CORRELATION_VIEW', entityId: id });
      return this.usage.correlation({ ...user, companyId, role: 'ADMIN' }, id);
    });
  }
  @Get(':companyId/performance')
  performance(@CurrentUser() user: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Query('days') days?: string) {
    return TenantContext.runWithSystemAccess(async () => {
      await this.auditTenantAccess({ companyId, userId: user.id, action: AuditAction.EXPORT_REPORT, entityType: 'OPERATOR_USAGE_PERFORMANCE_VIEW' });
      return this.usage.performance({ ...user, companyId, role: 'ADMIN' }, days === undefined ? 7 : Number(days));
    });
  }
  @Get(':companyId/limits')
  limits(@CurrentUser() user: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string) {
    return TenantContext.runWithSystemAccess(async () => {
      await this.auditTenantAccess({ companyId, userId: user.id, action: AuditAction.EXPORT_REPORT, entityType: 'OPERATOR_LIMITS_VIEW' });
      const [limits, quotas, rate, alerts] = await Promise.all([this.usage.limits(companyId), limitVersion(this.prisma, companyId, 'quotas'), limitVersion(this.prisma, companyId, 'rate'), limitVersion(this.prisma, companyId, 'alerts')]);
      return { ...limits, versions: { quotas, rate, alerts } };
    });
  }
  /** What a replacement override set would change, without saving it (release 7). */
  @Post(':companyId/limits/preview')
  previewLimits(@Param('companyId', ParseUUIDPipe) companyId: string, @Body() body: unknown) {
    const parsed = policiesSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException({ code: 'QUOTA_POLICY_INVALID', message: 'Invalid quota policy', details: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) });
    return TenantContext.runWithSystemAccess(async () => {
      await this.requireTenant(companyId);
      return this.usage.limits(companyId, parsed.data);
    });
  }
  @Put(':companyId/quotas')
  overrides(@CurrentUser() user: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Body() body: unknown) {
    const change = parseLimitsChange(body, policiesSchema, 'Invalid quota policy');
    return TenantContext.runWithSystemAccess(async () => {
      const saved = await this.saveLimit(user, companyId, 'quotas', 'TENANT_QUOTA_OVERRIDE', change);
      return { policies: change.value, version: saved.version };
    });
  }
}
