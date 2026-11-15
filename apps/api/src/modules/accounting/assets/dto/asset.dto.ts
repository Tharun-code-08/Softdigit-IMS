import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AssetDisposalKind, DepreciationMethod, FixedAssetStatus } from '@prisma/client';
import { IsBoolean, IsEnum, IsInt, IsISO8601, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

export class SaveAssetCategoryDto {
  @ApiProperty({ example: 'Computers' }) @IsString() @IsNotEmpty() @MaxLength(80) name!: string;
  @ApiProperty({ description: 'The fixed asset account its assets sit in' }) @IsUUID() assetAccountId!: string;
  @ApiProperty() @IsUUID() accumulatedDepreciationAccountId!: string;
  @ApiProperty({ description: 'The expense account depreciation is charged to' }) @IsUUID() depreciationAccountId!: string;
  @ApiPropertyOptional({ enum: DepreciationMethod, default: DepreciationMethod.STRAIGHT_LINE }) @IsOptional() @IsEnum(DepreciationMethod) method?: DepreciationMethod;
  @ApiProperty({ example: 36, description: 'Useful life in months, as new assets start with' }) @IsInt() @Min(1) @Max(1200) usefulLifeMonths!: number;
  @ApiPropertyOptional({ example: 5, description: 'Residual value as a % of cost (default 5)' }) @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(99) residualPercent?: number;
  @ApiPropertyOptional({ example: 40, nullable: true, description: 'The Income Tax rate of the block (%), for the Income Tax depreciation report only' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  incomeTaxRate?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class DisposeFixedAssetDto {
  @ApiProperty({ example: '2026-11-16', description: 'The day it was sold or scrapped: today or earlier, not before depreciation already posted' })
  @IsISO8601({ strict: true })
  disposalDate!: string;
  @ApiProperty({ enum: AssetDisposalKind }) @IsEnum(AssetDisposalKind) kind!: AssetDisposalKind;
  @ApiPropertyOptional({ example: 45000, description: 'What it fetched (a sale), before any GST' }) @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(99_999_999_999_999) proceeds?: number;
  @ApiPropertyOptional({ description: 'The cash or bank account the proceeds came into' }) @IsOptional() @IsUUID() accountId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) remarks?: string;
}

export class IncomeTaxDepreciationQueryDto {
  @ApiPropertyOptional({ description: 'Default: the fiscal year containing today' }) @IsOptional() @IsUUID() fiscalYearId?: string;
}

export class SaveFixedAssetDto {
  @ApiProperty({ example: 'Laptop, accounts desk' }) @IsString() @IsNotEmpty() @MaxLength(160) name!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) description?: string;
  @ApiProperty() @IsUUID() categoryId!: string;
  @ApiProperty({ description: 'The shop that uses it: its depreciation is that shop’s expense' }) @IsUUID() shopId!: string;
  @ApiProperty({ example: '2026-11-16' }) @IsISO8601({ strict: true }) purchaseDate!: string;
  @ApiProperty({ example: 85000, description: 'What it cost, as in the fixed asset account (before any GST claimed as credit)' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(99_999_999_999_999)
  grossCost!: number;
  @ApiPropertyOptional({ description: 'Default: the category’s residual % of the cost' }) @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) residualValue?: number;
  @ApiPropertyOptional({ enum: DepreciationMethod, description: 'Default: the category’s' }) @IsOptional() @IsEnum(DepreciationMethod) method?: DepreciationMethod;
  @ApiPropertyOptional({ description: 'Months of useful life left from the depreciation start date (default: the category’s)' }) @IsOptional() @IsInt() @Min(1) @Max(1200) usefulLifeMonths?: number;
  @ApiPropertyOptional({ example: '2026-11-16', description: 'Depreciated from this day (default: the purchase date)' }) @IsOptional() @IsISO8601({ strict: true }) depreciationStartDate?: string;
  @ApiPropertyOptional({ description: 'Depreciation charged before the start date, for an asset older than the books' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  openingAccumulatedDepreciation?: number;
  @ApiPropertyOptional({ nullable: true, description: 'The supplier bill line that bought it (charged to the category’s asset account)' }) @IsOptional() @IsUUID() supplierBillItemId?: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'Income Tax written-down value brought forward, for an asset older than the books (default: its book value then); for the report only' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  incomeTaxOpeningWdv?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) remarks?: string;
}

export class CancelFixedAssetDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(500) reason!: string;
}

export class FixedAssetListQueryDto {
  @ApiPropertyOptional({ enum: FixedAssetStatus }) @IsOptional() @IsEnum(FixedAssetStatus) status?: FixedAssetStatus;
  @ApiPropertyOptional() @IsOptional() @IsUUID() categoryId?: string;
}
