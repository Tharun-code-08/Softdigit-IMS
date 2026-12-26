import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsOptional, IsUUID } from 'class-validator';
import { SalaryPartCalc, SalaryPartKind, SalaryWageGroup } from '@prisma/client';

/** What a pay part is. Only for a company with the new payroll. */
export class PartKindDto {
  @ApiPropertyOptional({ enum: SalaryPartKind, description: 'A kind of its type. Once there it can change and not go' })
  @IsOptional()
  @IsEnum(SalaryPartKind)
  kind?: SalaryPartKind;

  @ApiPropertyOptional({ enum: SalaryWageGroup, description: 'How an earning counts for PF and ESI. Not sent: as its kind starts' })
  @IsOptional()
  @IsEnum(SalaryWageGroup)
  wageGroup?: SalaryWageGroup;

  @ApiPropertyOptional({ enum: SalaryPartCalc, description: 'How it is typed for people from now on. An earning with a kind can be a percentage of another earning' })
  @IsOptional()
  @IsEnum(SalaryPartCalc)
  calc?: SalaryPartCalc;

  @ApiPropertyOptional({ format: 'uuid', description: 'The earning that it is a percentage of. Counts only with PERCENT' })
  @IsOptional()
  @IsUUID()
  percentOfId?: string;

  @ApiPropertyOptional({ description: 'Whether unpaid days make it less. Only an earning with a kind can be paid in full' })
  @IsOptional()
  @IsBoolean()
  reducedForUnpaid?: boolean;

  @ApiPropertyOptional({ description: 'Whether an earning counts for professional tax. Another kind brings its own answer' })
  @IsOptional()
  @IsBoolean()
  countsForPt?: boolean;

  @ApiPropertyOptional({ description: 'Whether an earning is taxable pay. Another kind brings its own answer' })
  @IsOptional()
  @IsBoolean()
  taxable?: boolean;
}
