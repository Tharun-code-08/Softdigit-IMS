import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsNumber, IsOptional, IsString, Length, Max, Min, ValidateNested } from 'class-validator';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { ExchangeRatesService } from './exchange-rates.service';
import { RequiresPlanFeature } from '../../billing/decorators/requires-plan-feature.decorator';

export class ExchangeRateDto {
  @ApiProperty({ example: 'USD' }) @IsString() @Length(3, 3) currency!: string;
  @ApiProperty({ example: '2026-11-15' }) @IsDateString() rateDate!: string;
  @ApiProperty({ example: 83.25, description: 'Units of the base currency for one unit of the currency' }) @IsNumber({ maxDecimalPlaces: 8 }) @Min(0.00000001) @Max(999999999) rate!: number;
}

export class ExchangeRatesBulkDto {
  @ApiProperty({ type: [ExchangeRateDto] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(1000) @ValidateNested({ each: true }) @Type(() => ExchangeRateDto) rates!: ExchangeRateDto[];
}

export class ExchangeRatesQueryDto {
  @ApiPropertyOptional({ example: 'USD' }) @IsOptional() @IsString() @Length(3, 3) currency?: string;
}

export class RateLookupQueryDto {
  @ApiProperty({ example: 'USD' }) @IsString() @Length(3, 3) currency!: string;
  @ApiPropertyOptional({ example: '2026-11-15', description: 'Defaults to today' }) @IsOptional() @IsDateString() date?: string;
}

/** Exchange rates: reading needs accounting:read; entering them, accounting:post. */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
// Advanced accounting: Starter and Growth. Reads stay open after a downgrade.
@RequiresPlanFeature('accounting_advanced')
@Controller('accounting')
export class ExchangeRatesController {
  constructor(private readonly rates: ExchangeRatesService) {}

  @RequirePermission('accounting:read')
  @Get('currencies')
  @ApiOperation({ summary: 'The currencies the books know, with their decimals' })
  currencies() {
    return this.rates.currencies();
  }

  @RequirePermission('accounting:read')
  @Get('exchange-rates')
  @ApiOperation({ summary: "Each currency's latest rate with its age today, and the rates entered (newest first)" })
  list(@CurrentUser() user: RequestUser, @Query() query: ExchangeRatesQueryDto) {
    return this.rates.list(requireCompanyId(user), query);
  }

  @RequirePermission('accounting:read')
  @Get('exchange-rates/lookup')
  @ApiOperation({ summary: 'The rate a document dated on a day would use, whether it is stale, and whether it can be used' })
  lookup(@CurrentUser() user: RequestUser, @Query() query: RateLookupQueryDto) {
    return this.rates.lookup(requireCompanyId(user), query.currency, query.date);
  }

  @RequirePermission('accounting:post')
  @Post('exchange-rates')
  @ApiOperation({ summary: 'Enter a rate (one for the same currency and day is replaced)' })
  upsert(@CurrentUser() user: RequestUser, @Body() dto: ExchangeRateDto) {
    return this.rates.upsert(user, requireCompanyId(user), dto);
  }

  @RequirePermission('accounting:post')
  @Post('exchange-rates/bulk')
  @ApiOperation({ summary: 'Enter many rates at once; all are checked before any is saved' })
  bulk(@CurrentUser() user: RequestUser, @Body() dto: ExchangeRatesBulkDto) {
    return this.rates.bulk(user, requireCompanyId(user), dto.rates);
  }

  @RequirePermission('accounting:post')
  @Delete('exchange-rates/:id')
  @ApiOperation({ summary: 'Delete a rate' })
  remove(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.rates.remove(user, requireCompanyId(user), id);
  }
}
