import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { SECURITY_EVENT_KINDS, type SecurityEventKind } from '../../common/security/security-events.service';
import type { RequestUser } from '../../common/types/request-user';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PlatformSecurityService } from './platform-security.service';

export class SecuritySummaryQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(90)
  days?: number;
}

export class SecurityEventsQueryDto extends SecuritySummaryQueryDto {
  @IsOptional()
  @IsIn(SECURITY_EVENT_KINDS as unknown as string[])
  kind?: SecurityEventKind;

  @IsOptional()
  @IsUUID()
  userId?: string;

  @IsOptional()
  @IsUUID()
  cursor?: string;
}

/** Security Center (Control Center release 8). Read-only. */
@ApiTags('platform')
@ApiBearerAuth()
@Controller('platform/security')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: 60 } })
export class PlatformSecurityController {
  constructor(private readonly security: PlatformSecurityService) {}

  @Get('summary')
  @ApiOperation({ summary: 'Security events by kind with their sources (a visibility layer, not monitoring)' })
  summary(@Query() q: SecuritySummaryQueryDto) {
    return this.security.summary(q.days ?? 7);
  }

  @Get('events')
  @ApiOperation({ summary: 'Recorded security events, newest first (audited)' })
  events(@CurrentUser() admin: RequestUser, @Query() q: SecurityEventsQueryDto) {
    return this.security.events(admin, q);
  }

  @Get('retention')
  @ApiOperation({ summary: 'How long each store keeps its data' })
  retention() {
    return this.security.retention();
  }
}
