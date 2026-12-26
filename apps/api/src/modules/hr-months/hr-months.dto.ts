import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { HrLeaveKind, PayrollRunStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { IsCalendarDay } from '../../common/dto/is-calendar-day.decorator';
import { PersonDto } from '../attendance/attendance.dto';
import { HAND_RESULTS, type HandResult } from '../attendance/corrections';
import type { DayState, HalfResult } from '../attendance/day-result';
import { DAY_STATES } from '../attendance/punches.dto';
import { DAY, IsId, LOAD_AGAIN } from '../hr-leave/leave-fields';
import { HrSetupAnswer, TidyText } from '../hr-setup/hr-setup.dto';
import { NO_SHOP } from '../hr-setup/roster.dto';
import { BLOCKERS, type Blocker, type BlockingLine } from './blockers';
import type { LeaveLeft, MonthSums } from './locked-day';
import { WHY_NOT, type WhyNot } from './month-refusals';

/** Closing a month. */
const REASON = { message: 'Write why, with at most 500 letters.' };
const SHOP = { message: 'Choose a shop from the list, or "none".' };
const RESULT = { message: 'Choose PRESENT, ABSENT or UNPAID_LEAVE.' };
const aShop = (_: unknown, value: unknown) => value !== undefined && value !== NO_SHOP;
const isSaved = ({ preview }: { preview?: unknown }, value: unknown) => preview !== true || value !== undefined;

export class MonthParamDto {
  @ApiProperty({ description: 'YYYY-MM', example: '2027-01' })
  @Matches(/^2\d{3}-(0[1-9]|1[0-2])$/, { message: 'Use a month like 2027-01.' })
  month!: string;
}

export class ListOpenDto {
  @ApiPropertyOptional({ enum: BLOCKERS })
  @IsOptional()
  @IsIn(BLOCKERS, { message: 'Choose a kind from the list.' })
  kind?: Blocker;

  @ApiPropertyOptional({ description: 'Only people whose home shop this is on the last day of the month; "none": people without a shop' })
  @ValidateIf(aShop)
  @IsUUID(undefined, SHOP)
  shopId?: string;

  @ApiPropertyOptional({ type: 'integer', description: 'nextCursor of the page before' })
  @IsOptional()
  @Type(() => Number)
  @IsInt(LOAD_AGAIN)
  @Min(0, LOAD_AGAIN)
  cursor?: number;
}

export class ClosedPeopleQueryDto {
  @ApiPropertyOptional({ description: 'Only people whose home shop this is on the last day of the month; "none": people without a shop' })
  @ValidateIf(aShop)
  @IsUUID(undefined, SHOP)
  shopId?: string;
}

export class LockMonthDto {
  @ApiProperty({ format: 'uuid', description: 'Made once for each press, so sending it twice closes once' })
  @IsId(LOAD_AGAIN)
  key!: string;
}

export class LockPersonDto extends LockMonthDto {
  @ApiPropertyOptional({ enum: HAND_RESULTS, description: 'How the days count that nobody settled and that can no longer change. Asked for with DAYS_NOT_SETTLED' })
  @IsOptional()
  @IsIn(HAND_RESULTS, RESULT)
  unsettled?: HandResult;
}

export class ReopenMonthDto {
  @ApiPropertyOptional({ type: 'integer', minimum: 1, description: 'The version the page was opened with' })
  @IsOptional()
  @IsInt(LOAD_AGAIN)
  @Min(1, LOAD_AGAIN)
  version?: number;

  @ApiProperty({ maxLength: 500 })
  @TidyText()
  @MaxLength(500, REASON)
  @MinLength(1, REASON)
  @IsString(REASON)
  reason!: string;
}

export class TakeBackPaidDayDto {
  @ApiProperty({ maxLength: 500 })
  @TidyText()
  @MaxLength(500, REASON)
  @MinLength(1, REASON)
  @IsString(REASON)
  reason!: string;
}

export class KeepLockedDayDto extends TakeBackPaidDayDto {
  @ApiProperty({ format: 'uuid' })
  @IsId(LOAD_AGAIN)
  employeeId!: string;

  @ApiProperty({ format: 'date' })
  @IsCalendarDay(DAY)
  date!: string;
}

export class ChangePaidDayDto {
  @ApiProperty({ format: 'uuid' })
  @IsId(LOAD_AGAIN)
  employeeId!: string;

  @ApiProperty({ format: 'date' })
  @IsCalendarDay(DAY)
  date!: string;

  @ApiPropertyOptional({ enum: HAND_RESULTS, description: 'Left out: the half stays as it is, also when it is leave' })
  @IsOptional()
  @IsIn(HAND_RESULTS, RESULT)
  first?: HandResult;

  @ApiPropertyOptional({ enum: HAND_RESULTS, description: 'The same' })
  @IsOptional()
  @IsIn(HAND_RESULTS, RESULT)
  second?: HandResult;

  @ApiPropertyOptional({ maxLength: 500, description: 'Needed unless it is only a preview' })
  @TidyText()
  @ValidateIf(isSaved)
  @MaxLength(500, REASON)
  @MinLength(1, REASON)
  @IsString(REASON)
  reason?: string;

  @ApiPropertyOptional({ default: false, description: 'True: nothing is saved, and the answer says what it would change' })
  @IsOptional()
  @IsBoolean({ message: 'Say whether this is only a preview.' })
  preview?: boolean;
}

class WhyNotDto {
  @ApiProperty({ enum: WHY_NOT })
  code!: WhyNot;

  @ApiProperty({ description: 'The same as a sentence' })
  text!: string;
}

export const MONTH_STATES = ['OPEN', 'LOCKED', 'PAID'] as const;
export class MonthDto {
  @ApiProperty({ example: '2027-01' })
  month!: string;

  @ApiProperty({ enum: MONTH_STATES, description: 'PAID: closed, and its own pay run has paid somebody. A month that is not closed is OPEN, whatever its pay run says' })
  status!: (typeof MONTH_STATES)[number];

  @ApiProperty({ type: 'integer', nullable: true, description: 'Send it back when the month is opened again' })
  version!: number | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lockedAt!: string | null;

  @ApiProperty({ type: String, nullable: true })
  lockedBy!: string | null;

  @ApiProperty({ type: 'integer', nullable: true, description: 'How many people were closed with it' })
  people!: number | null;

  @ApiProperty({ type: 'integer', description: 'How many people were closed alone, such as somebody who left' })
  closedAlone!: number;

  @ApiProperty({ type: String, enum: PayrollRunStatus, nullable: true, description: 'The pay run of the month. PAID as soon as somebody was paid from it' })
  run!: PayrollRunStatus | null;

  @ApiProperty({ type: WhyNotDto, nullable: true, description: 'Null: it can be closed once nothing is open in it' })
  whyNotLock!: WhyNotDto | null;

  @ApiProperty({ type: WhyNotDto, nullable: true, description: 'Null: it can be opened again' })
  whyNotReopen!: WhyNotDto | null;

  @ApiProperty({ description: 'Whether paid days of it can be changed: its own pay run or a later one has paid somebody for it, of which this reader may know, and not by an own run of the Owner' })
  canChangePaidDays!: boolean;

  @ApiProperty({ type: String, nullable: true, description: 'Of a closed month: who has days in it that are not closed, such as somebody who was added late' })
  notClosed!: string | null;
}

export class OpenLineDto implements BlockingLine {
  @ApiProperty({ format: 'uuid' })
  employeeId!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  employeeCode!: string;

  @ApiProperty({ enum: BLOCKERS })
  code!: Blocker;

  @ApiProperty({ format: 'date' })
  date!: string;

  @ApiProperty({ type: String, enum: ['CORRECTION', 'LEAVE', 'PERMISSION'], nullable: true, description: 'With REQUEST' })
  about!: BlockingLine['about'];

  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'Of a request for leave or permission' })
  requestId!: string | null;

  @ApiProperty({ type: String, enum: DAY_STATES, nullable: true })
  state!: DayState | null;
}

export class OpenLinesDto {
  @ApiProperty({ type: 'object', additionalProperties: { type: 'integer' }, description: 'How many there are of each kind; a kind without any is left out', example: { DAY: 3, EXTRA_TIME: 1 } })
  counts!: Partial<Record<Blocker, number>>;

  @ApiProperty({ type: [OpenLineDto], description: 'By person and day, 100 at once' })
  lines!: OpenLineDto[];

  @ApiProperty({ type: 'integer', nullable: true })
  nextCursor!: number | null;
}

class MonthSumsDto implements MonthSums {
  @ApiProperty({ type: 'object', additionalProperties: { type: 'number' }, description: 'Days of each result; a half is 0.5', example: { PRESENT: 20, LEAVE: 4.5, UNPAID_LEAVE: 1.5, ABSENT: 0, OFF: 4, HOLIDAY: 1 } })
  days!: Record<HalfResult, number>;

  @ApiProperty({ type: 'integer' })
  withoutAttendance!: number;

  @ApiProperty({ type: 'integer', description: 'Minutes, as the six after it' })
  worked!: number;

  @ApiProperty({ type: 'integer', description: 'Without extra time that HR confirmed and without work on a holiday for double pay' })
  normal!: number;

  @ApiProperty({ type: 'integer' })
  extra!: number;

  @ApiProperty({ type: 'integer', description: 'Paid permission' })
  permission!: number;

  @ApiProperty({ type: 'integer', description: 'Permission above the limits' })
  overLimit!: number;

  @ApiProperty({ type: 'integer', description: 'Late and early' })
  missed!: number;

  @ApiProperty({ description: 'Paid holidays worked for double pay' })
  holidaysWorked!: number;

  @ApiProperty()
  daysWorked!: number;
}

class LeaveLeftDto implements LeaveLeft {
  @ApiProperty({ format: 'uuid' })
  typeId!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  shortName!: string;

  @ApiProperty({ enum: HrLeaveKind })
  kind!: HrLeaveKind;

  @ApiProperty({ description: 'In the month' })
  credited!: number;

  @ApiProperty({ description: 'In the month' })
  taken!: number;

  @ApiProperty({ description: 'On its last day' })
  left!: number;
}

export class PaidDayDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'date' })
  date!: string;

  @ApiProperty({ enum: HAND_RESULTS })
  first!: HandResult;

  @ApiProperty({ enum: HAND_RESULTS })
  second!: HandResult;

  @ApiProperty()
  reason!: string;

  @ApiProperty({ format: 'date-time' })
  at!: string;

  @ApiProperty({ type: String, nullable: true })
  by!: string | null;
}

export class ClosedPersonDto extends PersonDto {
  @ApiProperty({ type: MonthSumsDto })
  sums!: MonthSumsDto;

  @ApiProperty({ type: [LeaveLeftDto] })
  leave!: LeaveLeftDto[];

  @ApiProperty({ description: 'Not with everybody, but alone' })
  closedAlone!: boolean;

  @ApiProperty({ type: [PaidDayDto], description: 'What HR changed after the month was paid. The sums are those of the closed month, without it' })
  paidDays!: PaidDayDto[];
}

/** The answers as they are sent, inside the usual envelope. */
export class MonthsAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: [MonthDto], description: 'The newest first. Empty while no first month is set' })
  data!: MonthDto[];
}
export class MonthAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: MonthDto })
  data!: MonthDto;
}
export class OpenLinesAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: OpenLinesDto })
  data!: OpenLinesDto;
}
export class ClosedPeopleAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: [ClosedPersonDto] })
  data!: ClosedPersonDto[];
}
