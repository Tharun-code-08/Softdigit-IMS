import { Body, Controller, Get, Headers, Param, ParseUUIDPipe, Put, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { assertPlatformStepUp } from '../../common/auth/platform-step-up';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { ParseWorkflowFeaturePipe } from '../../common/workflow-engine/ops/feature-flag.pipe';
import type { WorkflowFeature } from '../../common/workflow-engine/ops/feature-flags.service';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PLATFORM_CONFIG_RATE_LIMIT } from './config-admin.controller';
import { FlagKillDto, TenantFlagChangeDto } from '../platform/platform-change.dto';
import { PlatformFeatureFlagsService } from './platform-feature-flags.service';

const uuid = new ParseUUIDPipe({ version: '4' });
/** Switching prices (release 13): the flags that change what customers pay need a step-up pass. */
export const PRICE_FLAGS: ReadonlySet<string> = new Set(['new-pricing']);

/** Workflow feature flags per tenant. Any flag, including dark-launched ones, is set here. */
@ApiTags('platform')
@Controller('platform/tenants')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: PLATFORM_CONFIG_RATE_LIMIT } })
export class PlatformFeatureFlagsController {
  constructor(private readonly flags: PlatformFeatureFlagsService, private readonly config: ConfigService) {}

  @Get(':companyId/features')
  @ApiOperation({ summary: "A tenant's workflow feature flags and where each value comes from" })
  list(@Param('companyId', uuid) companyId: string) {
    return this.flags.list(companyId);
  }

  @Put(':companyId/features/:feature')
  @ApiOperation({ summary: 'Set a workflow feature flag override for a tenant, with a reason; once per request id' })
  set(
    @Param('companyId', uuid) companyId: string,
    @Param('feature', ParseWorkflowFeaturePipe) feature: WorkflowFeature,
    @Body() dto: TenantFlagChangeDto,
    @CurrentUser() actor: RequestUser,
    @Headers() headers: Record<string, unknown>,
  ) {
    if (PRICE_FLAGS.has(feature)) assertPlatformStepUp(this.config, headers, actor.id);
    return this.flags.set(companyId, feature, dto.enabled, actor, { reason: dto.reason, requestId: dto.requestId });
  }
}

/** Every flag across the platform (release 7): registry, stale-flag report and the emergency off switch. */
@ApiTags('platform')
@Controller('platform/feature-flags')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: PLATFORM_CONFIG_RATE_LIMIT } })
export class PlatformFeatureRegistryController {
  constructor(private readonly flags: PlatformFeatureFlagsService, private readonly config: ConfigService) {}

  @Get()
  @ApiOperation({ summary: 'Every flag: description, owner, dates, default, override counts, kill switch and stale reasons' })
  registry() {
    return this.flags.registry();
  }

  @Put(':feature/kill')
  @ApiOperation({ summary: 'Turn a flag off for every tenant (or lift that), with a reason; audited' })
  kill(@Param('feature') feature: string, @Body() dto: FlagKillDto, @CurrentUser() actor: RequestUser, @Headers() headers: Record<string, unknown>) {
    if (PRICE_FLAGS.has(feature)) assertPlatformStepUp(this.config, headers, actor.id);
    return this.flags.setKilled(actor, feature, dto.killed, dto.reason, dto.requestId);
  }
}
