import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, ValidateIf } from 'class-validator';
import { IsCalendarDay } from '../../common/dto/is-calendar-day.decorator';
import { FORMATS, type Format } from '../../common/spreadsheets/table-file';
import { HrSetupAnswer } from '../hr-setup/hr-setup.dto';
import { NO_SHOP } from '../hr-setup/roster.dto';
import { MonthDayDto, PersonDto } from './attendance.dto';
import { DayShiftDto } from './punches.dto';
import { REPORTS, type DayLine, type PersonLine, type Report, type ReportDay } from './report-lines';

const DAY = { message: 'Use a day like 2027-01-15.' };
/** A year far away would be a date that no column holds. */
const THIS_AGE = /^2\d{3}-/;
const SEARCH = { message: 'Search for at most 100 letters.' };

export class ReportDto {
  @ApiProperty({ format: 'date', example: '2026-12-01' })
  @IsCalendarDay(DAY)
  @Matches(THIS_AGE, DAY)
  from!: string;

  @ApiProperty({ format: 'date', description: 'Included. Days after today are left out', example: '2026-12-31' })
  @IsCalendarDay(DAY)
  @Matches(THIS_AGE, DAY)
  to!: string;

  @ApiPropertyOptional({ description: 'Only people whose home shop this is on the last day of the report; "none": people without a shop' })
  @ValidateIf((_, value) => value !== undefined && value !== NO_SHOP)
  @IsUUID(undefined, { message: 'Choose a shop from the list, or "none".' })
  shopId?: string;
}

export class ReportFileDto extends ReportDto {
  @ApiProperty({ enum: FORMATS })
  @IsIn(FORMATS, { message: 'Choose csv, xlsx or pdf.' })
  format!: Format;

  @ApiPropertyOptional({ description: 'Only people with this in their name or employee number', maxLength: 100 })
  @IsOptional()
  @IsString(SEARCH)
  @MaxLength(100, SEARCH)
  search?: string;
}

export class ReportNameDto {
  @ApiProperty({ enum: REPORTS })
  @IsIn(REPORTS, { message: 'There is no such report.' })
  report!: Report;
}

export class PersonLineDto extends PersonDto implements PersonLine {
  @ApiProperty({ description: 'Days, 0.5 for each half', example: 20.5 })
  present!: number;

  @ApiProperty({ description: 'Days, 0.5 for each half', example: 1.5 })
  absent!: number;

  @ApiProperty({ description: 'Days, 0.5 for each half', example: 0 })
  leave!: number;

  @ApiProperty({ description: 'Days, 0.5 for each half', example: 0 })
  unpaidLeave!: number;

  @ApiProperty({ description: 'Days, 0.5 for each half', example: 4 })
  off!: number;

  @ApiProperty({ description: 'Days, 0.5 for each half', example: 1 })
  holiday!: number;

  @ApiProperty({ type: 'integer', description: 'Days that have come and have no result yet' })
  open!: number;

  @ApiProperty({ type: 'integer', description: 'Days they came late' })
  late!: number;

  @ApiProperty({ type: 'integer' })
  lateMinutes!: number;

  @ApiProperty({ type: 'integer' })
  workedMinutes!: number;

  @ApiProperty({ type: 'integer', description: 'Days closed automatically' })
  closed!: number;

  @ApiProperty({ type: 'integer', description: 'Days that wait for HR' })
  waiting!: number;
}

class ReportDayDto extends MonthDayDto implements ReportDay {
  @ApiProperty({ type: DayShiftDto, nullable: true })
  shift!: DayShiftDto | null;
}

export class DayLineDto extends PersonDto implements DayLine {
  @ApiProperty({ type: ReportDayDto })
  day!: ReportDayDto;
}

export class ReportAboutDto {
  @ApiProperty({ format: 'date', description: 'The last day in the report: today when a later one was asked for' })
  to!: string;

  @ApiProperty({ type: 'integer', description: 'People the report is about, also those without a line' })
  people!: number;

  @ApiProperty({ type: 'integer', description: 'People who are left out, because attendance has not started for them in this period' })
  notStarted!: number;
}

export class PersonLinesAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: [PersonLineDto], description: 'By name' })
  data!: PersonLineDto[];

  @ApiProperty({ type: ReportAboutDto })
  meta!: ReportAboutDto;
}

export class DayLinesAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: [DayLineDto], description: 'By name, and then by the day' })
  data!: DayLineDto[];

  @ApiProperty({ type: ReportAboutDto })
  meta!: ReportAboutDto;
}
