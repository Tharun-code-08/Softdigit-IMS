import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { HrLeavePart } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { HrSetupAnswer, TidyText } from '../hr-setup/hr-setup.dto';
import { NO_SHOP } from '../hr-setup/roster.dto';
import { HrDayDto, PersonDto } from './attendance.dto';
import { HAND_RESULTS, type HandResult } from './corrections';
import { RequestDeciderDto } from '../hr-leave/request.dto';
import { EXTRA_PARTS, type ExtraTime } from './extra-time';
import { ExtraTimeDto, HolidayWorkDto } from './extra-view.dto';
import { CHOICE_MAKERS } from './holiday-work';
import { AskedCorrectionDto } from './my-corrections.dto';
import { ALONE, APPROVAL_KINDS, type Alone, type ApprovalKind } from './waiting';

/** What waits for HR, and what HR has decided. Every refusal is a sentence that the page can show. */
const SHOP = { message: 'Choose a shop from the list, or "none".' };
const TAKE = { message: 'Ask for 1 to 100 lines.' };
const REQUESTS = { message: 'Choose 1 to 200 requests, each one once.' };
const COMMENT = { message: 'The comment can have at most 500 letters.' };
/** When, kind and id of the last line; the id can be a person with a day, and what of the day. */
const CURSOR = /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{3}Z\|[A-Z_]{3,12}\|[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}(:20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(:(DAY|WEEK|HOLIDAY|LOCKED))?)?$/;
export const TABS = ['WAITING', 'MANAGERS', 'DECIDED'] as const;
type Tab = (typeof TABS)[number];
export const DECISIONS = ['APPROVED', 'REJECTED', 'ACCEPTED', 'CONFIRMED', 'CORRECTED', 'KEPT', 'SIGNED_OUT', 'DOUBLE_PAY', 'OTHER_DAY'] as const;
export type Decision = (typeof DECISIONS)[number];

export class CountApprovalsDto {
  @ApiPropertyOptional({ description: 'Only people whose home shop this is today; "none": people without a shop' })
  @ValidateIf((_: unknown, value: unknown) => value !== undefined && value !== NO_SHOP)
  @IsUUID(undefined, SHOP)
  shopId?: string;

  @ApiPropertyOptional({ type: String, enum: ['true'], description: 'Only what waits for the Owner alone: see forOwner of the numbers' })
  @IsOptional()
  @IsIn(['true'], { message: 'Leave it out, or send true.' })
  forOwner?: 'true';
}

export class ListApprovalsDto extends CountApprovalsDto {
  @ApiPropertyOptional({ enum: TABS, default: 'WAITING', description: 'MANAGERS: what waits for a manager, and HR can decide too. DECIDED: what HR decided in the last 30 days' })
  @IsOptional()
  @IsIn(TABS, { message: 'Choose WAITING, MANAGERS or DECIDED.' })
  tab?: Tab;

  @ApiPropertyOptional({ enum: APPROVAL_KINDS })
  @IsOptional()
  @IsIn(APPROVAL_KINDS, { message: 'Choose a kind from the list.' })
  kind?: ApprovalKind;

  @ApiPropertyOptional({ description: 'meta.nextCursor of the page before' })
  @IsOptional()
  @Matches(CURSOR, { message: 'Load the list again.' })
  cursor?: string;

  @ApiPropertyOptional({ type: 'integer', minimum: 1, maximum: 100, default: 60 })
  @IsOptional()
  @Type(() => Number)
  @IsInt(TAKE)
  @Min(1, TAKE)
  @Max(100, TAKE)
  take?: number;
}

export class DecideRequestsDto {
  @ApiProperty({ type: [String], format: 'uuid', minItems: 1, maxItems: 200 })
  @IsArray(REQUESTS)
  @ArrayMinSize(1, REQUESTS)
  @ArrayMaxSize(200, REQUESTS)
  @ArrayUnique(REQUESTS)
  @IsUUID(undefined, { each: true, ...REQUESTS })
  ids!: string[];

  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] })
  @IsIn(['APPROVED', 'REJECTED'], { message: 'Choose APPROVED or REJECTED.' })
  decision!: 'APPROVED' | 'REJECTED';

  @ApiPropertyOptional({ maxLength: 500, description: 'Needed to reject. The person reads it' })
  @TidyText()
  @IsOptional()
  @IsString(COMMENT)
  @MaxLength(500, COMMENT)
  comment?: string;
}

class OldPhoneDto {
  @ApiProperty({ type: String, nullable: true, description: 'Null when the app did not tell it', example: 'Redmi 9' })
  name!: string | null;
}

class WaitingPhoneDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, nullable: true, description: 'Null when the app did not tell it', example: 'Vivo Y18' })
  name!: string | null;

  @ApiProperty({ format: 'date-time' })
  firstSeenAt!: string;

  @ApiProperty({ type: OldPhoneDto, nullable: true, description: 'The phone in use until now, which a yes signs out' })
  old!: OldPhoneDto | null;
}

class ApprovalLeaveTypeDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Casual leave' })
  name!: string;

  @ApiProperty({ example: 'Casual' })
  shortName!: string;
}

class AskedLeaveDto {
  @ApiProperty({ type: ApprovalLeaveTypeDto })
  type!: ApprovalLeaveTypeDto;

  @ApiProperty({ format: 'date' })
  from!: string;

  @ApiProperty({ format: 'date' })
  to!: string;

  @ApiProperty({ enum: HrLeavePart })
  part!: HrLeavePart;

  @ApiProperty({ description: 'What it takes now. Of one that is rejected: what it would have taken', example: 2 })
  days!: number;

  @ApiProperty({ example: 0 })
  unpaidDays!: number;

  @ApiProperty({ description: 'What the person wrote, or whoever sent it for them' })
  reason!: string;
}

class LeftWithLeaveDto {
  @ApiProperty({ example: 4.5 })
  now!: number;

  @ApiProperty({ example: 2.5 })
  after!: number;
}

export class ApprovalLeaveDto extends AskedLeaveDto {
  @ApiProperty({ type: LeftWithLeaveDto, nullable: true, description: 'The balance without and with it. Null for a type whose days are not counted' })
  balance!: LeftWithLeaveDto | null;

  @ApiProperty({ type: String, format: 'date', nullable: true, description: 'The last working day, while the person is in their notice period' })
  noticeUntil!: string | null;
}

class AskedPermissionDto {
  @ApiProperty({ format: 'date' })
  date!: string;

  @ApiProperty({ description: 'By the clocks of the company. A time before the start of the shift is on the next day', example: '16:00' })
  from!: string;

  @ApiProperty({ example: '18:00' })
  to!: string;

  @ApiProperty({ type: 'integer', description: 'Without the rest. What it takes now, or what was decided about', example: 120 })
  minutes!: number;

  @ApiProperty({ type: 'integer', description: 'How many of them are above the limits, and so unpaid', example: 0 })
  unpaidMinutes!: number;

  @ApiProperty({ description: 'What the person wrote, or whoever sent it for them' })
  reason!: string;
}

export class ApprovalPermissionDto extends AskedPermissionDto {
  @ApiProperty({ type: 'integer', description: 'How many of the month there are already', example: 1 })
  used!: number;

  @ApiProperty({ type: 'integer', example: 2 })
  perMonth!: number;

  @ApiProperty({ type: String, format: 'date', nullable: true, description: 'The last working day, while the person is in their notice period' })
  noticeUntil!: string | null;
}

export class ApprovalDto extends PersonDto {
  @ApiProperty({ description: 'Stays the same while the line waits' })
  id!: string;

  @ApiProperty({ enum: APPROVAL_KINDS, description: 'The lines of a day are all of one kind, and what else waits on it stands in its panel; EXTRA_TIME and HOLIDAY_WORK come once nothing else of the day waits. AFTER_LOCK: something came or changed on a day whose month is closed; `day` is the closed one. NOTICE: the person does not agree to the privacy notice and needs another way of checking in' })
  kind!: ApprovalKind;

  @ApiProperty({ type: String, format: 'date', nullable: true, description: 'Null for a phone and for NOTICE. LEAVE: the first day', example: '2026-12-24' })
  date!: string | null;

  @ApiProperty({ format: 'date-time', description: 'Since when it waits' })
  since!: string;

  @ApiProperty({ description: 'The caller cannot decide about this, only the Owner can. For EXTRA_TIME and HOLIDAY_WORK it is their own, and anybody else in HR can too' })
  onlyOwner!: boolean;

  @ApiProperty({ type: String, enum: ALONE, nullable: true, description: 'Why it is decided by itself and not many at once. TOO_OLD: a request that can only be rejected' })
  alone!: Alone | null;

  @ApiProperty({ type: 'integer', description: 'CHECK_OUT: which forgotten check-out of the month it is. Otherwise 0' })
  forgotten!: number;

  @ApiProperty({ type: HrDayDto, nullable: true, description: 'The day as it is now; null for LEAVE, for a phone, for NOTICE and for a day that is too old' })
  day!: HrDayDto | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'CHECK_IN: which check-in of the day' })
  punchId!: string | null;

  @ApiProperty({ type: AskedCorrectionDto, nullable: true })
  request!: AskedCorrectionDto | null;

  @ApiProperty({ type: ApprovalLeaveDto, nullable: true, description: 'LEAVE: the page of one leave has who else is away and what was asked for before. Its days are what `seen` needs' })
  leave!: ApprovalLeaveDto | null;

  @ApiProperty({ type: ApprovalPermissionDto, nullable: true, description: 'PERMISSION. Its two numbers of minutes are what `seen` needs' })
  permission!: ApprovalPermissionDto | null;

  @ApiProperty({ type: RequestDeciderDto, nullable: true, description: 'CORRECTION, LEAVE and PERMISSION: who has it' })
  waitingFor!: RequestDeciderDto | null;

  @ApiProperty({ type: WaitingPhoneDto, nullable: true })
  phone!: WaitingPhoneDto | null;

  @ApiProperty({ type: ExtraTimeDto, nullable: true, description: 'With EXTRA_TIME' })
  extra!: ExtraTimeDto | null;

  @ApiProperty({ type: HolidayWorkDto, nullable: true, description: 'With HOLIDAY_WORK' })
  holidayWork!: HolidayWorkDto | null;
}

class DecidedPunchDto {
  @ApiProperty({ enum: ['IN', 'OUT'] })
  kind!: 'IN' | 'OUT';

  @ApiProperty({ format: 'date-time' })
  time!: string;
}

class DecidedTimesDto {
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  checkIn!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  checkOut!: string | null;
}

class DecidedResultDto {
  @ApiProperty({ type: String, enum: HAND_RESULTS, nullable: true, description: 'Null when this half was leave' })
  first!: HandResult | null;

  @ApiProperty({ type: String, enum: HAND_RESULTS, nullable: true, description: 'Null when this half was leave' })
  second!: HandResult | null;
}

class DecidedExtraDto {
  @ApiProperty({ enum: EXTRA_PARTS })
  part!: ExtraTime['part'];

  @ApiProperty({ type: 'integer', description: 'Minutes' })
  found!: number;

  @ApiProperty({ type: 'integer', description: 'How many of them were confirmed' })
  minutes!: number;
}

class DecidedHolidayWorkDto {
  @ApiProperty({ type: String, format: 'date', nullable: true })
  otherDay!: string | null;

  @ApiProperty({ enum: CHOICE_MAKERS })
  madeBy!: (typeof CHOICE_MAKERS)[number];
}

export class DecidedDto extends PersonDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: APPROVAL_KINDS, description: 'Never NOTICE' })
  kind!: ApprovalKind;

  @ApiProperty({ type: String, format: 'date', nullable: true, description: 'Null for a phone. LEAVE: the first day', example: '2026-12-24' })
  date!: string | null;

  @ApiProperty({ enum: DECISIONS, description: 'CORRECTION, LEAVE and PERMISSION: APPROVED, REJECTED. CHECK_IN: ACCEPTED, REJECTED. CHECK_OUT: CONFIRMED. DAY: CORRECTED, KEPT. NEW_PHONE: APPROVED, SIGNED_OUT. EXTRA_TIME: CONFIRMED. HOLIDAY_WORK: DOUBLE_PAY, OTHER_DAY' })
  decision!: Decision;

  @ApiProperty({ format: 'date-time' })
  at!: string;

  @ApiProperty({ type: String, nullable: true, description: 'Who decided; null for somebody who is gone' })
  by!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'What the person who decided wrote' })
  comment!: string | null;

  @ApiProperty({ type: AskedCorrectionDto, nullable: true, description: 'CORRECTION: what was asked for. DAY: the same, when HR kept the times that a request had led to' })
  request!: AskedCorrectionDto | null;

  @ApiProperty({ type: AskedLeaveDto, nullable: true, description: 'LEAVE' })
  leave!: AskedLeaveDto | null;

  @ApiProperty({ type: AskedPermissionDto, nullable: true })
  permission!: AskedPermissionDto | null;

  @ApiProperty({ type: DecidedPunchDto, nullable: true })
  punch!: DecidedPunchDto | null;

  @ApiProperty({ type: DecidedTimesDto, nullable: true, description: 'CHECK_OUT: the confirmed time as check-out. DAY: the times HR entered or kept' })
  times!: DecidedTimesDto | null;

  @ApiProperty({ type: DecidedResultDto, nullable: true, description: 'DAY: the result HR set' })
  result!: DecidedResultDto | null;

  @ApiProperty({ type: String, nullable: true, description: 'NEW_PHONE: its name' })
  phoneName!: string | null;

  @ApiProperty({ type: DecidedExtraDto, nullable: true, description: 'With EXTRA_TIME' })
  extra!: DecidedExtraDto | null;

  @ApiProperty({ type: DecidedHolidayWorkDto, nullable: true, description: 'With HOLIDAY_WORK' })
  holidayWork!: DecidedHolidayWorkDto | null;
}

class ApprovalsPageDto {
  @ApiProperty({ type: String, nullable: true, description: 'Send it as cursor for the next page; null on the last one' })
  nextCursor!: string | null;

  @ApiProperty({ type: 'integer', example: 60 })
  limit!: number;

  @ApiProperty()
  hasMore!: boolean;
}

export class ApprovalCountsDto {
  @ApiProperty({ type: 'integer', description: 'The number at "Approvals" in the menu' })
  total!: number;

  @ApiProperty({ type: 'object', additionalProperties: { type: 'integer' }, description: 'How many of each kind', example: { CORRECTION: 2, CHECK_IN: 1, CHECK_OUT: 4, DAY: 3, EXTRA_TIME: 2, HOLIDAY_WORK: 0, LEAVE: 1, PERMISSION: 0, AFTER_LOCK: 0, NEW_PHONE: 1, NOTICE: 0 } })
  kinds!: Record<ApprovalKind, number>;

  @ApiProperty({ type: 'integer', description: 'How many of the total only the Owner can decide. For the Owner: what nobody who works for HR can, and 0 while nobody does. For others without their own EXTRA_TIME and HOLIDAY_WORK' })
  forOwner!: number;

  @ApiProperty({ type: 'integer', description: 'How many requests wait for a manager. They are not in the total' })
  withManagers!: number;

  @ApiProperty({ description: 'Whether the company has extra time and work on holidays. Without it there are none of the two' })
  extra!: boolean;
}

/** The answers as they are sent, inside the usual envelope. */
export class ApprovalsAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: [ApprovalDto], description: 'Who waits longest comes first' })
  data!: ApprovalDto[];

  @ApiProperty({ type: ApprovalsPageDto })
  meta!: ApprovalsPageDto;
}

export class DecidedAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: [DecidedDto], description: 'Newest first' })
  data!: DecidedDto[];

  @ApiProperty({ type: ApprovalsPageDto })
  meta!: ApprovalsPageDto;
}

export class ApprovalCountsAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: ApprovalCountsDto })
  data!: ApprovalCountsDto;
}
