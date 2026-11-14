import { ApiPropertyOptional } from '@nestjs/swagger';
import { AccountingPeriodStatus } from '@prisma/client';
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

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
