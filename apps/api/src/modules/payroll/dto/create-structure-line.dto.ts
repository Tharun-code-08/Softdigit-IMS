import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNumber, IsOptional, IsUUID, Min } from 'class-validator';
import { IsCalendarDay } from '../../../common/dto/is-calendar-day.decorator';

export class CreateStructureLineDto {
  @ApiProperty()
  @IsUUID()
  componentId!: string;

  @ApiProperty({ description: 'Flat amount per month (or per hour for hourly-paid staff, but for a deduction in a company with the new payroll); 0 only for an earning' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  amount!: number;

  @ApiPropertyOptional({ description: "The first day it is paid (YYYY-MM-DD); defaults to today in the company's time zone" })
  @IsOptional()
  @IsCalendarDay({ minYear: 2000 })
  effectiveFrom?: string;
}
