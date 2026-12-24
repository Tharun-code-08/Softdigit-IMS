import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { EmploymentType, HrLeavingKind, HrLegalGroup } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength, ValidateIf } from 'class-validator';
import { IsCalendarDay } from '../../common/dto/is-calendar-day.decorator';
import { HrSetupAnswer, TidyText } from '../hr-setup/hr-setup.dto';

const DAY = { message: 'Use a day like 2027-01-15.' };
const WHY = { message: 'Write why.' };
const REASON = { message: 'The reason can have at most 500 letters.' };
/** Left out: it stays as it is. Null: none. */
const IfSet = () => ValidateIf((_, value) => value !== undefined && value !== null);
/** Left out: it stays as it is. There is always one, so null is refused. */
const IfSent = () => ValidateIf((_, value) => value !== undefined);
const TextOrNull = () => Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') || null : value));

class OfVersion {
  @ApiPropertyOptional({ type: 'integer', description: 'The version of the job that was opened. Another one now: CHANGED_MEANWHILE' })
  @IsOptional()
  @IsInt({ message: 'Send the version of the job.' })
  version?: number;
}

export class ChangeJobDto extends OfVersion {
  @ApiProperty({ format: 'date', description: 'From the first day of last month to one year ahead. A second change from the same day goes into the first one', example: '2027-01-15' })
  @IsCalendarDay(DAY)
  from!: string;

  @ApiProperty({ maxLength: 500, example: 'Runs the evening counter' })
  @TidyText()
  @IsString(WHY)
  @IsNotEmpty(WHY)
  @MaxLength(500, REASON)
  reason!: string;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  @IfSet()
  @IsUUID(undefined, { message: 'Choose a shop from the list.' })
  shopId?: string | null;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  @IfSet()
  @IsUUID(undefined, { message: 'Choose a department from the list.' })
  departmentId?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 100, example: 'Senior cashier' })
  @TextOrNull()
  @IfSet()
  @IsString({ message: 'Write a designation.' })
  @MaxLength(100, { message: 'The designation can have at most 100 letters.' })
  designation?: string | null;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true, description: 'An employee who works here on that day' })
  @IfSet()
  @IsUUID(undefined, { message: 'Choose a manager from the list.' })
  managerId?: string | null;

  @ApiPropertyOptional({ enum: EmploymentType })
  @IfSent()
  @IsIn(Object.values(EmploymentType), { message: 'Choose FULL_TIME, PART_TIME, CONTRACT or INTERN.' })
  employmentType?: EmploymentType;

  @ApiPropertyOptional({ enum: HrLegalGroup, nullable: true, description: 'TRAVELLING: the work is mainly travelling' })
  @IfSet()
  @IsIn(Object.values(HrLegalGroup), { message: 'Choose MANAGER, SUPERVISOR, WORKER or TRAVELLING.' })
  legalGroup?: HrLegalGroup | null;

  @ApiPropertyOptional()
  @IfSent()
  @IsBoolean({ message: 'Choose yes or no.' })
  apprentice?: boolean;
}

export class TakeBackJobChangeDto extends OfVersion {
  @ApiProperty({ format: 'date', description: 'The first day of the change, later than today. The whole change goes, with the shop', example: '2027-02-01' })
  @IsCalendarDay(DAY)
  from!: string;
}

export class ChangeJoiningDayDto extends OfVersion {
  @ApiProperty({ format: 'date', description: 'At most one year ahead, and not after the last day', example: '2027-01-15' })
  @IsCalendarDay({ ...DAY, minYear: 1900 })
  day!: string;

  @ApiProperty({ maxLength: 500, example: 'Starts two weeks later' })
  @TidyText()
  @IsString(WHY)
  @IsNotEmpty(WHY)
  @MaxLength(500, REASON)
  reason!: string;
}

export class SetLastDayDto extends OfVersion {
  @ApiProperty({ format: 'date', description: 'From the first day of last month to one year ahead. The one that is saved already may always be sent again', example: '2026-12-31' })
  @IsCalendarDay(DAY)
  day!: string;

  @ApiProperty({ enum: HrLeavingKind })
  @IsIn(Object.values(HrLeavingKind), { message: 'Choose how the job ends.' })
  kind!: HrLeavingKind;

  @ApiPropertyOptional({ maxLength: 500, description: 'Needed for OTHER, for DISMISSED, and when a last day changes', example: 'Moves to Madurai' })
  @TextOrNull()
  @IfSet()
  @IsString(WHY)
  @MaxLength(500, REASON)
  reason?: string | null;
}

export class TakeBackLastDayDto extends OfVersion {
  @ApiProperty({ maxLength: 500, example: 'Stays after all' })
  @TidyText()
  @IsString(WHY)
  @IsNotEmpty(WHY)
  @MaxLength(500, REASON)
  reason!: string;
}

export class RefDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Main shop' })
  name!: string;
}

class JobManagerDto extends RefDto {
  @ApiProperty({ example: 'EMP-00003' })
  employeeCode!: string;
}

export const JOB_LINE_FIELDS = ['shop', 'department', 'designation', 'manager', 'employmentType', 'legalGroup', 'apprentice'] as const;
export const JOB_LINE_STATES = ['PAST', 'CURRENT', 'COMING'] as const;

export class JobLineDto {
  @ApiProperty({ type: String, format: 'date', nullable: true, description: 'Null for the first line, which holds from any day', example: '2027-01-15' })
  from!: string | null;

  @ApiProperty({ enum: JOB_LINE_STATES, description: 'CURRENT: today; before the joining day that of the joining day, and after leaving that of the last day' })
  state!: (typeof JOB_LINE_STATES)[number];

  @ApiProperty({ enum: JOB_LINE_FIELDS, isArray: true, description: 'What changed on this day. The rest is as before' })
  changed!: (typeof JOB_LINE_FIELDS)[number][];

  @ApiProperty({ type: RefDto, nullable: true })
  shop!: RefDto | null;

  @ApiProperty({ type: RefDto, nullable: true })
  department!: RefDto | null;

  @ApiProperty({ type: String, nullable: true, example: 'Senior cashier' })
  designation!: string | null;

  @ApiProperty({ type: JobManagerDto, nullable: true })
  manager!: JobManagerDto | null;

  @ApiProperty({ enum: EmploymentType })
  employmentType!: EmploymentType;

  @ApiProperty({ enum: HrLegalGroup, nullable: true })
  legalGroup!: HrLegalGroup | null;

  @ApiProperty()
  apprentice!: boolean;

  @ApiProperty({ type: String, nullable: true, example: 'Runs the evening counter' })
  reason!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'Null when nobody entered it: the first line, and what an older version of the server saved', example: 'Suganya Natarajan' })
  by!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  at!: string | null;
}

export class JobLastDayDto {
  @ApiProperty({ format: 'date', example: '2026-12-31' })
  day!: string;

  @ApiProperty({ enum: HrLeavingKind })
  kind!: HrLeavingKind;

  @ApiProperty({ type: String, nullable: true })
  reason!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'Null when it was taken over from the record', example: 'Suganya Natarajan' })
  by!: string | null;

  @ApiProperty({ format: 'date-time' })
  at!: string;

  @ApiProperty({ type: String, format: 'date', nullable: true, description: 'Until the end of this day the phone may still send check-ins that wait on it. Null without a login for the HR app', example: '2027-01-02' })
  loginSendsUntil!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'When the server closed the login because of this day' })
  loginClosedAt!: string | null;
}

export class JobDto {
  @ApiProperty({ type: 'integer', description: 'Goes up with every change. A change sends the one that was opened' })
  version!: number;

  @ApiProperty({ type: String, format: 'date', nullable: true, example: '2025-06-02' })
  joiningDay!: string | null;

  @ApiProperty({ type: [JobLineDto], description: 'Newest first. Never empty' })
  lines!: JobLineDto[];

  @ApiProperty({ type: JobLastDayDto, nullable: true })
  lastDay!: JobLastDayDto | null;

  @ApiProperty({ type: [RefDto], description: 'Who works here and reports to this person today, by name' })
  leads!: RefDto[];

  @ApiProperty({ enum: ['OPEN', 'CLOSED'], nullable: true, description: 'A login of this person that works for HR alone: open, or closed with the last day. Null without one, and when HR has blocked it' })
  hrLogin!: 'OPEN' | 'CLOSED' | null;

  @ApiProperty({ description: 'False without the right to change it, and for the own record' })
  canChange!: boolean;
}

export class JobAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: JobDto })
  data!: JobDto;
}
