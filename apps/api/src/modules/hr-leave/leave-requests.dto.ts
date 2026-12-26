import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { HrHalf, HrLeavePart, HrRequestStatus, HrRequestStepKind, HrRequestTurn } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { IsCalendarDay } from '../../common/dto/is-calendar-day.decorator';
import { PersonDto } from '../attendance/attendance.dto';
import { AttendanceShopDto } from '../attendance/punches.dto';
import { HrSetupAnswer, TidyText } from '../hr-setup/hr-setup.dto';
import { NO_SHOP } from '../hr-setup/roster.dto';
import type { LeaveCount } from './leave-count';
import { DAY, IsId, LOAD_AGAIN, sent } from './leave-fields';
import type { LeaveHalf, NotCounted } from './leave-halves';
import type { StepBefore } from './leave-writes';
import { RequestDeciderDto } from './request.dto';

/** A year far away would be a date that no column holds. */
const THIS_AGE = /^2\d{3}-/;
const PEOPLE = { message: 'Choose 1 to 200 people.' };
const PART = { message: 'Choose the whole day, the first half or the second half.' };
const SHOP = { message: 'Choose a shop from the list, or "none".' };
const TAKE = { message: 'Ask for 1 to 100 of them.' };
const WHY = { message: 'Write why.' };
const LONG = { message: 'The reason can have at most 500 letters.' };
const HOW = ['RECORDED', 'FILED'] as const;
const aShop = (_: unknown, value: unknown) => value !== undefined && value !== NO_SHOP;
const isSaved = ({ preview }: { preview?: unknown }, value: unknown) => preview !== true || value !== undefined;

class DatesDto {
  @ApiProperty({ format: 'date', description: 'The first day', example: '2027-01-04' })
  @IsCalendarDay(DAY)
  @Matches(THIS_AGE, DAY)
  from!: string;

  @ApiProperty({ format: 'date', description: 'The last day, at most one year ahead and 190 days in all', example: '2027-01-05' })
  @IsCalendarDay(DAY)
  @Matches(THIS_AGE, DAY)
  to!: string;

  @ApiProperty({ enum: HrLeavePart, description: 'FIRST and SECOND only for a single day' })
  @IsIn(Object.values(HrLeavePart), PART)
  part!: HrLeavePart;

  @ApiPropertyOptional({ maxLength: 500, description: 'Needed unless it is only a preview. The person may read it' })
  @TidyText()
  @ValidateIf(isSaved)
  @MaxLength(500, LONG)
  @MinLength(1, WHY)
  // The lowest one is checked first, and answers when there is nothing.
  @IsString(WHY)
  reason?: string;

  @ApiPropertyOptional({ default: false, description: 'True: nothing is saved, and the answer says what it would take' })
  @IsOptional()
  @IsBoolean({ message: 'Say whether this is only a preview.' })
  preview?: boolean;
}

export class RecordLeaveDto extends DatesDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Made once for each entry, so sending it twice records it once. Needed unless it is only a preview' })
  @ValidateIf(isSaved)
  @IsId(LOAD_AGAIN)
  key?: string;

  @ApiProperty({ type: [String], format: 'uuid', minItems: 1, maxItems: 200 })
  @Type(() => String)
  @IsArray(PEOPLE)
  @ArrayMinSize(1, PEOPLE)
  @ArrayMaxSize(200, PEOPLE)
  @ArrayUnique(PEOPLE)
  @IsUUID(undefined, { each: true, ...PEOPLE })
  employeeIds!: string[];

  @ApiProperty({ format: 'uuid' })
  @IsId({ message: 'Choose a leave type from the list.' })
  typeId!: string;

  @ApiPropertyOptional({ enum: HOW, default: 'RECORDED', description: 'RECORDED: it counts at once. FILED: it goes to whoever decides about each person, as if they had asked. For an Owner it counts at once' })
  @IsOptional()
  @IsIn(HOW, { message: 'Choose RECORDED or FILED.' })
  as?: (typeof HOW)[number];
}

class OpenedDto {
  @ApiProperty({ type: 'integer', minimum: 1, description: 'The version the leave was opened with' })
  @IsInt(LOAD_AGAIN)
  @Min(1, LOAD_AGAIN)
  version!: number;
}

export class ChangeLeaveDto extends DatesDto implements OpenedDto {
  @ApiProperty({ type: 'integer', minimum: 1, description: 'The version the leave was opened with' })
  @IsInt(LOAD_AGAIN)
  @Min(1, LOAD_AGAIN)
  version!: number;
}

export class CancelLeaveDto extends OpenedDto {
  @ApiProperty({ minLength: 1, maxLength: 500, description: 'The person may read it' })
  @TidyText()
  @MaxLength(500, LONG)
  @MinLength(1, WHY)
  @IsString(WHY)
  reason!: string;
}

export class TakeOutDaysDto extends CancelLeaveDto {
  @ApiProperty({ type: [String], format: 'date', minItems: 1, maxItems: 190, description: 'Days that count as leave here' })
  @IsArray(DAY)
  @ArrayMinSize(1, { message: 'Choose at least one day.' })
  @ArrayMaxSize(190, { message: 'Choose at most 190 days.' })
  @ArrayUnique({ message: 'Choose each day once.' })
  @IsCalendarDay({ each: true, ...DAY })
  dates!: string[];
}

export class ListLeaveDto {
  @ApiPropertyOptional({ enum: HrRequestStatus, description: 'Without it all' })
  @IsOptional()
  @IsIn(Object.values(HrRequestStatus), { message: 'Choose WAITING, APPROVED, REJECTED or CANCELLED.' })
  status?: HrRequestStatus;

  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf(sent)
  @IsId({ message: 'Choose a leave type from the list.' })
  typeId?: string;

  @ApiPropertyOptional({ description: 'Only people whose home shop this is today; "none": people without a shop' })
  @ValidateIf(aShop)
  @IsUUID(undefined, SHOP)
  shopId?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'Only of this person' })
  @ValidateIf(sent)
  @IsId({ message: 'Choose a person from the list.' })
  employeeId?: string;

  @ApiPropertyOptional({ format: 'date', description: 'Only leave that ends on this day or later' })
  @ValidateIf(sent)
  @IsCalendarDay(DAY)
  @Matches(THIS_AGE, DAY)
  from?: string;

  @ApiPropertyOptional({ format: 'date', description: 'Only leave that begins on this day or before' })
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
  @IsOptional()
  @IsUUID(undefined, LOAD_AGAIN)
  cursor?: string;

  @ApiPropertyOptional({ type: 'integer', minimum: 1, maximum: 100, default: 50 })
  @IsOptional()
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

  @ApiPropertyOptional({ description: 'Only people whose home shop this is on the last day of the month; "none": people without a shop' })
  @ValidateIf(aShop)
  @IsUUID(undefined, SHOP)
  shopId?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'meta.nextCursor of the page before' })
  @IsOptional()
  @IsUUID(undefined, LOAD_AGAIN)
  cursor?: string;
}

export class AwayQueryDto {
  @ApiProperty({ format: 'date', example: '2027-01-04' })
  @IsCalendarDay(DAY)
  @Matches(THIS_AGE, DAY)
  date!: string;

  @ApiPropertyOptional({ description: 'Only people whose home shop this is on that day; "none": people without a shop. Without it all shops' })
  @ValidateIf(aShop)
  @IsUUID(undefined, SHOP)
  shopId?: string;
}

export class LeaveTypeNameDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Casual leave' })
  name!: string;

  @ApiProperty({ example: 'Casual' })
  shortName!: string;
}

class LeftDto {
  @ApiProperty({ example: 4.5 })
  now!: number;

  @ApiProperty({ example: 0 })
  after!: number;
}

class NotCountedDto implements NotCounted {
  @ApiProperty({ format: 'date' })
  date!: string;

  @ApiProperty({ enum: ['HOLIDAY', 'OFF'] })
  why!: 'HOLIDAY' | 'OFF';

  @ApiProperty({ type: String, nullable: true, description: 'The name of the holiday' })
  name!: string | null;
}

export class LeaveCountDto implements LeaveCount {
  @ApiProperty({ description: 'Days that count, 0.5 for each half', example: 6 })
  days!: number;

  @ApiProperty({ example: 1.5 })
  unpaidDays!: number;

  @ApiProperty({ type: LeftDto, nullable: true, description: 'The smallest balance from the first day, or from today, to the end of that leave year, without and with this leave. Null for a type whose days are not counted' })
  balance!: LeftDto | null;

  @ApiProperty({ type: LeftDto, nullable: true, description: 'The same for the next leave year, when some of the leave lies in it' })
  nextYear!: LeftDto | null;

  @ApiProperty({ type: [NotCountedDto] })
  notCounted!: NotCountedDto[];
}

class SharedHalfDto {
  @ApiProperty({ format: 'uuid' })
  requestId!: string;

  @ApiProperty({ format: 'date' })
  date!: string;
}

export class LeaveLineDto {
  @ApiProperty({ format: 'uuid' })
  employeeId!: string;

  @ApiProperty({ description: 'Empty for somebody who was not found' })
  name!: string;

  @ApiProperty({ description: 'Recorded, or in a preview: it can be' })
  ok!: boolean;

  @ApiProperty({ type: String, nullable: true, description: 'NOT_FOUND, OWN_RECORD, KEY_USED, TYPE_NOT_OFFERED, NOT_WORKING_THEN, OVERLAPS, NOTHING_TO_COUNT or NOT_ENOUGH_LEAVE' })
  code!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'Why not, as a sentence' })
  problem!: string | null;

  @ApiProperty({ type: SharedHalfDto, nullable: true, description: 'For OVERLAPS: the other leave' })
  details!: SharedHalfDto | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'The leave; null in a preview' })
  requestId!: string | null;

  @ApiProperty({ type: LeaveCountDto, nullable: true })
  count!: LeaveCountDto | null;

  @ApiProperty({ type: RequestDeciderDto, nullable: true, description: 'With FILED: who gets it. Null when it counts at once' })
  decides!: RequestDeciderDto | null;
}

export class LeaveRecordedDto {
  @ApiProperty({ type: 'integer', description: 'For how many people' })
  done!: number;

  @ApiProperty({ type: [LeaveLineDto], description: 'One for each person, in the order sent' })
  results!: LeaveLineDto[];
}

export class LeaveRowDto extends PersonDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ type: LeaveTypeNameDto })
  type!: LeaveTypeNameDto;

  @ApiProperty({ format: 'date' })
  from!: string;

  @ApiProperty({ format: 'date' })
  to!: string;

  @ApiProperty({ enum: HrLeavePart })
  part!: HrLeavePart;

  @ApiProperty({ description: 'What counts now, 0 when it is cancelled. WAITING: what it would take now. REJECTED: what it would have taken' })
  days!: number;

  @ApiProperty()
  unpaidDays!: number;

  @ApiProperty({ enum: HrRequestStatus })
  status!: HrRequestStatus;

  @ApiProperty()
  reason!: string;

  @ApiProperty({ format: 'date-time' })
  askedAt!: string;

  @ApiProperty({ type: String, nullable: true, description: 'The name of the person who decided or recorded it, or cancelled it; null while it waits' })
  by!: string | null;

  @ApiProperty({ type: RequestDeciderDto, nullable: true, description: 'Who has it while it waits' })
  waitingFor!: RequestDeciderDto | null;
}

class PaidHalfDto implements LeaveHalf {
  @ApiProperty({ format: 'date' })
  date!: string;

  @ApiProperty({ enum: HrHalf })
  half!: HrHalf;

  @ApiProperty()
  paid!: boolean;
}

class StepBeforeDto implements StepBefore {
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

  @ApiProperty({ type: String, nullable: true, description: 'Null: the server, or the person themself (SENT, COUNTED, CANCELLED)' })
  by!: string | null;

  @ApiProperty({ type: String, enum: HrRequestTurn, nullable: true, description: 'As what they did it; of MOVED: who has it now. Null where nobody decided' })
  as!: HrRequestTurn | null;

  @ApiProperty({ type: String, nullable: true, description: 'The name of the manager whose turn it was, when somebody else decided' })
  inPlaceOf!: string | null;

  @ApiProperty({ type: 'integer', nullable: true, description: 'MOVED: after how many days without an answer. Null when the one who had it could not decide any more' })
  days!: number | null;

  @ApiProperty({ type: String, nullable: true })
  comment!: string | null;

  @ApiProperty({ type: StepBeforeDto, nullable: true, description: 'What the leave was until then' })
  before!: StepBeforeDto | null;
}

class AwayWithThemDto {
  @ApiProperty({ format: 'uuid' })
  employeeId!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ type: [String], format: 'date' })
  dates!: string[];
}

class PastLeaveDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ type: LeaveTypeNameDto })
  type!: LeaveTypeNameDto;

  @ApiProperty({ format: 'date' })
  from!: string;

  @ApiProperty({ format: 'date' })
  to!: string;

  @ApiProperty()
  days!: number;

  @ApiProperty({ enum: HrRequestStatus })
  status!: HrRequestStatus;
}

export class LeaveDetailDto extends LeaveRowDto {
  @ApiProperty({ type: 'integer', description: 'Goes up with every change, also when its days are counted again' })
  version!: number;

  @ApiProperty({ description: 'False for one that is not approved, and for the own record of somebody who is not the Owner once no day of it lies after today' })
  canChange!: boolean;

  @ApiProperty({ format: 'date', description: 'Days before it can no longer change' })
  firstOpenDay!: string;

  @ApiProperty({ type: [PaidHalfDto], description: 'What counts, by the day' })
  halves!: PaidHalfDto[];

  @ApiProperty({ type: [String], format: 'date', description: 'Single days that HR took out again' })
  takenOut!: string[];

  @ApiProperty({ type: [NotCountedDto] })
  notCounted!: NotCountedDto[];

  @ApiProperty({ type: Number, nullable: true, description: 'What the person has left of the type; null for one whose days are not counted' })
  left!: number | null;

  @ApiProperty({ type: LeaveCountDto, nullable: true, description: 'Of a request that waits: what it would take now' })
  count!: LeaveCountDto | null;

  @ApiProperty({ description: 'It waits, and only the Owner can decide: it is about the caller or about somebody who works for HR' })
  onlyOwner!: boolean;

  @ApiProperty({ type: String, format: 'date', nullable: true, description: 'The last working day, while the person is in their notice period' })
  noticeUntil!: string | null;

  @ApiProperty({ type: [LeaveStepDto], description: 'What happened to it, oldest first' })
  steps!: LeaveStepDto[];

  @ApiProperty({ type: [AwayWithThemDto], description: 'Who else of the same home shop is on leave on these days, at most 20; never the type' })
  away!: AwayWithThemDto[];

  @ApiProperty({ type: [PastLeaveDto], description: 'Other leave of the last 12 months, the newest 5' })
  past!: PastLeaveDto[];
}

class NamedDayDto {
  @ApiProperty({ format: 'date' })
  date!: string;

  @ApiProperty()
  name!: string;
}

class CalendarHalfDto extends PaidHalfDto {
  @ApiProperty({ format: 'uuid' })
  requestId!: string;

  @ApiProperty({ type: LeaveTypeNameDto })
  type!: LeaveTypeNameDto;
}

class WaitingLeaveDto {
  @ApiProperty({ format: 'uuid' })
  requestId!: string;

  @ApiProperty({ type: LeaveTypeNameDto })
  type!: LeaveTypeNameDto;

  @ApiProperty({ format: 'date' })
  from!: string;

  @ApiProperty({ format: 'date' })
  to!: string;

  @ApiProperty({ enum: HrLeavePart })
  part!: HrLeavePart;
}

export class LeaveCalendarRowDto extends PersonDto {
  @ApiProperty({ type: [String], format: 'date', description: 'Days off' })
  off!: string[];

  @ApiProperty({ type: [NamedDayDto] })
  holidays!: NamedDayDto[];

  @ApiProperty({ type: [String], format: 'date', description: 'Days before the first or after the last working day' })
  notHere!: string[];

  @ApiProperty({ type: [CalendarHalfDto] })
  leave!: CalendarHalfDto[];

  @ApiProperty({ type: [WaitingLeaveDto], description: 'What was asked for and waits. It counts nowhere yet' })
  waiting!: WaitingLeaveDto[];
}

export class LeaveMonthDto {
  @ApiProperty({ example: '2027-01' })
  month!: string;

  @ApiProperty({ format: 'date' })
  today!: string;

  @ApiProperty({ type: [LeaveCalendarRowDto] })
  people!: LeaveCalendarRowDto[];
}

class AwayDto {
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

export class WhoIsAwayDto {
  @ApiProperty({ format: 'date' })
  date!: string;

  @ApiProperty({ type: AttendanceShopDto, nullable: true, description: 'Null for all shops, and for people without one' })
  shop!: AttendanceShopDto | null;

  @ApiProperty({ type: [AwayDto], description: 'By name' })
  people!: AwayDto[];
}

/** The answers as they are sent, inside the usual envelope. */
export class LeaveRecordedAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: LeaveRecordedDto })
  data!: LeaveRecordedDto;
}

class PageMetaDto {
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  nextCursor!: string | null;

  @ApiProperty({ type: 'integer' })
  limit!: number;

  @ApiProperty()
  hasMore!: boolean;
}

export class LeaveRowsAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: [LeaveRowDto] })
  data!: LeaveRowDto[];

  @ApiProperty({ type: PageMetaDto })
  meta!: PageMetaDto;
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

  @ApiProperty({ type: PageMetaDto })
  meta!: PageMetaDto;
}

export class WhoIsAwayAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: WhoIsAwayDto })
  data!: WhoIsAwayDto;
}
