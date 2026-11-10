import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { RequirePermission } from '@/common/decorators/require-permission.decorator';
import { integrationVersions } from '@/common/integrations/integration-versions';
import { ActionRegistry } from './plugins/action-registry';

/**
 * The Integration Hub's versions (#195): the hub API's, the webhook delivery contract's, the external
 * API each adapter speaks, and each connector action's contract. Here, beside the action registry,
 * which the integrations module cannot import.
 */
@ApiTags('integrations')
@ApiBearerAuth()
@Controller('integrations/versions')
@Throttle({ global: { ttl: 60_000, limit: 30 } })
export class IntegrationVersionsController {
  constructor(private readonly actions: ActionRegistry) {}

  @Get()
  @RequirePermission('api:manage')
  @ApiOperation({ summary: "The hub API's version, the webhook contract's, each adapter's external API version and each connector action's contract version" })
  versions() {
    return integrationVersions(this.actions.describe());
  }
}
