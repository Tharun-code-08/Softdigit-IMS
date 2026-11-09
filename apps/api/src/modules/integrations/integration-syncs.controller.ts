import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { IntegrationSyncsService } from './integration-syncs.service';
import { RequiresPlanFeature } from '../billing/decorators/requires-plan-feature.decorator';

class SyncDto {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  connection?: string;

  @IsOptional()
  @IsString()
  entity?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  path?: string | null;

  /** Body template, as for a webhook node: strings may use {{invoice.number}} and the other fields. */
  @IsOptional()
  @IsObject()
  body?: Record<string, unknown> | null;

  @IsOptional()
  @IsInt()
  intervalMinutes?: number;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsIn(['now', 'all'])
  startFrom?: 'now' | 'all';

  /** A stock sync's { shopId, locationId }: the shop whose stock it sends, and the Shopify location it sets. */
  @IsOptional()
  @IsObject()
  options?: Record<string, unknown> | null;
}

class ResetDto {
  /** "all", "now", or an ISO date and time: the next run sends records changed after it. */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  from?: string;
}

/** Scheduled syncs from this company to its connections (#195). */
@ApiTags('integrations')
@ApiBearerAuth()
// Writes need a plan with integrations (#240); reads stay open, so a company that downgrades can still see what it set up.
@RequiresPlanFeature('integrations')
@Controller('integrations/syncs')
@Throttle({ global: { ttl: 60_000, limit: 30 } })
export class IntegrationSyncsController {
  constructor(private readonly syncs: IntegrationSyncsService) {}

  @Get()
  @RequirePermission('api:manage')
  @ApiOperation({ summary: "The company's syncs: connection, schedule, cursor and last run" })
  list() {
    return this.syncs.list();
  }

  @Put(':name')
  @RequirePermission('api:manage')
  @ApiOperation({ summary: 'Create a sync: every intervalMinutes, queue each changed invoice to the connection' })
  create(@CurrentUser() user: RequestUser, @Param('name') name: string, @Body() dto: SyncDto) {
    return this.syncs.create(user, name, dto);
  }

  @Patch(':name')
  @RequirePermission('api:manage')
  @ApiOperation({ summary: 'Change a sync (its version goes up when what it sends changes)' })
  update(@CurrentUser() user: RequestUser, @Param('name') name: string, @Body() dto: SyncDto) {
    return this.syncs.update(user, name, dto);
  }

  @Delete(':name')
  @HttpCode(204)
  @RequirePermission('api:manage')
  @ApiOperation({ summary: 'Delete a sync' })
  async remove(@CurrentUser() user: RequestUser, @Param('name') name: string) {
    await this.syncs.remove(user, name);
  }

  @Post(':name/reset')
  @HttpCode(200)
  @RequirePermission('api:manage')
  @ApiOperation({ summary: 'Move where the next run starts: every record, from now, or after a date' })
  reset(@CurrentUser() user: RequestUser, @Param('name') name: string, @Body() dto: ResetDto) {
    return this.syncs.reset(user, name, dto);
  }

  @Post(':name/run')
  @HttpCode(200)
  @RequirePermission('api:manage')
  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: 'Run the sync on the next dispatcher tick (within a minute)' })
  run(@CurrentUser() user: RequestUser, @Param('name') name: string) {
    return this.syncs.runNow(user, name);
  }
}
