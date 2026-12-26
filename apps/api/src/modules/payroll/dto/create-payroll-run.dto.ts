import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { Equals, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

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

  @ApiPropertyOptional({ enum: [true], description: "The Owner's own run of the month, for the people whose pay is hidden. For the Owner alone, and only of the new payroll" })
  // As it was sent: any other word would become true.
  @Transform(({ obj }: { obj: { ownerOnly?: unknown } }) => obj.ownerOnly)
  @IsOptional()
  @Equals(true)
  ownerOnly?: true;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
