import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PayLineUnit } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsEnum, IsNumber, IsOptional, IsString, IsUUID, MaxLength, Min } from 'class-validator';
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

  @ApiPropertyOptional({ enum: PayLineUnit, default: PayLineUnit.AMOUNT, description: 'PERCENT: the amount is a percentage, for a part that is one. Only with the new payroll' })
  @IsOptional()
  @IsEnum(PayLineUnit)
  unit?: PayLineUnit;

  @ApiPropertyOptional({ maxLength: 500, description: 'Why the pay changes. Needed with the new payroll, and refused without it' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || undefined : value))
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
