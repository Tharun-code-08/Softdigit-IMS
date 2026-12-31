import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDateString, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class ReportPeriodDto {
  @ApiPropertyOptional({ description: 'First day, yyyy-mm-dd. Left out: the first of the month of the last day' }) @IsOptional() @Matches(DAY) @IsDateString({ strict: true }) from?: string;
  @ApiPropertyOptional({ description: 'Last day, yyyy-mm-dd. Left out: today' }) @IsOptional() @Matches(DAY) @IsDateString({ strict: true }) to?: string;
}

export class ReportRecordsDto extends ReportPeriodDto {
  @ApiProperty() @IsString() @MaxLength(100) row!: string;
  @ApiProperty() @IsString() @MaxLength(40) column!: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10_000) page?: number;
}

export class CalendarDto {
  @ApiPropertyOptional({ description: 'yyyy-mm. Left out: this month' }) @IsOptional() @Matches(/^\d{4}-(0[1-9]|1[0-2])$/) month?: string;
}
