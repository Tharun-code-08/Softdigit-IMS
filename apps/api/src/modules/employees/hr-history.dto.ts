import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsIn, IsInt, IsOptional, IsUUID, Matches, Max, Min } from 'class-validator';

/** What a line is about: the person's record, their login, their pay, a payroll run, who works for HR and sees salaries, leave types and days of leave, or shops, shifts, roster, holidays, attendance, settings, departments and the text of the privacy notice. */
export const HR_HISTORY_KINDS = ['employee', 'login', 'pay', 'run', 'rights', 'setup', 'leave'] as const;
export type HrHistoryKind = (typeof HR_HISTORY_KINDS)[number];

export class ListHrHistoryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @ApiPropertyOptional({ enum: HR_HISTORY_KINDS })
  @IsOptional()
  @IsIn(HR_HISTORY_KINDS)
  kind?: HrHistoryKind;

  @ApiPropertyOptional({ description: "First day (YYYY-MM-DD), in the company's time zone" })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Use a day like 2026-12-23' })
  @IsDateString({ strict: true })
  from?: string;

  @ApiPropertyOptional({ description: 'Last day, included' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Use a day like 2026-12-23' })
  @IsDateString({ strict: true })
  to?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  cursor?: string;

  @ApiPropertyOptional({ default: 20, maximum: 100 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  take?: number;
}
