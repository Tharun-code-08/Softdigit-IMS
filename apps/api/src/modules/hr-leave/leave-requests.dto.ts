import { ApiProperty, ApiPropertyOptional, PickType } from '@nestjs/swagger';
import { HrLeavePart, HrRequestStepKind } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { IsCalendarDay } from '../../common/dto/is-calendar-day.decorator';
import { PersonDto } from '../attendance/attendance.dto';
import { AttendanceShopDto } from '../attendance/punches.dto';
import { HrSetupAnswer, TidyText } from '../hr-setup/hr-setup.dto';
import { NO_SHOP } from '../hr-setup/roster.dto';
import type { LeaveCount } from './leave-count';
import { DAY, IsId, LOAD_AGAIN, sent, THIS_AGE } from './leave-fields';

const PEOPLE = { message: 'Choose 1 to 200 people.' };
const PART = { message: 'Choose the whole day, the first half or the second half.' };
const REASON = { message: 'Write why.' };
const SHOP = { message: 'Choose a shop from the list, or "none".' };
const TYPE = { message: 'Choose a leave type from the list.' };
const TAKE = { message: 'Ask for 1 to 100 at a time.' };
const YES_OR_NO = { message: 'Send true or false.' };
const MOST_DATES = 190;

const lowerCase = Transform(({ value }: { value: unknown }) => (Array.isArray(value) ? value.map((one: unknown) => (typeof one === 'string' ? one.toLowerCase() : one)) : value));
const isSaved = ({ preview }: { preview?: unknown }) => preview !== true;

class DatesDto {
  @ApiProperty({ format: 'date', example: '2027-01-15' })
  @IsCalendarDay(DAY)
  @Matches(THIS_AGE, DAY)
  from!: string;

  @ApiProperty({ format: 'date', description: 'At most 190 days', example: '2027-01-18' })
  @IsCalendarDay(DAY)
  @Matches(THIS_AGE, DAY)
  to!: string;

  @ApiProperty({ enum: HrLeavePart, description: 'Half a day only for a single day, of a type that has half days' })
  @IsIn(Object.values(HrLeavePart), PART)
  part!: HrLeavePart;

  @ApiPropertyOptional({ maxLength: 500, description: 'The person may read it. Only a preview needs none', example: 'Family wedding' })
  @TidyText()
  @ValidateIf(isSaved)
  @IsString(REASON)
  @IsNotEmpty(REASON)
  @MaxLength(500, { message: 'The reason can have at most 500 letters.' })
  reason?: string;

  @ApiProperty({ description: 'Answers what it would take, and saves nothing' })
  @IsBoolean(YES_OR_NO)
  preview!: boolean;
}

export class RecordLeaveDto extends DatesDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Made once, so sending it twice records it once. Only a preview needs none' })
  @ValidateIf(isSaved)
  @IsId(LOAD_AGAIN)
  key?: string;

  @ApiProperty({ type: [String], format: 'uuid', minItems: 1, maxItems: 200 })
  @lowerCase
  @IsArray(PEOPLE)
  @ArrayMinSize(1, PEOPLE)
  @ArrayMaxSize(200, PEOPLE)
  @ArrayUnique(PEOPLE)
  @IsUUID(undefined, { each: true, ...PEOPLE })
  employeeIds!: string[];

  @ApiProperty({ format: 'uuid' })
  @IsId(TYPE)
  typeId!: string;
}

export class ChangeLeaveDto extends DatesDto {
  @ApiProperty({ type: 'integer', minimum: 1, description: 'The version the leave was opened with' })
  @IsInt(LOAD_AGAIN)
  @Min(1, LOAD_AGAIN)
  version!: number;
}

export class CancelLeaveDto {
  @ApiProperty({ type: 'integer', minimum: 1, description: 'The version the leave was opened with' })
  @IsInt(LOAD_AGAIN)
  @Min(1, LOAD_AGAIN)
  version!: number;

  @ApiProperty({ maxLength: 500, description: 'The person may read it', example: 'The trip is off' })
  @TidyText()
  @IsString(REASON)
  @IsNotEmpty(REASON)
  @MaxLength(500, { message: 'The reason can have at most 500 letters.' })
  reason!: string;
}

export class TakeOutDto extends CancelLeaveDto {
  @ApiProperty({ type: [String], format: 'date', minItems: 1, maxItems: MOST_DATES, description: 'Days that count as leave here' })
  @IsArray(DAY)
  @ArrayMinSize(1, DAY)
  @ArrayMaxSize(MOST_DATES, DAY)
  @ArrayUnique(DAY)
  @IsCalendarDay({ each: true, ...DAY })
  @Matches(THIS_AGE, { each: true, ...DAY })
  dates!: string[];
}

export class ListLeaveDto {
  @ApiPropertyOptional({ enum: ['APPROVED', 'CANCELLED'], description: 'Without it both' })
  @ValidateIf(sent)
  @IsIn(['APPROVED', 'CANCELLED'], { message: 'Choose APPROVED or CANCELLED.' })
  status?: 'APPROVED' | 'CANCELLED';

  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf(sent)
  @IsId(TYPE)
  typeId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf(sent)
  @IsId({ message: 'Choose a person from the list.' })
  employeeId?: string;

  @ApiPropertyOptional({ description: 'Only people whose home shop this is today; "none": people without a shop' })
  @ValidateIf((_, value: unknown) => value !== undefined && value !== NO_SHOP)
  @IsUUID(undefined, SHOP)
  shopId?: string;

  @ApiPropertyOptional({ format: 'date', description: 'Leave that touches this day or a later one' })
  @ValidateIf(sent)
  @IsCalendarDay(DAY)
  @Matches(THIS_AGE, DAY)
  from?: string;

  @ApiPropertyOptional({ format: 'date', description: 'Leave that touches this day or an earlier one' })
  @ValidateIf(sent)
  @IsCalendarDay(DAY)
  @Matches(THIS_AGE, DAY)
  to?: string;

  @ApiPropertyOptional({ maxLength: 100, description: 'Matches name or employee number' })
  @TidyText()
  @IsOptional()
  @IsString({ message: 'Type a name or a number.' })
  @MaxLength(100, { message: 'Type at most 100 letters.' })
  search?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'meta.nextCursor of the page before' })
  @ValidateIf(sent)
  @IsId(LOAD_AGAIN)
  cursor?: string;

  @ApiPropertyOptional({ type: 'integer', minimum: 1, maximum: 100, default: 50 })
  @ValidateIf(sent)
  @Type(() => Number)
  @IsInt(TAKE)
  @Min(1, TAKE)
  @Max(100, TAKE)
  take?: number;
}

export class LeaveMonthQueryDto {
  @ApiProperty({ description: 'YYYY-MM', example: '2027-01' })
  @Matches(/^2\d{3}-(0[1-9]|1[0-2])$/, { message: 'Use a month like 2027-01.' })
  month!: string;

  @ApiPropertyOptional({ description: 'Only people whose home shop this is on the last day of the month, or today when that is earlier; "none": people without a shop' })
  @ValidateIf((_, value: unknown) => value !== undefined && value !== NO_SHOP)
  @IsUUID(undefined, SHOP)
  shopId?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'meta.nextCursor of the page before' })
  @ValidateIf(sent)
  @IsId(LOAD_AGAIN)
  cursor?: string;
}

export class AwayQueryDto {
  @ApiProperty({ format: 'date', example: '2027-01-15' })
  @IsCalendarDay(DAY)
  @Matches(THIS_AGE, DAY)
  date!: string;

  @ApiPropertyOptional({ description: 'Only people whose home shop this is on that day; "none": people without a shop' })
  @ValidateIf((_, value: unknown) => value !== undefined && value !== NO_SHOP)
  @IsUUID(undefined, SHOP)
  shopId?: string;
}

class NowAndAfterDto {
  @ApiProperty({ example: 4.5 })
  now!: number;

  @ApiProperty({ example: 0 })
  after!: number;
}

class NotCountedDto {
  @ApiProperty({ format: 'date' })
  date!: string;

  @ApiProperty({ enum: ['HOLIDAY', 'OFF'] })
  why!: 'HOLIDAY' | 'OFF';

  @ApiProperty({ type: String, nullable: true, description: 'The name of the holiday', example: 'Pongal' })
  name!: string | null;
}

export class LeaveCountDto implements LeaveCount {
  @ApiProperty({ example: 6 })
  days!: number;

  @ApiProperty({ example: 1.5 })
  unpaidDays!: number;

  @ApiProperty({ type: NowAndAfterDto, nullable: true, description: 'The smallest balance from the first day until the end of its leave year; null: days of this kind are not counted' })
  balance!: NowAndAfterDto | null;

  @ApiProperty({ type: NowAndAfterDto, nullable: true, description: 'The same for the next leave year, when the leave goes into it' })
  nextYear!: NowAndAfterDto | null;

  @ApiProperty({ type: [NotCountedDto], description: 'Days that cost no leave' })
  notCounted!: NotCountedDto[];
}

class SharedDayDto {
  @ApiProperty({ format: 'uuid' })
  requestId!: string;

  @ApiProperty({ format: 'date' })
  date!: string;
}

/** What came of it for one person. */
export class LeaveResultDto {
  @ApiProperty({ format: 'uuid' })
  employeeId!: string;

  @ApiProperty({ example: 'Asha Rao', description: 'Empty when the person was not found' })
  name!: string;

  @ApiProperty()
  ok!: boolean;

  @ApiProperty({ type: String, nullable: true, description: 'Why not', example: 'OVERLAPS' })
  code!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'The same in words' })
  problem!: string | null;

  @ApiProperty({ type: SharedDayDto, nullable: true, description: 'OVERLAPS: the other leave' })
  details!: SharedDayDto | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'Null for a preview' })
  requestId!: string | null;

  @ApiProperty({ type: LeaveCountDto, nullable: true })
  count!: LeaveCountDto | null;
}

export class RecordedLeaveDto {
  @ApiProperty({ description: 'For how many people it is recorded; 0 for a preview' })
  done!: number;

  @ApiProperty({ type: [LeaveResultDto], description: 'One for each person, as they were sent' })
  results!: LeaveResultDto[];
}

export class TypeOfLeaveDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Casual leave' })
  name!: string;

  @ApiProperty({ example: 'Casual' })
  shortName!: string;
}

export class LeaveRowDto extends PersonDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ type: TypeOfLeaveDto })
  type!: TypeOfLeaveDto;

  @ApiProperty({ format: 'date' })
  from!: string;

  @ApiProperty({ format: 'date' })
  to!: string;

  @ApiProperty({ enum: HrLeavePart })
  part!: HrLeavePart;

  @ApiProperty({ description: 'What counts now; 0 once it is cancelled', example: 6 })
  days!: number;

  @ApiProperty({ example: 1.5 })
  unpaidDays!: number;

  @ApiProperty({ enum: ['APPROVED', 'CANCELLED'] })
  status!: 'APPROVED' | 'CANCELLED';

  @ApiProperty()
  reason!: string;

  @ApiProperty({ format: 'date-time' })
  askedAt!: string;

  @ApiProperty({ type: String, nullable: true, description: 'Who recorded it, or cancelled it; null: a login that is gone' })
  by!: string | null;
}

/** Another leave of the same person. */
class PastLeaveDto extends PickType(LeaveRowDto, ['id', 'type', 'from', 'to', 'part', 'days', 'unpaidDays', 'status'] as const) {}

class LeaveBeforeDto {
  @ApiProperty({ format: 'date' })
  from!: string;

  @ApiProperty({ format: 'date' })
  to!: string;

  @ApiProperty({ enum: HrLeavePart })
  part!: HrLeavePart;

  @ApiProperty()
  days!: number;

  @ApiProperty()
  unpaidDays!: number;
}

class LeaveStepDto {
  @ApiProperty({ enum: HrRequestStepKind })
  kind!: HrRequestStepKind;

  @ApiProperty({ format: 'date-time' })
  at!: string;

  @ApiProperty({ type: String, nullable: true, description: 'Null: the server' })
  by!: string | null;

  @ApiProperty({ type: String, nullable: true })
  comment!: string | null;

  @ApiProperty({ type: LeaveBeforeDto, nullable: true, description: 'What the leave was until then; null for the first step' })
  before!: LeaveBeforeDto | null;
}

class PaidHalfDto {
  @ApiProperty({ format: 'date' })
  date!: string;

  @ApiProperty({ enum: ['FIRST', 'SECOND'] })
  half!: 'FIRST' | 'SECOND';

  @ApiProperty()
  paid!: boolean;
}

class AlsoAwayDto {
  @ApiProperty({ format: 'uuid' })
  employeeId!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ type: [String], format: 'date' })
  dates!: string[];
}

export class LeaveDetailDto extends LeaveRowDto {
  @ApiProperty({ type: 'integer' })
  version!: number;

  @ApiProperty({ description: 'False when it is cancelled or all of its days are closed, for days up to today of the own leave of somebody who is not the Owner, for an API key and for support access' })
  canChange!: boolean;

  @ApiProperty({ format: 'date', description: 'Days before it can no longer change' })
  firstOpenDay!: string;

  @ApiProperty({ type: [PaidHalfDto], description: 'What counts, oldest first' })
  halves!: PaidHalfDto[];

  @ApiProperty({ type: [String], format: 'date', description: 'Days in between on which they work after all' })
  takenOut!: string[];

  @ApiProperty({ type: [NotCountedDto] })
  notCounted!: NotCountedDto[];

  @ApiProperty({ type: Number, nullable: true, description: 'Of this type, with leave that lies ahead taken off; null: days of this kind are not counted' })
  left!: number | null;

  @ApiProperty({ type: [LeaveStepDto], description: 'Oldest first' })
  steps!: LeaveStepDto[];

  @ApiProperty({ type: [AlsoAwayDto], description: 'Who else of the same home shop is on leave on these days, at most 20' })
  away!: AlsoAwayDto[];

  @ApiProperty({ type: [PastLeaveDto], description: 'Other leave of the last 12 months or later, the newest five' })
  past!: PastLeaveDto[];
}

class HolidayOfPersonDto {
  @ApiProperty({ format: 'date' })
  date!: string;

  @ApiProperty({ example: 'Pongal' })
  name!: string;
}

class LeaveHalfDto extends PaidHalfDto {
  @ApiProperty({ format: 'uuid' })
  requestId!: string;

  @ApiProperty({ type: TypeOfLeaveDto })
  type!: TypeOfLeaveDto;
}

export class PersonLeaveMonthDto extends PersonDto {
  @ApiProperty({ type: [String], format: 'date' })
  off!: string[];

  @ApiProperty({ type: [HolidayOfPersonDto], description: 'Also one on which they have a shift' })
  holidays!: HolidayOfPersonDto[];

  @ApiProperty({ type: [String], format: 'date', description: 'Before the joining day and after the last day' })
  notHere!: string[];

  @ApiProperty({ type: [LeaveHalfDto] })
  leave!: LeaveHalfDto[];
}

export class LeaveMonthDto {
  @ApiProperty({ example: '2027-01' })
  month!: string;

  @ApiProperty({ format: 'date' })
  today!: string;

  @ApiProperty({ type: [PersonLeaveMonthDto], description: 'By name' })
  people!: PersonLeaveMonthDto[];

  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'Send it as cursor for the next people; null on the last page' })
  nextCursor!: string | null;
}

export class AwayPersonDto {
  @ApiProperty({ format: 'uuid' })
  employeeId!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  employeeCode!: string;

  @ApiProperty({ type: String, nullable: true })
  designation!: string | null;

  @ApiProperty({ enum: ['LEAVE', 'HOLIDAY', 'OFF'], description: 'Never the type of the leave' })
  why!: 'LEAVE' | 'HOLIDAY' | 'OFF';

  @ApiProperty({ enum: HrLeavePart })
  part!: HrLeavePart;
}

export class AwayDto {
  @ApiProperty({ format: 'date' })
  date!: string;

  @ApiProperty({ type: AttendanceShopDto, nullable: true, description: 'Null: all shops, or people without one' })
  shop!: AttendanceShopDto | null;

  @ApiProperty({ type: [AwayPersonDto], description: 'By name' })
  people!: AwayPersonDto[];
}

class LeavePageDto {
  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'Send it as cursor for the next page; null on the last one' })
  nextCursor!: string | null;

  @ApiProperty({ type: 'integer', example: 50 })
  limit!: number;

  @ApiProperty()
  hasMore!: boolean;
}

export class RecordedLeaveAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: RecordedLeaveDto })
  data!: RecordedLeaveDto;
}

export class LeaveRowsAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: [LeaveRowDto], description: 'The one that was recorded last comes first' })
  data!: LeaveRowDto[];

  @ApiProperty({ type: LeavePageDto })
  meta!: LeavePageDto;
}

export class LeaveDetailAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: LeaveDetailDto })
  data!: LeaveDetailDto;
}

export class LeaveCountAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: LeaveCountDto })
  data!: LeaveCountDto;
}

export class LeaveMonthAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: LeaveMonthDto })
  data!: LeaveMonthDto;
}

export class AwayAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: AwayDto })
  data!: AwayDto;
}
