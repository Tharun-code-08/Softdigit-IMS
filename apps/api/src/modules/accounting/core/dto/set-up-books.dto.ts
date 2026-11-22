import { ApiPropertyOptional } from '@nestjs/swagger';
import { AccountingPeriodStatus } from '@prisma/client';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, Min, ValidateIf } from 'class-validator';

export class SetUpBooksDto {
  @ApiPropertyOptional({ default: 'INDIA_STANDARD', enum: ['INDIA_STANDARD'] })
  @IsOptional()
  @IsString()
  @IsIn(['INDIA_STANDARD'])
  chartTemplate?: string;

  @ApiPropertyOptional({ default: 4, minimum: 1, maximum: 12, description: 'Month the fiscal year starts (4 = April)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(12)
  fiscalYearStartMonth?: number;
}

export class UpdateBooksSettingsDto {
  @ApiPropertyOptional({ example: 3, description: 'An exchange rate older than this many days on the date it is used is stale (6.1)' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(365)
  staleRateDays?: number;

  @ApiPropertyOptional({ description: 'Whether a stale exchange rate may still be used' })
  @IsOptional()
  @IsBoolean()
  allowStaleRates?: boolean;

  @ApiPropertyOptional({ nullable: true, example: 100000, description: 'Journal entries totalling at least this need approval by someone else; null turns approval off' })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  journalApprovalThreshold?: number | null;

  @ApiPropertyOptional({ nullable: true, example: 500000, description: 'Payment entries of at least this need approval by someone else; null turns approval off' })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  paymentApprovalThreshold?: number | null;

  @ApiPropertyOptional({ type: [Number], example: [30, 60, 90, 120], description: 'Default aging buckets in days: rising, up to eight' })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(8)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(3650, { each: true })
  agingBuckets?: number[];

  @ApiPropertyOptional({ example: 5, description: 'A bill from a goods receipt may come to at most this % more than the receipt (0 = not more)' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  overBillingPercent?: number;

  @ApiPropertyOptional({ example: 100, description: 'Late fee: a fixed charge each time an overdue invoice is charged (0 = none)' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1_000_000)
  lateFeeFixed?: number;

  @ApiPropertyOptional({ example: 18, description: 'Late fee: yearly interest % on what is open, for the days overdue (0 = none)' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  lateFeeAnnualPercent?: number;

  @ApiPropertyOptional({ example: 7, description: 'Days past the due date before a late fee can be charged' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(365)
  lateFeeGraceDays?: number;

  @ApiPropertyOptional({ example: 18, description: "GST % on a late fee's debit note" })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(28)
  lateFeeGstRate?: number;

  @ApiPropertyOptional({ nullable: true, description: 'Payment terms invoices get when neither they nor their customer name any; null clears it' })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsUUID()
  defaultCustomerTermsId?: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'Payment terms supplier bills get when neither they nor their supplier name any; null clears it' })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsUUID()
  defaultSupplierTermsId?: string | null;

  @ApiPropertyOptional({ nullable: true, example: 'AAACW1234K', description: "The company's PAN; null clears it" })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsString()
  @Matches(/^[A-Za-z]{5}[0-9]{4}[A-Za-z]$/, { message: 'PAN is five letters, four digits and a letter (e.g. AAACW1234K)' })
  pan?: string | null;

  @ApiPropertyOptional({ nullable: true, example: 'BLRA12345B', description: "The company's TAN, for TDS challans and Form 26Q; null clears it" })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsString()
  @Matches(/^[A-Za-z]{4}[0-9]{5}[A-Za-z]$/, { message: 'TAN is four letters, five digits and a letter (e.g. BLRA12345B)' })
  tan?: string | null;
}

export class CreateFiscalYearDto {
  @ApiPropertyOptional({ description: 'Calendar year it starts in; omitted, the year after the latest' })
  @IsOptional()
  @IsInt()
  @Min(2000)
  @Max(2100)
  startYear?: number;
}

export class SetPeriodStatusDto {
  @ApiPropertyOptional({ enum: [AccountingPeriodStatus.OPEN, AccountingPeriodStatus.LOCKED] })
  @IsIn([AccountingPeriodStatus.OPEN, AccountingPeriodStatus.LOCKED])
  status!: AccountingPeriodStatus;
}
