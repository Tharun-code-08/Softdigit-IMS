import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { ConnectorExecutionStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { ConnectorExecutionsService } from './connector-executions.service';
import { RequiresPlanFeature } from '../billing/decorators/requires-plan-feature.decorator';

class ListExecutionsQueryDto {
  @IsOptional()
  @IsEnum(ConnectorExecutionStatus)
  status?: ConnectorExecutionStatus;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  connection?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  actionType?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  workflowKey?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  take?: number;

  @IsOptional()
  @IsUUID()
  cursor?: string;
}

/** What the company's connector actions did (#195): its own history only, newest first. */
@ApiTags('integrations')
@ApiBearerAuth()
// Writes need a plan with integrations (#240); reads stay open, so a company that downgrades can still see what it set up.
@RequiresPlanFeature('integrations')
@Controller('integrations/executions')
@Throttle({ global: { ttl: 60_000, limit: 60 } })
export class ConnectorExecutionsController {
  constructor(private readonly executions: ConnectorExecutionsService) {}

  @Get()
  @RequirePermission('api:manage')
  @ApiOperation({ summary: 'Connector executions: status, connection and destination, attempts, last detail' })
  list(@Query() query: ListExecutionsQueryDto) {
    return this.executions.list(query);
  }

  @Get(':id')
  @RequirePermission('api:manage')
  @ApiOperation({ summary: 'One connector execution, with what the relay is doing with it' })
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.executions.get(id);
  }

  @Post(':id/retry')
  @HttpCode(200)
  @RequirePermission('api:manage')
  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: 'Run a failed, blocked or abandoned execution again; audited, and checked again like the first run' })
  retry(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.executions.retry(user, id);
  }
}
