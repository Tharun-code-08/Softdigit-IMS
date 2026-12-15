import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import { AuditAction } from '@prisma/client';
import type { Response } from 'express';
import { PlatformStepUpGuard, RequirePlatformStepUp } from '@/common/auth/platform-step-up';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import type { RequestUser } from '@/common/types/request-user';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PlatformAuditService } from '../platform/platform-audit.service';
import { PlatformBillingService } from './platform-billing.service';
import { ChangePlanDto, ExtendTrialDto, NoteDto, PreviewDto, ReactivateDto, RevenueQueryDto, SuspendDto } from './platform-lifecycle.dto';
import { PlatformLifecycleService } from './platform-lifecycle.service';
import { creditNotesEnabled } from './platform-money.service';

/**
 * Organisation lifecycle and billing in the Control Center. Every change needs a reason and a per-dialog requestId,
 * runs once however often it is sent, and is audited with before and after values.
 */
@ApiTags('platform')
@ApiBearerAuth()
@Controller('platform')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: 120 } })
export class PlatformLifecycleController {
  constructor(
    private readonly lifecycle: PlatformLifecycleService,
    private readonly billing: PlatformBillingService,
    private readonly platformAudit: PlatformAuditService,
    private readonly config: ConfigService,
  ) {}

  @Post('tenants/:companyId/lifecycle/preview')
  @HttpCode(200)
  @ApiOperation({ summary: 'What a lifecycle action would change and whom it affects (changes nothing)' })
  preview(@CurrentUser() admin: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Body() dto: PreviewDto) {
    return this.lifecycle.preview(companyId, admin, dto);
  }

  @Post('tenants/:companyId/suspend')
  @HttpCode(200)
  @RequirePlatformStepUp()
  @UseGuards(PlatformStepUpGuard)
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Suspend a tenant: no one can sign in or use it; open sessions end' })
  suspend(@CurrentUser() admin: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Body() dto: SuspendDto) {
    return this.lifecycle.suspend(companyId, admin, dto);
  }

  @Post('tenants/:companyId/reactivate')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Lift a suspension' })
  reactivate(@CurrentUser() admin: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Body() dto: ReactivateDto) {
    return this.lifecycle.reactivate(companyId, admin, dto);
  }

  @Post('tenants/:companyId/plan')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Change plan and cycle (dates kept; a trial or lapsed tenant needs a complimentary end date)' })
  changePlan(@CurrentUser() admin: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Body() dto: ChangePlanDto) {
    return this.lifecycle.changePlan(companyId, admin, dto);
  }

  @Post('tenants/:companyId/trial/extend')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Extend a trial by 1-90 days (an expired trial becomes active again)' })
  extendTrial(@CurrentUser() admin: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Body() dto: ExtendTrialDto) {
    return this.lifecycle.extendTrial(companyId, admin, dto);
  }

  @Get('tenants/:companyId/lifecycle')
  @ApiOperation({ summary: 'Lifecycle history: admin actions, notes and milestones' })
  history(@Param('companyId', ParseUUIDPipe) companyId: string) {
    return this.lifecycle.history(companyId);
  }

  @Post('tenants/:companyId/notes')
  @ApiOperation({ summary: "Add an admins-only note to a tenant (never shown to the tenant)" })
  addNote(@CurrentUser() admin: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Body() dto: NoteDto) {
    return this.lifecycle.addNote(companyId, admin, dto.body);
  }

  @Get('tenants/:companyId/billing')
  @ApiOperation({ summary: "A tenant's invoices and payments (read only; creates no invoices)" })
  tenantBilling(@Param('companyId', ParseUUIDPipe) companyId: string) {
    return this.billing.tenant(companyId, creditNotesEnabled(this.config));
  }

  @Get('tenants/:companyId/billing/invoices/:invoiceId/pdf')
  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: 'Download a tenant invoice PDF (audited)' })
  async invoicePdf(
    @CurrentUser() admin: RequestUser,
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Param('invoiceId', ParseUUIDPipe) invoiceId: string,
    @Res() res: Response,
  ) {
    const { buffer, filename } = await this.billing.invoicePdf(companyId, invoiceId);
    await this.platformAudit.logPlatformAction({ userId: admin.id, adminEmail: admin.email, companyId, action: 'platform_invoice_view', entityType: 'SubscriptionInvoice', entityId: invoiceId, auditAction: AuditAction.EXPORT_AUDIT, tenantCopy: false });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    return res.send(buffer);
  }

  @Get('revenue')
  @ApiOperation({ summary: 'Collected revenue per month by plan, failed and refunded counts, and list-price MRR' })
  revenue(@Query() q: RevenueQueryDto) {
    return this.billing.revenue(q.months ?? 12);
  }
}
