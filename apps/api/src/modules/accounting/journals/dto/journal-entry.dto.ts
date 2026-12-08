import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { GlPartyType, JournalEntryStatus, JournalEntryType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsInt,
  IsISO8601,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class JournalEntryLineDto {
  @ApiProperty()
  @IsUUID()
  accountId!: string;

  @ApiPropertyOptional({ example: 1500 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  debit?: number;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  credit?: number;

  @ApiPropertyOptional({ description: 'Required on income, expense, stock, tax and party lines' })
  @IsOptional()
  @IsUUID()
  shopId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  costCenterId?: string;

  @ApiPropertyOptional({ enum: GlPartyType, description: 'Required on receivable (customer) and payable (supplier) lines' })
  @IsOptional()
  @IsEnum(GlPartyType)
  partyType?: GlPartyType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  partyId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  remarks?: string;

  @ApiPropertyOptional({ example: { '9b2f…': '4c1d…' }, description: 'Accounting dimensions: { dimensionId: valueId }' })
  @IsOptional()
  @IsObject()
  dimensions?: Record<string, string>;
}

export class SaveJournalEntryDto {
  @ApiPropertyOptional({ enum: JournalEntryType, default: JournalEntryType.JOURNAL })
  @IsOptional()
  @IsEnum(JournalEntryType)
  entryType?: JournalEntryType;

  @ApiPropertyOptional({ example: '2026-11-14', description: "Defaults to today in the company's time zone" })
  @IsOptional()
  @IsISO8601({ strict: true })
  postingDate?: string;

  @ApiPropertyOptional({ description: 'Cheque number, bill number or other outside reference' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  reference?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  remarks?: string;

  @ApiProperty({ type: [JournalEntryLineDto] })
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => JournalEntryLineDto)
  lines!: JournalEntryLineDto[];
}

export class SubmitJournalEntryDto {
  @ApiPropertyOptional({ description: 'Who approves it, when its total reaches the approval threshold' })
  @IsOptional()
  @IsUUID()
  approverId?: string;
}

export class CancelJournalEntryDto {
  @ApiProperty({ description: 'Why it is cancelled (kept on the entry and in the audit log)' })
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

export class ListJournalEntriesDto {
  @ApiPropertyOptional({ enum: JournalEntryStatus })
  @IsOptional()
  @IsEnum(JournalEntryStatus)
  status?: JournalEntryStatus;

  @ApiPropertyOptional({ example: '2026-04-01' })
  @IsOptional()
  @IsISO8601({ strict: true })
  from?: string;

  @ApiPropertyOptional({ example: '2027-03-31' })
  @IsOptional()
  @IsISO8601({ strict: true })
  to?: string;

  @ApiPropertyOptional({ description: 'Page number. When sent, the reply is { rows, pagination } instead of a plain list.' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 50, maximum: 200, description: 'Rows per page (with page).' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;

  @ApiPropertyOptional({ description: 'Search text (with page).' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}
