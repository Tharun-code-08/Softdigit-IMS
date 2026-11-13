import { Controller, Get, Injectable, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { scanCompatibility, type CompatibilityScan } from '../../common/config/config-compatibility';
import { TenantContext } from '../../common/tenant/tenant-context';
import { ActionRegistry } from '../../common/workflow-engine/plugins/action-registry';
import { ConditionRegistry } from '../../common/workflow-engine/plugins/condition-registry';
import { TriggerRegistry } from '../../common/workflow-engine/plugins/trigger-registry';
import { PrismaService } from '../../prisma/prisma.service';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PLATFORM_CONFIG_RATE_LIMIT } from './config-admin.controller';

/** Runs the compatibility scan (E24 #202) for platform operators. */
@Injectable()
export class PlatformConfigCompatibilityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly actions: ActionRegistry,
    private readonly conditions: ConditionRegistry,
    private readonly triggers: TriggerRegistry,
  ) {}

  /** Reads every company's config and workflows, so it runs with explicit system access. */
  report(): Promise<CompatibilityScan> {
    return TenantContext.runWithSystemAccess(() =>
      scanCompatibility(this.prisma as unknown as Parameters<typeof scanCompatibility>[0], { actions: this.actions, conditions: this.conditions, triggers: this.triggers }),
    );
  }
}

/**
 * Whether what tenants have stored works on this release: each company's active
 * config and every workflow version that runs or will run. The same check runs
 * before a deploy with `npm run config:preflight`.
 */
@ApiTags('platform')
@Controller('platform/config')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: PLATFORM_CONFIG_RATE_LIMIT } })
export class PlatformConfigCompatibilityController {
  constructor(private readonly compatibility: PlatformConfigCompatibilityService) {}

  @Get('compatibility')
  @ApiOperation({ summary: 'Tenant configs and workflow versions this release cannot use as stored, with what to do' })
  report() {
    return this.compatibility.report();
  }
}
