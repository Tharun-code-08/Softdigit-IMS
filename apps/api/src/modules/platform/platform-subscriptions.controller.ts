import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { AuditAction } from '@prisma/client';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { SubscriptionInvoiceService } from '../subscription-lifecycle/subscription-invoice.service';
import { PlatformAdminGuard } from './platform-admin.guard';
import { PlatformAuditService } from './platform-audit.service';
import { PlatformSubscriptionsService } from './platform-subscriptions.service';

class BackfillInvoicesDto {
  /** Why the admin ran it (asked by the Control Center; optional for older callers). */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

@ApiTags('platform')
@Controller('platform/subscriptions')
@UseGuards(PlatformAdminGuard)
export class PlatformSubscriptionsController {
  constructor(
    private readonly platform: PlatformSubscriptionsService,
    private readonly invoices: SubscriptionInvoiceService,
    private readonly platformAudit: PlatformAuditService,
  ) {}

  @Get('dashboard')
  @ApiOperation({ summary: 'Platform super-admin subscription conversion dashboard' })
  async dashboard(@CurrentUser() user: RequestUser) {
    // The Overview refreshes this every minute: one audit row an hour per admin is enough.
    await this.platformAudit.logViewAtMostEvery({ userId: user.id, adminEmail: user.email, action: 'platform_dashboard_view' });
    return this.platform.getDashboard();
  }

  @Post('backfill-invoices')
  @ApiOperation({ summary: 'Backfill SaaS subscription invoices for all paid companies' })
  async backfillInvoices(@CurrentUser() user: RequestUser, @Body() dto: BackfillInvoicesDto = {}) {
    // Platform-wide job: the admin's own request is RLS-scoped to their company.
    const result = await TenantContext.runWithSystemAccess(() => this.invoices.backfillAllPaidCompanies());
    await this.platformAudit.logPlatformAction({
      userId: user.id,
      adminEmail: user.email,
      action: 'platform_subscription_backfill',
      entityType: 'PlatformSubscription',
      entityId: user.id,
      auditAction: AuditAction.POST,
      extra: { result },
      reason: dto?.reason ?? null,
    });
    return result;
  }
}
