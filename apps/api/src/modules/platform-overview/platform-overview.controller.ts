import { Controller, Get, Header, Param, ParseUUIDPipe, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { SkipEnvelope } from '@/common/decorators/skip-envelope.decorator';
import type { RequestUser } from '@/common/types/request-user';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PlatformAuditService } from '../platform/platform-audit.service';
import { PlatformAuditReaderService } from './platform-audit-reader.service';
import { FunnelQueryDto, HealthQueryDto, OverviewRangeQueryDto, PlatformAuditQueryDto } from './platform-overview.dto';
import { PlatformAttentionService } from './platform-attention.service';
import { PlatformOverviewService } from './platform-overview.service';

/**
 * Control Center read models: overview cards, the tenant 360 view and the platform audit trail. Aggregate reads are not
 * audited (they show counts); viewing one tenant and exporting the audit trail are.
 */
@ApiTags('platform')
@ApiBearerAuth()
@Controller('platform')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: 120 } })
export class PlatformOverviewController {
  constructor(
    private readonly overview: PlatformOverviewService,
    private readonly auditReader: PlatformAuditReaderService,
    private readonly platformAudit: PlatformAuditService,
    private readonly attention: PlatformAttentionService,
  ) {}

  @Get('overview/today')
  @ApiOperation({ summary: "Today's list: trials ending, renewals due, failed payments, lead follow-ups, number requests, overdue chats, newly at-risk shops" })
  today() {
    return this.attention.today();
  }

  @Get('overview/health')
  @ApiOperation({ summary: 'Shop health: at-risk, engaged or trial shops from the daily health check, each with its reason' })
  health(@Query() q: HealthQueryDto) {
    return this.attention.health(q.filter ?? 'at_risk');
  }

  @Get('overview/funnel')
  @ApiOperation({ summary: 'Sign-up funnel by week; source and business size as totals only' })
  funnel(@Query() q: FunnelQueryDto) {
    return this.attention.funnel(q.weeks ?? 8);
  }

  @Get('tenants/:companyId/health')
  @ApiOperation({ summary: "One shop's health panel: stage, setup checklist, failed jobs, usage against limits, renewal, coupon" })
  shopHealth(@Param('companyId', ParseUUIDPipe) companyId: string) {
    return this.attention.shopPanel(companyId);
  }

  @Get('overview/tenants')
  @ApiOperation({ summary: 'Tenant counts: active, dormant, suspended, new, trials and trial conversion' })
  tenants(@Query() q: OverviewRangeQueryDto) {
    return this.overview.tenants(q.days ?? 30);
  }

  @Get('overview/trends')
  @ApiOperation({ summary: 'Shops created, shops with a sign-in and money received, by India day (by week for 90 days)' })
  trends(@Query() q: OverviewRangeQueryDto) {
    return this.overview.trends(q.days ?? 30);
  }

  @Get('tenants/:companyId/overview')
  @ApiOperation({ summary: 'One tenant at a glance: lifecycle, people, configuration, support, payments, signals, timeline' })
  async tenant(@CurrentUser() admin: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string) {
    const result = await this.overview.tenant(companyId);
    // Platform trail only: a tenant does not need a row for every time an admin looked at it.
    await this.platformAudit.logPlatformAction({ userId: admin.id, adminEmail: admin.email, companyId, action: 'platform_tenant_view', entityType: 'Company', entityId: companyId, tenantCopy: false });
    return result;
  }

  @Get('audit')
  @ApiOperation({ summary: 'Platform audit trail with filters and cursor paging (read-only)' })
  audit(@Query() q: PlatformAuditQueryDto) {
    return this.auditReader.list(q);
  }

  @Get('audit/meta')
  @ApiOperation({ summary: 'Audit filter choices and the date from which the trail is complete' })
  auditMeta() {
    return this.auditReader.meta();
  }

  @Get('audit/export')
  @SkipEnvelope()
  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'CSV of the filtered audit trail (audited)' })
  async auditExport(@CurrentUser() admin: RequestUser, @Query() q: PlatformAuditQueryDto, @Res({ passthrough: true }) res: Response) {
    const { csv, rows, truncated } = await this.auditReader.exportCsv(q);
    const { cursor: _cursor, take: _take, ...filters } = q;
    await this.platformAudit.logPlatformAction({
      userId: admin.id,
      adminEmail: admin.email,
      action: 'platform_audit_export',
      entityType: 'PlatformAuditLog',
      extra: { filters, rows, truncated },
      tenantCopy: false,
    });
    res.setHeader('Content-Disposition', `attachment; filename="platform-audit-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.setHeader('X-Export-Rows', String(rows));
    res.setHeader('X-Export-Truncated', String(truncated));
    return csv;
  }
}
