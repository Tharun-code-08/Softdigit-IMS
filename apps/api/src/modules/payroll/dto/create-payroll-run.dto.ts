import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class CreatePayrollRunDto {
  @ApiProperty({ description: 'The year paid for, e.g. 2027' })
  @IsInt()
  @Min(2000)
  @Max(2100)
  periodYear!: number;

  @ApiProperty({ description: 'The month paid for, 1-12' })
  @IsInt()
  @Min(1)
  @Max(12)
  periodMonth!: number;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
