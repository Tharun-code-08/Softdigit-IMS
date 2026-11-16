import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { GlAccountType, StatementBasis, StatementRowKind } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsEnum, IsIn, IsInt, IsISO8601, IsNotEmpty, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { PERIODICITIES, type Periodicity } from '../statement-builders';

export class StatementRowDto {
  @ApiProperty({ enum: StatementRowKind }) @IsEnum(StatementRowKind) kind!: StatementRowKind;
  @ApiProperty({ example: 'Gross profit' }) @IsString() @IsNotEmpty() @MaxLength(120) label!: string;
  @ApiPropertyOptional({ example: 'GP', description: 'What formulas call the row: a capital letter, then capitals, digits or underscores' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  code?: string | null;
  @ApiPropertyOptional({ type: [String], description: 'Accounts or groups it adds up (a group counts everything under it)' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  accountIds?: string[];
  @ApiPropertyOptional({ enum: GlAccountType, isArray: true, description: 'Account types it adds up' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsIn(Object.values(GlAccountType), { each: true })
  accountTypes?: string[];
  @ApiPropertyOptional({ description: 'Show credits positive (income, liabilities, equity)' }) @IsOptional() @IsBoolean() creditPositive?: boolean;
  @ApiPropertyOptional({ example: 'REV - COGS', description: 'Numbers, row codes, + − × ÷ and brackets' }) @IsOptional() @IsString() @MaxLength(300) formula?: string | null;
  @ApiPropertyOptional({ description: 'Show as a percentage' }) @IsOptional() @IsBoolean() isPercent?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() bold?: boolean;
  @ApiPropertyOptional({ minimum: 0, maximum: 4 }) @IsOptional() @IsInt() @Min(0) @Max(4) indent?: number;
  @ApiPropertyOptional({ description: 'Worked out for formulas, not shown' }) @IsOptional() @IsBoolean() hidden?: boolean;
}

export class SaveStatementTemplateDto {
  @ApiProperty({ example: 'Management profit and loss' }) @IsString() @IsNotEmpty() @MaxLength(120) name!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) description?: string;
  @ApiPropertyOptional({ enum: StatementBasis, default: StatementBasis.PERIOD, description: "PERIOD: each period's movement; BALANCE: the position at each period's end" })
  @IsOptional()
  @IsEnum(StatementBasis)
  basis?: StatementBasis;
  @ApiProperty({ type: [StatementRowDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => StatementRowDto)
  rows!: StatementRowDto[];
}

export class RunStatementQueryDto {
  @ApiPropertyOptional({ example: '2026-04-01', description: 'Defaults to the start of the current fiscal year' }) @IsOptional() @IsISO8601({ strict: true }) from?: string;
  @ApiPropertyOptional({ example: '2027-03-31', description: 'Defaults to today' }) @IsOptional() @IsISO8601({ strict: true }) to?: string;
  @ApiPropertyOptional({ enum: PERIODICITIES, default: 'YEARLY', description: 'One column per period; YEARLY is one column for the whole range' })
  @IsOptional()
  @IsIn(PERIODICITIES)
  periodicity?: Periodicity;
  @ApiPropertyOptional({ description: 'One shop only' }) @IsOptional() @IsUUID() shopId?: string;
}
