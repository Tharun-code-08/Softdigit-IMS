import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { HrLeavePart, HrRequestKind, HrRequestStatus, HrRequestTurn } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { IsCalendarDay } from '../../common/dto/is-calendar-day.decorator';
import { PersonDto } from '../attendance/attendance.dto';
import { AskedCorrectionDto } from '../attendance/my-corrections.dto';
import type { DayState } from '../attendance/day-result';
import type { PunchMark } from '../attendance/punch';
import { DAY_STATES } from '../attendance/punches.dto';
import { HrSetupAnswer, TidyText } from '../hr-setup/hr-setup.dto';
import { PermissionCountDto } from '../hr-permission/permission.dto';
import { DAY, LOAD_AGAIN, sent } from './leave-fields';
import { LeaveTypeNameDto } from './leave-requests.dto';
import { AskCountDto, RequestStepDto } from './my-leave.dto';
import { RequestDeciderDto } from './request.dto';

/** What the HR app sends and gets about the requests of a team. */
const COMMENT = { message: 'The comment can have at most 500 letters.' };
const SEEN = { message: 'Send the days that you have seen.' };
export const TEAM_TABS = ['waiting', 'decided'] as const;

export class ListTeamRequestsDto {
  @ApiPropertyOptional({ enum: TEAM_TABS, default: 'waiting', description: 'decided: what waited for the caller and was decided, taken back or given to somebody else in the last 30 days' })
  @IsOptional()
  @IsIn(TEAM_TABS, { message: 'Choose waiting or decided.' })
  tab?: (typeof TEAM_TABS)[number];

  @ApiPropertyOptional({ format: 'uuid', description: 'meta.nextCursor of the page before' })
  @IsOptional()
  @IsUUID(undefined, LOAD_AGAIN)
  cursor?: string;
}

/** Two numbers that belong together: with one of them both have to be there. */
const oneSent = (...names: string[]) => (seen: object) => names.some((name) => (seen as Record<string, unknown>)[name] !== undefined);

/** Of leave its days, of permission its minutes. */
export class SeenDaysDto {
  @ApiPropertyOptional({ description: 'LEAVE: count.days of the request as it was shown', example: 2 })
  @ValidateIf(oneSent('days', 'unpaidDays'))
  @IsNumber({ maxDecimalPlaces: 1 }, SEEN)
  @Min(0, SEEN)
  @Max(366, SEEN)
  days?: number;

  @ApiPropertyOptional({ example: 0 })
  @ValidateIf(oneSent('days', 'unpaidDays'))
  @IsNumber({ maxDecimalPlaces: 1 }, SEEN)
  @Min(0, SEEN)
  @Max(366, SEEN)
  unpaidDays?: number;

  @ApiPropertyOptional({ type: 'integer', description: 'PERMISSION: permissionCount.minutes of the request as it was shown', example: 120 })
  @ValidateIf(oneSent('minutes', 'unpaidMinutes'))
  @IsInt(SEEN)
  @Min(0, SEEN)
  @Max(1440, SEEN)
  minutes?: number;

  @ApiPropertyOptional({ type: 'integer', description: 'PERMISSION: the minutes of permissionCount.over, 0 without it', example: 0 })
  @ValidateIf(oneSent('minutes', 'unpaidMinutes'))
  @IsInt(SEEN)
  @Min(0, SEEN)
  @Max(1440, SEEN)
  unpaidMinutes?: number;
}

export class DecideTeamRequestDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] })
  @IsIn(['APPROVED', 'REJECTED'], { message: 'Choose APPROVED or REJECTED.' })
  decision!: 'APPROVED' | 'REJECTED';

  @ApiPropertyOptional({ maxLength: 500, description: 'Needed to reject. The person reads it' })
  @TidyText()
  @IsOptional()
  @IsString(COMMENT)
  @MaxLength(500, COMMENT)
  comment?: string;

  @ApiPropertyOptional({ type: SeenDaysDto, description: 'Needed to approve leave and permission' })
  @ValidateIf(sent)
  @Type(() => SeenDaysDto)
  @ValidateNested()
  seen?: SeenDaysDto;
}

export class TeamCalendarQueryDto {
  @ApiProperty({ format: 'date', example: '2027-01-01' })
  @IsCalendarDay(DAY)
  @Matches(/^2\d{3}-/, DAY)
  from!: string;

  @ApiProperty({ format: 'date', description: 'At most 62 days in all', example: '2027-01-31' })
  @IsCalendarDay(DAY)
  @Matches(/^2\d{3}-/, DAY)
  to!: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'meta.nextCursor of the page before' })
  @IsOptional()
  @IsUUID(undefined, LOAD_AGAIN)
  cursor?: string;
}

class TeamLeaveDto {
  @ApiProperty({ type: LeaveTypeNameDto })
  type!: LeaveTypeNameDto;

  @ApiProperty({ format: 'date' })
  from!: string;

  @ApiProperty({ format: 'date' })
  to!: string;

  @ApiProperty({ enum: HrLeavePart })
  part!: HrLeavePart;

  @ApiProperty({ example: 2 })
  days!: number;

  @ApiProperty({ example: 0 })
  unpaidDays!: number;
}

class TeamPermissionDto {
  @ApiProperty({ format: 'date' })
  date!: string;

  @ApiProperty({ description: 'By the clocks of the company', example: '16:00' })
  from!: string;

  @ApiProperty({ example: '18:00' })
  to!: string;

  @ApiProperty({ type: 'integer' })
  minutes!: number;

  @ApiProperty({ type: 'integer' })
  unpaidMinutes!: number;
}

export class TeamCorrectionDto extends AskedCorrectionDto {
  @ApiProperty({ format: 'date' })
  date!: string;
}

class TeamDecisionDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED', 'CANCELLED'], description: 'CANCELLED: the person took it back, or it was cancelled later' })
  status!: Exclude<HrRequestStatus, 'WAITING'>;

  @ApiProperty({ format: 'date-time' })
  at!: string;

  @ApiProperty({ type: String, nullable: true, description: 'Null when it was the person themself, or the server' })
  by!: string | null;

  @ApiProperty({ type: String, enum: HrRequestTurn, nullable: true })
  as!: HrRequestTurn | null;

  @ApiProperty({ description: 'The caller decided' })
  byYou!: boolean;

  @ApiProperty({ description: 'Somebody else decided while the caller had it' })
  inPlaceOfYou!: boolean;
}

export class TeamRequestDto extends PersonDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: HrRequestKind })
  kind!: HrRequestKind;

  @ApiProperty({ enum: HrRequestStatus })
  status!: HrRequestStatus;

  @ApiProperty({ format: 'date-time' })
  askedAt!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'Since when it waits for whoever has it' })
  waitingSince!: string | null;

  @ApiProperty({ description: 'It waits for the caller, who can decide' })
  isYours!: boolean;

  @ApiProperty({ type: RequestDeciderDto, nullable: true, description: 'Who has it now; null once it is decided' })
  waitingFor!: RequestDeciderDto | null;

  @ApiProperty({ type: String, enum: ['APPROVED', 'REJECTED'], nullable: true, description: 'What the caller answered. APPROVED while it still waits: HR decides after them' })
  yourAnswer!: 'APPROVED' | 'REJECTED' | null;

  @ApiProperty({ type: TeamDecisionDto, nullable: true })
  decided!: TeamDecisionDto | null;

  @ApiProperty({ type: TeamLeaveDto, nullable: true, description: 'For LEAVE' })
  leave!: TeamLeaveDto | null;

  @ApiProperty({ type: TeamCorrectionDto, nullable: true, description: 'For CORRECTION' })
  correction!: TeamCorrectionDto | null;

  @ApiProperty({ type: TeamPermissionDto, nullable: true, description: 'For PERMISSION' })
  permission!: TeamPermissionDto | null;
}

class AwayPersonDto {
  @ApiProperty()
  name!: string;

  @ApiProperty({ enum: HrLeavePart })
  part!: HrLeavePart;
}

class AwayOnDayDto {
  @ApiProperty({ format: 'date' })
  date!: string;

  @ApiProperty({ type: [AwayPersonDto], description: 'Never the type of the leave' })
  people!: AwayPersonDto[];
}

class PastRequestDto {
  @ApiProperty({ format: 'date' })
  from!: string;

  @ApiProperty({ format: 'date' })
  to!: string;

  @ApiProperty({ enum: HrLeavePart })
  part!: HrLeavePart;

  @ApiProperty()
  days!: number;

  @ApiProperty({ enum: HrRequestStatus })
  status!: HrRequestStatus;
}

class CorrectedDayDto {
  @ApiProperty({ enum: DAY_STATES })
  state!: DayState;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  checkIn!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  checkOut!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'The day was closed automatically with this time' })
  closedAt!: string | null;

  @ApiProperty({ type: [String], description: 'The marks of its check-ins, each one once' })
  marks!: PunchMark[];
}

export class TeamRequestDetailDto extends TeamRequestDto {
  @ApiProperty({ description: 'What the person wrote, or whoever sent it for them' })
  reason!: string;

  @ApiProperty({ type: String, format: 'date', nullable: true, description: 'The last working day, while the person is in their notice period' })
  noticeUntil!: string | null;

  @ApiProperty({ type: AskCountDto, nullable: true, description: 'For LEAVE. Send its days and unpaidDays as `seen`' })
  count!: AskCountDto | null;

  @ApiProperty({ type: PermissionCountDto, nullable: true, description: 'For PERMISSION. Send its minutes, and the minutes of `over`, as `seen`' })
  permissionCount!: PermissionCountDto | null;

  @ApiProperty({ description: 'It takes another number of days or minutes than when it was sent' })
  changedSinceSent!: boolean;

  @ApiProperty({ type: [AwayOnDayDto], description: 'Who else of the same home shop is on leave, only days with somebody' })
  away!: AwayOnDayDto[];

  @ApiProperty({ type: [PastRequestDto], description: 'Other leave of the last 12 months that was decided, the newest 5; never the type' })
  past!: PastRequestDto[];

  @ApiProperty({ type: CorrectedDayDto, nullable: true, description: 'For CORRECTION: the day as it is now' })
  day!: CorrectedDayDto | null;

  @ApiProperty({ type: [RequestStepDto], description: 'Oldest first' })
  steps!: RequestStepDto[];
}

class TeamDayDto {
  @ApiProperty({ format: 'date' })
  date!: string;

  @ApiProperty({ enum: HrLeavePart })
  part!: HrLeavePart;
}

class TeamHolidayDto {
  @ApiProperty({ format: 'date' })
  date!: string;

  @ApiProperty()
  name!: string;
}

export class TeamCalendarRowDto extends PersonDto {
  @ApiProperty({ type: [TeamDayDto], description: 'Days of approved leave; never the type' })
  leave!: TeamDayDto[];

  @ApiProperty({ type: [String], format: 'date' })
  off!: string[];

  @ApiProperty({ type: [TeamHolidayDto] })
  holidays!: TeamHolidayDto[];

  @ApiProperty({ type: [String], format: 'date', description: 'Days before the first or after the last working day' })
  notHere!: string[];
}

class PageDto {
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  nextCursor!: string | null;

  @ApiProperty({ type: 'integer' })
  limit!: number;

  @ApiProperty()
  hasMore!: boolean;
}

/** The answers as they are sent, inside the usual envelope. */
export class TeamRequestsAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: [TeamRequestDto], description: 'waiting: who waits longest comes first. decided: the newest first' })
  data!: TeamRequestDto[];

  @ApiProperty({ type: PageDto })
  meta!: PageDto;
}

export class TeamRequestAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: TeamRequestDetailDto })
  data!: TeamRequestDetailDto;
}

export class TeamCalendarAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: [TeamCalendarRowDto], description: 'By name' })
  data!: TeamCalendarRowDto[];

  @ApiProperty({ type: PageDto })
  meta!: PageDto;
}
