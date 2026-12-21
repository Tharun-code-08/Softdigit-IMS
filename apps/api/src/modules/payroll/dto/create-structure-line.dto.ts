import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsNumber, IsOptional, IsUUID, Min } from 'class-validator';

export class CreateStructureLineDto {
  @ApiPropertyOptional()
  @IsUUID()
  componentId!: string;

  @ApiPropertyOptional({ description: 'Flat amount per month (or per hour for hourly-paid staff)' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  amount!: number;

  @ApiPropertyOptional({ description: 'From this date on (ISO date); defaults to today' })
  @IsOptional()
  @IsDateString({ strict: true })
  effectiveFrom?: string;
}
