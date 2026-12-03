import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BudgetAction, BudgetStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class BudgetAccountDto {
  @ApiProperty() @IsUUID() accountId!: string;
  @ApiProperty({ example: 120000, description: 'The budget for the whole fiscal year, in the base currency' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99_999_999_999_999)
  amount!: number;
}

export class SaveBudgetDto {
  @ApiProperty() @IsUUID() fiscalYearId!: string;
  @ApiProperty({ description: 'The cost center the budget is for; a group covers the cost centers under it' }) @IsUUID() costCenterId!: string;
  @ApiPropertyOptional({
    nullable: true,
    description: "Only this dimension value's lines within the cost center, such as project P-1; none covers them all. Left out on a change, the budget keeps its own",
  })
  @IsOptional()
  @IsUUID()
  dimensionValueId?: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'How the year is spread over its months; none spreads it evenly' })
  @IsOptional()
  @IsUUID()
  monthlyDistributionId?: string | null;
  @ApiPropertyOptional({ enum: BudgetAction, description: 'Over the budget for the year (default STOP)' }) @IsOptional() @IsEnum(BudgetAction) annualAction?: BudgetAction;
  @ApiPropertyOptional({ enum: BudgetAction, description: 'Over the budget for the year to the end of the month (default WARN)' })
  @IsOptional()
  @IsEnum(BudgetAction)
  monthlyAction?: BudgetAction;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) remarks?: string;
  @ApiProperty({ type: [BudgetAccountDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(300)
  @ValidateNested({ each: true })
  @Type(() => BudgetAccountDto)
  accounts!: BudgetAccountDto[];
}

export class CancelBudgetDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(500) reason!: string;
}

export class BudgetListQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() fiscalYearId?: string;
  @ApiPropertyOptional({ enum: BudgetStatus }) @IsOptional() @IsEnum(BudgetStatus) status?: BudgetStatus;
}

export class BudgetVarianceQueryDto {
  @ApiPropertyOptional({ description: 'Default: the fiscal year containing today' }) @IsOptional() @IsUUID() fiscalYearId?: string;
  @ApiPropertyOptional({ description: 'Only the budget of this cost center' }) @IsOptional() @IsUUID() costCenterId?: string;
  @ApiPropertyOptional({ description: 'Only the budgets for this dimension value' }) @IsOptional() @IsUUID() dimensionValueId?: string;
  @ApiPropertyOptional({ example: '2026-11', description: 'Budget and actual to the end of this month (default: this month, within the year)' })
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'through is a month: YYYY-MM' })
  through?: string;
}

export class DistributionMonthDto {
  @ApiProperty({ minimum: 1, maximum: 12, description: '1 = January' }) @IsInt() @Min(1) @Max(12) month!: number;
  @ApiProperty({ example: 8.3333 }) @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) @Max(100) percent!: number;
}

export class SaveDistributionDto {
  @ApiProperty({ example: 'Festive season' }) @IsString() @IsNotEmpty() @MaxLength(80) name!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) description?: string;
  @ApiProperty({ type: [DistributionMonthDto], description: 'Each calendar month once; the shares add up to 100' })
  @IsArray()
  @ArrayMinSize(12)
  @ArrayMaxSize(12)
  @ValidateNested({ each: true })
  @Type(() => DistributionMonthDto)
  months!: DistributionMonthDto[];
}
