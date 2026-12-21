import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNumber, IsOptional, IsString, IsUUID, MaxLength, Min } from 'class-validator';
import { SalaryComponentType } from '@prisma/client';

/** A manual line on a payslip: either a catalogue component by id, or a free-text name. */
export class PayslipLineDto {
  @ApiPropertyOptional({ description: 'The catalogue component; omit for a fully manual line' })
  @IsOptional()
  @IsUUID()
  componentId?: string;

  @ApiPropertyOptional({ description: 'Required without a component', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ enum: SalaryComponentType, description: 'For a manual line without a component' })
  @IsOptional()
  @IsString()
  type?: SalaryComponentType;

  @ApiProperty()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount!: number;
}
