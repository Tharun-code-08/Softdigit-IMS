import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';
import { SalaryPartKind, SalaryWageGroup } from '@prisma/client';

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
}
