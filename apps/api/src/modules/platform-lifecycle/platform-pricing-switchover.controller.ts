import { Body, Controller, Headers, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuditAction } from '@prisma/client';
import { assertPlatformStepUp } from '@/common/auth/platform-step-up';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import type { RequestUser } from '@/common/types/request-user';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PlatformAuditService } from '../platform/platform-audit.service';
import { PricingSwitchoverDto } from './platform-lifecycle.dto';
import { PricingSwitchoverService } from './pricing-switchover.service';

/**
 * The one-time steps for the 2027 prices: extend paid periods and running trials, cancel old-price checkouts, send the
 * notice. A dry run (the default) only counts; a real run is audited with its reason.
 */
@ApiTags('platform')
@ApiBearerAuth()
@Controller('platform/pricing-switchover')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: 10 } })
export class PlatformPricingSwitchoverController {
  constructor(
    private readonly switchover: PricingSwitchoverService,
    private readonly platformAudit: PlatformAuditService,
    private readonly config: ConfigService,
  ) {}

  @Post()
  @HttpCode(200)
  @ApiOperation({ summary: 'Run (or preview) the one-time steps that go with turning the 2027 prices on' })
  async run(@CurrentUser() admin: RequestUser, @Body() dto: PricingSwitchoverDto, @Headers() headers: Record<string, unknown>) {
    const dryRun = dto.dryRun !== false;
    // A real run switches prices: it needs a step-up pass (release 13). A dry run only counts.
    if (!dryRun) assertPlatformStepUp(this.config, headers, admin.id);
    const result = await this.switchover.run({ steps: dto.steps, noticeOn: dto.noticeOn, dryRun });
    if (!dryRun) {
      await this.platformAudit.logPlatformAction({
        userId: admin.id,
        adminEmail: admin.email,
        action: 'platform_pricing_switchover',
        entityType: 'PricingSwitchover',
        entityId: dto.requestId,
        reason: dto.reason,
        auditAction: AuditAction.UPDATE,
        extra: { steps: dto.steps, noticeOn: dto.noticeOn, result: result.steps },
        tenantCopy: false,
      });
    }
    return result;
  }
}
