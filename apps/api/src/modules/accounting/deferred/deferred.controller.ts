import { BadRequestException, Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { DeferredKind, DeferredScheduleStatus } from '@prisma/client';
import { IsDateString, IsEnum, IsOptional } from 'class-validator';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { businessDate, DEFAULT_TIME_ZONE, isValidTimeZone } from '../../../common/utils/business-date';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { PrismaService } from '../../../prisma/prisma.service';
import { DeferredService } from './deferred.service';
import { RequiresPlanFeature } from '../../billing/decorators/requires-plan-feature.decorator';

export class DeferredListQueryDto {
  @ApiPropertyOptional({ enum: DeferredKind }) @IsOptional() @IsEnum(DeferredKind) kind?: DeferredKind;
  @ApiPropertyOptional({ enum: DeferredScheduleStatus }) @IsOptional() @IsEnum(DeferredScheduleStatus) status?: DeferredScheduleStatus;
}

export class DeferredProcessDto {
  @ApiPropertyOptional({ example: '2026-11-30', description: 'Recognize the months ending on or before this date (default today)' }) @IsOptional() @IsDateString() upTo?: string;
}

/** Deferred revenue and expense (accounting roadmap 6.4): reading needs accounting:read; processing, accounting:post. */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
// Advanced accounting: Starter and Growth. Reads stay open after a downgrade.
@RequiresPlanFeature('accounting_advanced')
@Controller('accounting/deferred')
export class DeferredController {
  constructor(
    private readonly deferred: DeferredService,
    private readonly prisma: PrismaService,
  ) {}

  @RequirePermission('accounting:read')
  @Get()
  @ApiOperation({ summary: 'The deferred revenue and expense schedules, with what is recognized, what is left and the next month due' })
  list(@CurrentUser() user: RequestUser, @Query() query: DeferredListQueryDto) {
    return this.deferred.list(requireCompanyId(user), query);
  }

  @RequirePermission('accounting:read')
  @Get(':id')
  @ApiOperation({ summary: 'One schedule with its months' })
  get(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.deferred.get(requireCompanyId(user), id);
  }

  @RequirePermission('accounting:post')
  @Post('process')
  @ApiOperation({ summary: 'Recognizes the months due by a date (by default today), as the nightly job does' })
  async process(@CurrentUser() user: RequestUser, @Body() dto: DeferredProcessDto) {
    const companyId = requireCompanyId(user);
    const regional = await this.prisma.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } });
    const today = businessDate(new Date(), isValidTimeZone(regional?.timeZone) ? regional!.timeZone : DEFAULT_TIME_ZONE);
    const upTo = dto.upTo ? new Date(`${dto.upTo.slice(0, 10)}T00:00:00.000Z`) : today;
    if (upTo.getTime() > today.getTime()) throw new BadRequestException(`Months are recognized up to today (${today.toISOString().slice(0, 10)}) at most`);
    return this.deferred.processDue(companyId, upTo, user.id);
  }
}
