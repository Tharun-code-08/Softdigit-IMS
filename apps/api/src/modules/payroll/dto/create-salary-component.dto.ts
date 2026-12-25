import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { SalaryComponentType } from '@prisma/client';
import { PartKindDto } from './part-kind.dto';

export class CreateSalaryComponentDto extends PartKindDto {
  @ApiProperty({ description: 'Short code, e.g. BASIC, HRA, PF, PT', maxLength: 20 })
  @IsString()
  @MaxLength(20)
  code!: string;

  @ApiProperty({ maxLength: 100 })
  @IsString()
  @MaxLength(100)
  name!: string;

  @ApiPropertyOptional({ enum: SalaryComponentType, default: SalaryComponentType.EARNING })
  @IsOptional()
  @IsEnum(SalaryComponentType)
  type?: SalaryComponentType;

  @ApiPropertyOptional({ description: 'True for PF, ESI, TDS, professional tax', default: false })
  @IsOptional()
  @IsBoolean()
  isStatutory?: boolean;
}
