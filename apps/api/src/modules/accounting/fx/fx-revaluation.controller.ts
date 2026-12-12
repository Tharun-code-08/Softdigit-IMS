import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsDateString, IsOptional, IsString, Length, MaxLength } from 'class-validator';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { FxRevaluationService } from './fx-revaluation.service';
import { RequiresPlanFeature } from '../../billing/decorators/requires-plan-feature.decorator';

export class FxRevaluationPreviewDto {
  @ApiPropertyOptional({ example: '2026-11-30', description: 'Defaults to today' }) @IsOptional() @IsDateString() date?: string;
}

export class FxRevaluationPostDto extends FxRevaluationPreviewDto {
  @ApiPropertyOptional({ example: 'November month end' }) @IsOptional() @IsString() @MaxLength(500) remarks?: string;
}

export class FxRevaluationCancelDto {
  @ApiProperty({ example: 'Wrong month-end rate' }) @IsString() @Length(3, 500) reason!: string;
}

/**
 * Exchange rate revaluation (accounting roadmap 6.2): reading needs accounting:read; posting and cancelling, a period-end
 * task, accounting:close.
 */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
// Advanced accounting: Starter and Growth. Reads stay open after a downgrade.
@RequiresPlanFeature('accounting_advanced')
@Controller('accounting/fx-revaluations')
export class FxRevaluationController {
  constructor(private readonly revaluations: FxRevaluationService) {}

  @RequirePermission('accounting:read')
  @Get()
  @ApiOperation({ summary: 'The exchange rate revaluations, newest first' })
  list(@CurrentUser() user: RequestUser) {
    return this.revaluations.list(requireCompanyId(user));
  }

  @RequirePermission('accounting:read')
  @Post('preview')
  @ApiOperation({ summary: 'What revaluing the open foreign-currency invoices and bills on a date would post, saving nothing' })
  preview(@CurrentUser() user: RequestUser, @Body() dto: FxRevaluationPreviewDto) {
    return this.revaluations.preview(requireCompanyId(user), dto.date);
  }

  @RequirePermission('accounting:read')
  @Get(':id')
  @ApiOperation({ summary: 'One revaluation with its documents' })
  get(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.revaluations.get(requireCompanyId(user), id);
  }

  @RequirePermission('accounting:close')
  @Post()
  @ApiOperation({ summary: 'Revalues on a date: the unrealized gain or loss posted that day and reversed the next' })
  post(@CurrentUser() user: RequestUser, @Body() dto: FxRevaluationPostDto) {
    return this.revaluations.post(user, requireCompanyId(user), dto);
  }

  @RequirePermission('accounting:close')
  @Post(':id/cancel')
  @ApiOperation({ summary: 'Cancels a revaluation: the opposite of its voucher and of its reversal' })
  cancel(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: FxRevaluationCancelDto) {
    return this.revaluations.cancel(user, requireCompanyId(user), id, dto);
  }
}
