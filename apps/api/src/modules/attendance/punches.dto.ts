import { type ArgumentMetadata, ValidationPipe } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsNumber, IsObject, IsString, IsUUID, Max, Min, ValidateIf, ValidateNested } from 'class-validator';
import { HrSetupAnswer } from '../hr-setup/hr-setup.dto';
import { ROSTER_DAY_KINDS, type RosterDayKind } from '../hr-setup/roster-day';
import { CHECK_IN_WAYS, type CheckInWay } from './check-in-rule';
import { HAND_RESULTS, type HandResult, type LookAgain } from './corrections';
import type { Answered, Corrected, Day, DayState, HalfResult } from './day-result';
import { AskedTimesDto } from './my-corrections.dto';
import { readPhoneTime, STORED_MARKS, type Place, type Punch, type PunchMark, type PunchState } from './punch';
import type { ClockTimes, DayLeave, DayPermission, LeaveHalves } from './punch-days';
import { badCheckIn } from './punch-refusals';

const KINDS = ['IN', 'OUT'] as const;
const NO_LOCATION = ['DENIED', 'OFF', 'TIMEOUT'] as const;
const filled = (_: unknown, value: unknown) => value !== null;

/** What cannot be used is refused for good, so only what makes no sense is refused here. */
export class PunchLocationDto {
  @ApiProperty({ minimum: -90, maximum: 90, example: 13.0827 })
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude!: number;

  @ApiProperty({ minimum: -180, maximum: 180, example: 80.2707 })
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude!: number;

  @ApiProperty({ minimum: 0, description: 'Metres', example: 12.5 })
  @IsNumber()
  @Min(0)
  accuracy!: number;

  @ApiProperty({ description: 'How old the reading was at the tap', example: 3 })
  @IsNumber()
  ageSeconds!: number;

  @ApiProperty({ description: 'The phone says that an app made the location up' })
  @IsBoolean()
  mock!: boolean;
}

export class PunchBodyDto {
  @ApiProperty({ format: 'uuid', description: 'Made by the app, once per tap. The same key again gives the same check-in' })
  @IsUUID()
  key!: string;

  @ApiProperty({ enum: KINDS })
  @IsIn(KINDS)
  kind!: 'IN' | 'OUT';

  @ApiProperty({ description: 'Since the tap, measured inside the phone, new at every try. 0 or more; while timeSure is false any number, which is not used', example: 4.2 })
  @IsNumber()
  secondsAgo!: number;

  @ApiProperty({ description: 'False after a restart between the tap and sending' })
  @IsBoolean()
  timeSure!: boolean;

  @ApiProperty({ description: "What the phone's clock said at the tap, with three digits after the second and its offset or Z. It counts only when timeSure is false", example: '2026-12-24T08:58:03.120+05:30' })
  @IsString()
  phoneTime!: string;

  @ApiProperty({ type: PunchLocationDto, nullable: true, description: 'Exactly one of location and noLocation is null' })
  @ValidateIf(filled)
  // ValidateNested alone lets an empty list pass.
  @IsObject()
  @ValidateNested()
  @Type(() => PunchLocationDto)
  location!: PunchLocationDto | null;

  @ApiProperty({ type: String, enum: NO_LOCATION, nullable: true, description: 'Why there is no location' })
  @ValidateIf(filled)
  @IsIn(NO_LOCATION)
  noLocation!: (typeof NO_LOCATION)[number] | null;

  @ApiProperty({ description: 'A photo follows' })
  @IsBoolean()
  photo!: boolean;
}

/**
 * Checks the body of a check-in. Every refusal has the code BAD_CHECK_IN, also one of the pipe of the whole server: see
 * Checked. A field it does not know is left out and not refused: the app can be newer than this server.
 */
export class PunchBodyPipe extends ValidationPipe {
  constructor() {
    super({
      expectedType: PunchBodyDto, whitelist: true, transform: true, stopAtFirstError: true,
      exceptionFactory: ([error]) => badCheckIn(error?.property),
    });
  }

  async transform(value: unknown, metadata: ArgumentMetadata): Promise<PunchBodyDto> {
    // A list would pass: each of its entries is checked, and none may be there.
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw badCheckIn();
    const body: PunchBodyDto = await super.transform(value, metadata);
    if (body.timeSure && body.secondsAgo < 0) throw badCheckIn('secondsAgo');
    if (!readPhoneTime(body.phoneTime)) throw badCheckIn('phoneTime');
    if ((body.location === null) === (body.noLocation === null)) throw badCheckIn('noLocation');
    return body;
  }
}

const MARKS = [...STORED_MARKS, 'PHOTO_MISSING', 'AFTER_TIME', 'SENT_LATER'] as const satisfies PunchMark[];
const STATES = ['COUNTED', 'TO_CHECK', 'REFUSED', 'ACCEPTED', 'REJECTED'] as const satisfies PunchState[];
const PLACES = ['AT_SHOP', 'OUTSIDE', 'UNKNOWN'] as const satisfies Place[];
const PHOTOS = ['NONE', 'WAITING', 'HERE'] as const;
export const DAY_STATES = [
  'NO_ATTENDANCE', 'COMING', 'FREE', 'STARTS_LATER', 'NOT_IN', 'WORKING', 'NOT_CHECKED_OUT', 'DONE', 'NOT_COMPLETE', 'NO_SHIFT', 'TO_BE_MARKED',
] as const satisfies DayState[];
export const HALVES = ['PRESENT', 'ABSENT', 'LEAVE', 'UNPAID_LEAVE', 'OFF', 'HOLIDAY'] as const satisfies HalfResult[];

export class AttendanceShopDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Main shop' })
  name!: string;
}

export class PunchDto implements Punch {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: KINDS })
  kind!: 'IN' | 'OUT';

  @ApiProperty({ format: 'date-time', description: 'When the tap was' })
  time!: string;

  @ApiProperty({ format: 'date-time' })
  receivedAt!: string;

  @ApiProperty({ enum: STATES, description: 'TO_CHECK counts until HR decides. REFUSED and REJECTED do not count. A check-in can become REFUSED once its photo was compared: then it has the mark FACE_DIFFERENT. With FACE_NOT_REGISTERED it is REFUSED as soon as it arrives, where the company holds back' })
  state!: PunchState;

  @ApiProperty({ enum: MARKS, isArray: true, description: 'Why HR has to look at it. SENT_LATER and FACE_NOT_CHECKED are only notes' })
  marks!: PunchMark[];

  @ApiProperty({ type: AttendanceShopDto, nullable: true, description: 'The shop they were at, else the nearest one' })
  shop!: AttendanceShopDto | null;

  @ApiProperty({ enum: PLACES })
  place!: Place;

  @ApiProperty({ type: 'integer', nullable: true, description: 'Metres to the shop; in the HR app only when refused', example: null })
  distance!: number | null;

  @ApiProperty({ enum: PHOTOS, description: 'WAITING: announced and not here yet' })
  photo!: (typeof PHOTOS)[number];

  @ApiProperty({ type: String, nullable: true, description: "HR's words when rejected", example: null })
  reason!: string | null;
}

export class DayShiftDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Morning' })
  name!: string;

  @ApiProperty({ description: "HH:MM in the company's time zone", example: '09:00' })
  starts!: string;

  @ApiProperty({ description: 'Before the start: on the next day', example: '18:00' })
  ends!: string;

  @ApiProperty({ type: String, nullable: true, example: '13:00' })
  restFrom!: string | null;

  @ApiProperty({ type: String, nullable: true, example: '14:00' })
  restTo!: string | null;
}

const LOOK_AGAIN = ['NEW_CHECK_IN', 'DAY_CHANGED', 'TIMES_AFTER_RESULT'] as const satisfies LookAgain[];

class CorrectionDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Forgot to check out' })
  reason!: string;

  @ApiProperty({ type: String, nullable: true, description: 'The name of the person who corrected the day' })
  by!: string | null;

  @ApiProperty({ format: 'date-time' })
  at!: string;
}

class AnsweredDto implements Answered {
  @ApiProperty({ type: AskedTimesDto })
  asked!: AskedTimesDto;

  @ApiProperty({ type: String, nullable: true, description: 'Who said yes; null for somebody who is gone' })
  by!: string | null;

  @ApiProperty({ format: 'date-time' })
  at!: string;

  @ApiProperty({ type: String, nullable: true, description: 'What they wrote with the yes' })
  comment!: string | null;

  @ApiProperty({ description: 'HR kept the correction after the day had changed. Then `by` and `at` of the correction say who did, and when' })
  kept!: boolean;
}

export class CorrectedTimesDto extends CorrectionDto implements NonNullable<Corrected['times']> {
  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'Null: not typed' })
  checkIn!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'Null: not typed' })
  checkOut!: string | null;

  @ApiProperty({ type: AnsweredDto, nullable: true, description: 'Not null when a request of the person led to it: then `reason` is what they wrote. A time they did not ask for stayed from before' })
  request!: AnsweredDto | null;
}

export class CorrectedResultDto extends CorrectionDto implements NonNullable<Corrected['result']> {
  @ApiProperty({ type: String, enum: HAND_RESULTS, nullable: true, description: 'Null when this half was leave' })
  first!: HandResult | null;

  @ApiProperty({ type: String, enum: HAND_RESULTS, nullable: true, description: 'Null when this half was leave' })
  second!: HandResult | null;
}

export class CorrectedDto implements Corrected {
  @ApiProperty({ type: CorrectedTimesDto, nullable: true, description: 'The times that count in place of those from the phone: HR entered them, or the person asked for them and HR approved' })
  times!: CorrectedTimesDto | null;

  @ApiProperty({ type: CorrectedResultDto, nullable: true, description: 'The result HR set by hand' })
  result!: CorrectedResultDto | null;

  @ApiProperty({ type: String, enum: LOOK_AGAIN, nullable: true, description: 'Why HR has to look at the day again: something came in or was accepted after the correction, the shift, day off or holiday is another one, or times that show work were typed after a result that takes the pay' })
  lookAgain!: LookAgain | null;
}

class DayLeaveTypeDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Casual leave' })
  name!: string;

  @ApiProperty({ example: 'Casual' })
  shortName!: string;
}

class ClockTimesDto implements ClockTimes {
  @ApiProperty({ description: 'By the clocks of the company. A time before the start of the shift is on the next day', example: '16:00' })
  from!: string;

  @ApiProperty({ example: '18:00' })
  to!: string;
}

class DayPermissionDto extends ClockTimesDto implements DayPermission {
  @ApiProperty({ format: 'uuid' })
  requestId!: string;

  @ApiProperty({ type: 'integer', description: 'How many of its minutes are paid at most' })
  paidMinutes!: number;
}

class DayLeaveDto implements DayLeave {
  @ApiProperty({ format: 'uuid' })
  requestId!: string;

  @ApiProperty({ type: DayLeaveTypeDto })
  type!: DayLeaveTypeDto;

  @ApiProperty({ description: 'From the balance. False: this half is not paid' })
  paid!: boolean;

  @ApiPropertyOptional({ type: ClockTimesDto, description: 'Only of half a day that was asked for as permission: those times' })
  asked?: ClockTimesDto;
}

export class LeaveHalvesDto implements LeaveHalves {
  @ApiProperty({ type: DayLeaveDto, nullable: true })
  first!: DayLeaveDto | null;

  @ApiProperty({ type: DayLeaveDto, nullable: true })
  second!: DayLeaveDto | null;
}

class LockedDto {
  @ApiProperty({ example: '2026-12' })
  month!: string;

  @ApiProperty({ description: 'Something came or changed since. HR decides whether it still counts. False again once HR has kept the day as it was, until something newer comes' })
  changed!: boolean;
}

export class AttendanceDayDto implements Day {
  @ApiProperty({ format: 'date', example: '2026-12-24' })
  date!: string;

  @ApiProperty({ enum: DAY_STATES })
  state!: DayState;

  @ApiProperty({ type: String, enum: HALVES, nullable: true, description: 'The first half of the day; null while open' })
  first!: HalfResult | null;

  @ApiProperty({ type: String, enum: HALVES, nullable: true, description: 'The second half of the day; null while open' })
  second!: HalfResult | null;

  @ApiProperty({ enum: ROSTER_DAY_KINDS, description: 'What the roster says' })
  kind!: RosterDayKind;

  @ApiProperty({ type: DayShiftDto, nullable: true, description: 'Only for SHIFT, with the times of that day' })
  shift!: DayShiftDto | null;

  @ApiProperty({ type: String, nullable: true, description: 'The name of the holiday', example: null })
  holiday!: string | null;

  @ApiProperty({ type: LeaveHalvesDto, nullable: true, description: 'Approved leave of this day, also of one still to come; null without leave, on a day off and on a holiday' })
  leave!: LeaveHalvesDto | null;

  @ApiPropertyOptional({ type: [DayPermissionDto], description: 'Approved permission of this day, also of one still to come. Left out without any' })
  permissions?: DayPermissionDto[];

  @ApiPropertyOptional({ type: LockedDto, description: 'Its month is closed: the day is shown as it was then, with every check-in that came. Left out while the month is open' })
  locked?: LockedDto;

  @ApiPropertyOptional({ type: 'integer', description: 'Only with permission: minutes of it that the person was really away, as far as they are paid. They are in no other minutes' })
  permissionMinutes?: number;

  @ApiPropertyOptional({ type: 'integer', description: 'The other minutes of it that they were away: not paid, and neither late nor early' })
  unpaidMinutes?: number;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'When the work starts: the shift without the half on leave. Null without a shift, and when the whole day is leave' })
  workFrom!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'When the work ends' })
  workTo!: string | null;

  @ApiProperty({ type: AttendanceShopDto, nullable: true, description: 'Where the person worked, else the home shop' })
  shop!: AttendanceShopDto | null;

  @ApiProperty({ enum: CHECK_IN_WAYS })
  way!: CheckInWay;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'The first check-in that counts' })
  checkIn!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'The last check-out that counts; null while the last check-in is open' })
  checkOut!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'The last time for the check-out' })
  checkOutUntil!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'Closed automatically with this time' })
  closedAt!: string | null;

  @ApiProperty({ description: 'Something of this day needs HR' })
  waitingForHr!: boolean;

  @ApiProperty({ type: 'integer' })
  workedMinutes!: number;

  @ApiProperty({ type: 'integer' })
  lateMinutes!: number;

  @ApiProperty({ type: 'integer' })
  earlyMinutes!: number;

  @ApiProperty({ type: 'integer', description: 'Above 8 hours of work' })
  extraMinutes!: number;

  @ApiProperty({ type: [PunchDto], description: 'What the phone sent, by the time of the tap' })
  punches!: PunchDto[];

  @ApiProperty({ type: CorrectedDto, nullable: true, description: 'What HR corrected; null when nothing' })
  corrected!: CorrectedDto | null;
}

export class PunchAnswerDto {
  @ApiProperty({ type: PunchDto })
  punch!: PunchDto;

  @ApiProperty({ type: AttendanceDayDto, description: 'The day the check-in belongs to, as it is now' })
  day!: AttendanceDayDto;
}

export class PhotoSentDto {
  @ApiProperty({ enum: ['HERE', 'NONE'], description: 'HERE: the server has it. NONE: the server does not keep it. The phone deletes its photo after both' })
  photo!: 'HERE' | 'NONE';
}

/** The answers as they are sent, inside the usual envelope. */
export class PunchSentAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: PunchAnswerDto })
  data!: PunchAnswerDto;
}

export class PhotoSentAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: PhotoSentDto })
  data!: PhotoSentDto;
}
