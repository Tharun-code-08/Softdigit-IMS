import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { AuthenticatedOnly } from '@/common/decorators/authenticated-only.decorator';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import type { RequestUser } from '@/common/types/request-user';
import { PLATFORM_CONFIG_RATE_LIMIT } from '@/modules/config-admin/config-admin.controller';
import { PlatformAdminGuard } from '@/modules/platform/platform-admin.guard';
import {
  COMPANY_DEFAULT_MAX_CENTS,
  PlatformAiAllowanceService,
  TOP_UP_MAX_CENTS,
  TOP_UP_MIN_CENTS,
  type TenantAllowanceView,
  type TopUpView,
} from './platform-ai-allowance.service';

export class AllowanceListQueryDto {
  @ApiPropertyOptional({ description: 'Part of a name or email' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ description: 'nextCursor from the previous page' })
  @IsOptional()
  @IsUUID()
  cursor?: string;
}

export class CompanyDefaultDto {
  @ApiProperty({ nullable: true, minimum: 0, maximum: COMPANY_DEFAULT_MAX_CENTS, description: 'US cents per member per month; null uses the platform default' })
  @ValidateIf((dto: CompanyDefaultDto) => dto.limitCents !== null)
  @IsInt()
  @Min(0)
  @Max(COMPANY_DEFAULT_MAX_CENTS)
  limitCents!: number | null;
}

export class TopUpDto {
  @ApiProperty({ minimum: TOP_UP_MIN_CENTS, maximum: TOP_UP_MAX_CENTS, description: 'US cents, for the current month only' })
  @IsInt()
  @Min(TOP_UP_MIN_CENTS)
  @Max(TOP_UP_MAX_CENTS)
  cents!: number;

  @ApiPropertyOptional({ maxLength: 200, description: 'Your note, such as the request or ticket it answers' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string | null;

  @ApiProperty({ format: 'uuid', description: 'Made once per dialog; the same id gives one top-up however often it is sent' })
  @IsUUID()
  requestId!: string;
}

const uuid = new ParseUUIDPipe({ version: '4' });

/** A tenant's AI allowance: its default for each member, and one-off top-ups for the current month. */
@ApiTags('platform')
@ApiBearerAuth()
@Controller('platform/tenants/:companyId/ai-allowance')
@AuthenticatedOnly('PlatformAdminGuard: platform admins only; every view and change is audited')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: PLATFORM_CONFIG_RATE_LIMIT } })
export class PlatformAiAllowanceController {
  constructor(private readonly allowance: PlatformAiAllowanceService) {}

  @Get()
  @ApiOperation({ summary: "A tenant's AI allowance default and its members' use and top-ups this month" })
  view(@Param('companyId', uuid) companyId: string, @Query() query: AllowanceListQueryDto, @CurrentUser() actor: RequestUser): Promise<TenantAllowanceView> {
    return this.allowance.view(companyId, query, actor);
  }

  @Put('default')
  @ApiOperation({ summary: "Set the tenant's monthly AI allowance per member, or null for the platform default" })
  setDefault(@Param('companyId', uuid) companyId: string, @Body() body: CompanyDefaultDto, @CurrentUser() actor: RequestUser) {
    return this.allowance.setDefault(companyId, body.limitCents, actor);
  }

  @Post('users/:userId/top-ups')
  @ApiOperation({ summary: "Add to a member's AI allowance for the current month only" })
  topUp(
    @Param('companyId', uuid) companyId: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() body: TopUpDto,
    @CurrentUser() actor: RequestUser,
  ): Promise<{ topUp: TopUpView }> {
    return this.allowance.topUp(companyId, userId, body, actor);
  }

  @Delete('users/:userId/top-ups/:grantId')
  @ApiOperation({ summary: "Take back this month's top-up" })
  revoke(
    @Param('companyId', uuid) companyId: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Param('grantId', ParseUUIDPipe) grantId: string,
    @CurrentUser() actor: RequestUser,
  ) {
    return this.allowance.revoke(companyId, userId, grantId, actor);
  }
}
