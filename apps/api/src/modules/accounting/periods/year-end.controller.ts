import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { YearEndService } from './year-end.service';

export class CloseFiscalYearDto {
  @ApiPropertyOptional({ description: 'The equity account the profit goes to (defaults to Retained Earnings)' }) @IsOptional() @IsUUID() closingAccountId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) remarks?: string;
}

export class ReopenFiscalYearDto {
  @ApiProperty({ example: "Auditor's adjustment to depreciation" }) @IsString() @IsNotEmpty() @MaxLength(500) reason!: string;
}

export class LockThroughDto {
  @ApiProperty({ description: 'Every open period ending on or before this one is locked' }) @IsUUID() periodId!: string;
}

/** Year-end closing and period locks: reading needs accounting:read; closing, reopening and locking, accounting:close. */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
@Controller('accounting')
export class YearEndController {
  constructor(private readonly yearEnd: YearEndService) {}

  @RequirePermission('accounting:read')
  @Get('fiscal-years/:id/closing')
  @ApiOperation({ summary: "What closing the fiscal year would move to equity, what stops it now, and its closings so far" })
  preview(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.yearEnd.preview(requireCompanyId(user), id);
  }

  @RequirePermission('accounting:close')
  @Post('fiscal-years/:id/close')
  @HttpCode(200)
  @ApiOperation({ summary: "Close an ended fiscal year: its income and expense to equity on its last day, its periods closed" })
  close(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: CloseFiscalYearDto) {
    return this.yearEnd.close(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('accounting:close')
  @Post('fiscal-years/:id/reopen')
  @HttpCode(200)
  @ApiOperation({ summary: 'Reopen a closed fiscal year for late adjustments (the closing reversed, its periods locked)' })
  reopen(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: ReopenFiscalYearDto) {
    return this.yearEnd.reopen(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('accounting:close')
  @Post('periods/lock-through')
  @HttpCode(200)
  @ApiOperation({ summary: 'Lock every open period ending on or before the one given' })
  lockThrough(@CurrentUser() user: RequestUser, @Body() dto: LockThroughDto) {
    return this.yearEnd.lockThrough(user, requireCompanyId(user), dto.periodId);
  }
}
