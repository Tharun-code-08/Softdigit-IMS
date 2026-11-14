import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsISO8601, IsNumber, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { OPENING_SECTIONS, OpeningBalancesService, type OpeningSectionKey } from './opening-balances.service';

export class GenerateOpeningDraftsDto {
  @ApiPropertyOptional({ enum: OPENING_SECTIONS, isArray: true, description: 'Sections to draft; all of them when omitted' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(OPENING_SECTIONS.length)
  @IsIn(OPENING_SECTIONS, { each: true })
  sections?: OpeningSectionKey[];

  @ApiPropertyOptional({ example: '2026-11-14', description: "Defaults to today in the company's time zone" })
  @IsOptional()
  @IsISO8601({ strict: true })
  postingDate?: string;
}

export class CloseTemporaryOpeningDto {
  @ApiProperty({ description: 'The equity account that takes the difference (e.g. Owner’s Capital)' })
  @IsUUID()
  equityAccountId!: string;

  @ApiPropertyOptional({ example: '2026-11-14' })
  @IsOptional()
  @IsISO8601({ strict: true })
  postingDate?: string;
}

export class ConfirmUnitCostDto {
  @ApiProperty()
  @IsUUID()
  shopId!: string;

  @ApiProperty()
  @IsUUID()
  productId!: string;

  @ApiProperty({ example: 125.5 })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0.0001)
  @Max(99_999_999)
  unitCost!: number;
}

/**
 * The opening-balance tool. Reading the proposal needs accounting:read;
 * drafting entries needs accounting:post (submitting them follows the usual
 * journal rules, approval included); revaluing stock needs accounting:close.
 */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
@Controller('accounting/opening-balances')
export class AccountingOpeningBalancesController {
  constructor(private readonly opening: OpeningBalancesService) {}

  @RequirePermission('accounting:read')
  @Get()
  @ApiOperation({ summary: 'Proposed opening balances from open documents and stock, with the drafts already made' })
  proposal(@CurrentUser() user: RequestUser) {
    return this.opening.proposal(requireCompanyId(user));
  }

  @RequirePermission('accounting:post')
  @Post('drafts')
  @ApiOperation({ summary: 'Write the proposal as OPENING journal drafts against Temporary Opening (replacing earlier drafts)' })
  drafts(@CurrentUser() user: RequestUser, @Body() dto: GenerateOpeningDraftsDto) {
    return this.opening.generateDrafts(user, requireCompanyId(user), dto);
  }

  @RequirePermission('accounting:post')
  @Post('close-temporary')
  @ApiOperation({ summary: 'Draft the entry moving what is left in Temporary Opening to an equity account' })
  closeTemporary(@CurrentUser() user: RequestUser, @Body() dto: CloseTemporaryOpeningDto) {
    return this.opening.closeTemporary(user, requireCompanyId(user), dto);
  }

  @RequirePermission('accounting:close')
  @Post('unit-cost')
  @ApiOperation({ summary: 'Give stock with quantity but no value its unit cost (while the books are being set up)' })
  unitCost(@CurrentUser() user: RequestUser, @Body() dto: ConfirmUnitCostDto) {
    return this.opening.confirmUnitCost(user, requireCompanyId(user), dto);
  }
}
