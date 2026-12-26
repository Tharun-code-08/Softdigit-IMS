import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { HrRequestStatus, HrRequestStepKind, HrRequestTurn } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { IsCalendarDay } from '../../common/dto/is-calendar-day.decorator';
import { PersonDto } from '../attendance/attendance.dto';
import { DAY, IsId, LOAD_AGAIN, OpenedVersion } from '../hr-leave/leave-fields';
import type { StepView } from '../hr-leave/request-steps';
import { RequestDeciderDto } from '../hr-leave/request.dto';
import { HrSetupAnswer, TidyText } from '../hr-setup/hr-setup.dto';
import { NO_SHOP } from '../hr-setup/roster.dto';
import { OVER_CHOICES, type HalfDay, type OverChoice, type PermissionCount } from './permission-plan';
import type { PermissionBefore } from './permission-writes';

/** What the HR app and the website send and get about permission. */
const THIS_AGE = /^2\d{3}-/;
const TIME = { message: 'Use a time like 16:30.' };
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const MONTH = { message: 'Use a month like 2027-01.' };
const REASON = { message: 'Write why, with at most 500 letters.' };
const SHOP = { message: 'Choose a shop from the list, or "none".' };
const TAKE = { message: 'Ask for 1 to 100 of them.' };
const HOW = ['RECORDED', 'FILED'] as const;
const aShop = (_: unknown, value: unknown) => value !== undefined && value !== NO_SHOP;
const isSaved = ({ preview }: { preview?: unknown }, value: unknown) => preview !== true || value !== undefined;

class PermissionTimesDto {
  @ApiProperty({ format: 'date', description: 'The day of the shift, at most one year ahead', example: '2027-01-04' })
  @IsCalendarDay(DAY)
  @Matches(THIS_AGE, DAY)
  date!: string;

  @ApiProperty({ description: 'By the clocks of the company. A time before the start of the shift is on the next day', example: '16:00' })
  @Matches(CLOCK, TIME)
  from!: string;

  @ApiProperty({ example: '18:00' })
  @Matches(CLOCK, TIME)
  to!: string;
}

export class PermissionAskDto extends PermissionTimesDto {
  @ApiPropertyOptional({ enum: OVER_CHOICES, default: 'UNPAID', description: 'What happens with time above the limits. HALF_DAY_LEAVE: all of it becomes half a day of leave. Without any time above them it changes nothing' })
  @IsOptional()
  @IsIn(OVER_CHOICES, { message: 'Choose UNPAID or HALF_DAY_LEAVE.' })
  over?: OverChoice;

  @ApiPropertyOptional({ format: 'uuid', description: 'The leave type of the half day; casual leave without it' })
  @IsOptional()
  @IsId({ message: 'Choose a leave type from the list.' })
  typeId?: string;
}

export class SendPermissionDto extends PermissionAskDto {
  @ApiProperty({ format: 'uuid', description: 'The app makes a new one for every request, and sends the same one when it tries a request again' })
  @IsUUID(undefined, { message: 'Send a key, a UUID made for this request.' })
  key!: string;

  @ApiProperty({ maxLength: 500, description: 'The person who decides reads it' })
  @TidyText()
  @MaxLength(500, REASON)
  @IsNotEmpty(REASON)
  @IsString(REASON)
  reason!: string;

  @ApiProperty({ description: "What the phone's clock said when the person asked, with three digits after the second and its offset or Z", example: '2026-12-24T08:58:03.120+05:30' })
  @IsString({ message: 'Send the time of the phone.' })
  phoneTime!: string;
}

export class PermissionMonthDto {
  @ApiPropertyOptional({ description: 'YYYY-MM; this month without it', example: '2027-01' })
  @IsOptional()
  @Matches(/^2\d{3}-(0[1-9]|1[0-2])$/, MONTH)
  month?: string;
}

export class ListPermissionDto extends PermissionMonthDto {
  @ApiPropertyOptional({ description: 'Only people whose home shop this is on the last day of the month; "none": people without a shop' })
  @ValidateIf(aShop)
  @IsUUID(undefined, SHOP)
  shopId?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'meta.nextCursor of the page before' })
  @IsOptional()
  @IsUUID(undefined, { message: 'Load the list again.' })
  cursor?: string;

  @ApiPropertyOptional({ type: 'integer', minimum: 1, maximum: 100, default: 60 })
  @IsOptional()
  @Type(() => Number)
  @IsInt(TAKE)
  @Min(1, TAKE)
  @Max(100, TAKE)
  take?: number;
}

export class RecordPermissionDto extends PermissionAskDto {
  @ApiProperty({ format: 'uuid' })
  @IsId({ message: 'Choose a person from the list.' })
  employeeId!: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'Made once for each entry, so sending it twice records it once. Needed unless it is only a preview' })
  @ValidateIf(isSaved)
  @IsId(LOAD_AGAIN)
  key?: string;

  @ApiPropertyOptional({ maxLength: 500, description: 'Needed unless it is only a preview. The person may read it' })
  @TidyText()
  @ValidateIf(isSaved)
  @MaxLength(500, REASON)
  @MinLength(1, REASON)
  @IsString(REASON)
  reason?: string;

  @ApiPropertyOptional({ enum: HOW, default: 'RECORDED', description: 'RECORDED: it counts at once. FILED: it goes to whoever decides about the person, as if they had asked. For an Owner it counts at once' })
  @IsOptional()
  @IsIn(HOW, { message: 'Choose RECORDED or FILED.' })
  as?: (typeof HOW)[number];

  @ApiPropertyOptional({ default: false, description: 'True: nothing is saved, and the answer says what it would take' })
  @IsOptional()
  @IsBoolean({ message: 'Say whether this is only a preview.' })
  preview?: boolean;
}

export class CancelPermissionDto {
  @OpenedVersion()
  version?: number;

  @ApiProperty({ maxLength: 500, description: 'The person reads it' })
  @TidyText()
  @MaxLength(500, REASON)
  @MinLength(1, REASON)
  @IsString(REASON)
  reason!: string;
}

export class ChangePermissionDto extends PermissionTimesDto {
  @OpenedVersion()
  version?: number;

  @ApiPropertyOptional({ maxLength: 500, description: 'Needed unless it is only a preview. The person reads it' })
  @TidyText()
  @ValidateIf(isSaved)
  @MaxLength(500, REASON)
  @MinLength(1, REASON)
  @IsString(REASON)
  reason?: string;

  @ApiPropertyOptional({ default: false, description: 'True: nothing is saved, and the answer says what it would take' })
  @IsOptional()
  @IsBoolean({ message: 'Say whether this is only a preview.' })
  preview?: boolean;
}

class HalfDayDto implements HalfDay {
  @ApiProperty({ format: 'uuid' })
  typeId!: string;

  @ApiProperty({ example: 'Casual' })
  shortName!: string;

  @ApiProperty({ type: Number, nullable: true, description: 'Days left without it. Null for a type whose days are not counted' })
  left!: number | null;

  @ApiProperty({ enum: ['FIRST', 'SECOND'] })
  part!: 'FIRST' | 'SECOND';

  @ApiProperty({ description: '0.5 when the balance does not cover it' })
  unpaidDays!: number;

  @ApiProperty({ type: RequestDeciderDto, nullable: true, description: 'Who would have the leave, which can go another way than permission. Null: nobody has to decide' })
  decides!: RequestDeciderDto | null;
}

class OverLimitsDto {
  @ApiProperty({ enum: ['TOO_LONG', 'MONTH_USED'], description: 'MONTH_USED also when it is too long: then all of it is above the limits' })
  why!: 'TOO_LONG' | 'MONTH_USED';

  @ApiProperty({ type: 'integer', description: 'Minutes above the limits. Unpaid, unless half a day of leave stands for them' })
  minutes!: number;

  @ApiProperty({ enum: OVER_CHOICES })
  choice!: OverChoice;

  @ApiProperty({ type: HalfDayDto, nullable: true, description: 'Null: half a day of leave is not possible' })
  halfDay!: HalfDayDto | null;
}

export class PermissionCountDto implements PermissionCount {
  @ApiProperty({ type: 'integer', description: 'Without the rest' })
  minutes!: number;

  @ApiProperty({ type: 'integer', description: 'How many of the month there are without this one' })
  used!: number;

  @ApiProperty({ type: 'integer' })
  usedAfter!: number;

  @ApiProperty({ type: 'integer', example: 2 })
  perMonth!: number;

  @ApiProperty({ type: 'integer', example: 120 })
  longestMinutes!: number;

  @ApiProperty({ type: OverLimitsDto, nullable: true, description: 'Null within both limits' })
  over!: OverLimitsDto | null;

  @ApiProperty({ type: RequestDeciderDto, nullable: true, description: 'Who decides, or has it now. Null: it counts at once, or it is decided' })
  decides!: RequestDeciderDto | null;
}

class AsLeaveDto {
  @ApiProperty({ format: 'uuid' })
  requestId!: string;

  @ApiProperty({ example: 'Casual' })
  shortName!: string;
}

class PermissionDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'date' })
  date!: string;

  @ApiProperty({ example: '16:00' })
  from!: string;

  @ApiProperty({ example: '18:00' })
  to!: string;

  @ApiProperty({ enum: HrRequestStatus })
  status!: HrRequestStatus;

  @ApiProperty({ type: PermissionCountDto, description: 'WAITING: what it would take now. Otherwise what was written down' })
  count!: PermissionCountDto;

  @ApiProperty({ type: AsLeaveDto, nullable: true, description: 'Half a day of leave stands for it' })
  asLeave!: AsLeaveDto | null;

  @ApiProperty({ type: RequestDeciderDto, nullable: true })
  waitingFor!: RequestDeciderDto | null;
}

const CANCEL = ['HERE', 'ASK_HR', 'NONE'] as const;
export class MyPermissionDto extends PermissionDto {
  @ApiProperty({ type: String, nullable: true, description: 'What the person wrote. Null when HR entered it: the first step has what HR wrote' })
  reason!: string | null;

  @ApiProperty({ enum: CANCEL, description: 'HERE: the person can take it back, or cancel it until the day before. ASK_HR: the day has started' })
  cancel!: (typeof CANCEL)[number];

  @ApiProperty({ description: 'The month is closed, so HR decides' })
  monthClosed!: boolean;
}

class PermissionStepTimesDto implements PermissionBefore {
  @ApiProperty({ format: 'date' })
  date!: string;

  @ApiProperty({ example: '16:00' })
  from!: string;

  @ApiProperty({ example: '18:00' })
  to!: string;

  @ApiProperty({ type: 'integer' })
  minutes!: number;

  @ApiProperty({ type: 'integer' })
  unpaidMinutes!: number;
}

/** The app leaves out a step whose kind it does not know. */
class PermissionStepDto implements StepView<PermissionBefore> {
  @ApiProperty({ enum: HrRequestStepKind, description: 'RECOUNTED: it is paid now, because another one of the month was cancelled' })
  kind!: HrRequestStepKind;

  @ApiProperty({ format: 'date-time' })
  at!: string;

  @ApiProperty({ type: String, nullable: true, description: 'Null for the person themself, and for the server' })
  by!: string | null;

  @ApiProperty({ type: String, enum: HrRequestTurn, nullable: true, description: 'As what they did it; of MOVED: who has it from then on' })
  as!: HrRequestTurn | null;

  @ApiProperty({ type: String, nullable: true, description: 'The manager whose turn it was' })
  inPlaceOf!: string | null;

  @ApiProperty({ type: String, nullable: true })
  comment!: string | null;

  @ApiProperty({ type: 'integer', nullable: true, description: 'MOVED: after how many days without an answer' })
  days!: number | null;

  @ApiProperty({ type: PermissionStepTimesDto, nullable: true, description: 'What the permission was until then, where that changed. Null for half a day of leave' })
  before!: PermissionStepTimesDto | null;
}

export class MyPermissionDetailDto extends MyPermissionDto {
  @ApiProperty({ type: [PermissionStepDto], description: 'Oldest first' })
  steps!: PermissionStepDto[];
}

export class MyPermissionPageDto {
  @ApiProperty({ example: '2027-01' })
  month!: string;

  @ApiProperty({ type: 'integer', description: 'Approved ones of the month' })
  used!: number;

  @ApiProperty({ type: 'integer', example: 2 })
  perMonth!: number;

  @ApiProperty({ type: 'integer', example: 120 })
  longestMinutes!: number;

  @ApiProperty({ format: 'date', description: 'The first day for which the person can ask for permission now, whatever month is shown. A later day can still be refused, such as one without a shift', example: '2026-12-17' })
  firstDay!: string;

  @ApiProperty({ type: [MyPermissionDto], description: 'Of the month, and for the month of today also the later ones; the latest first' })
  requests!: MyPermissionDto[];
}

export class PermissionRowDto extends PersonDto {
  @ApiProperty({ type: 'integer', description: 'Approved ones of the month' })
  used!: number;

  @ApiProperty({ type: 'integer', description: 'How many more can be paid, by the limit of the last day of the month' })
  left!: number;

  @ApiProperty({ type: [PermissionDto], description: 'Of the month, by day' })
  requests!: PermissionDto[];
}

export class PermissionDetailDto extends PermissionDto {
  @ApiProperty({ type: PersonDto })
  person!: PersonDto;

  @ApiProperty()
  reason!: string;

  @ApiProperty({ type: 'integer' })
  version!: number;

  @ApiProperty({ description: 'The caller can change or cancel it' })
  canChange!: boolean;

  @ApiProperty({ description: 'It waits, and only the Owner can decide' })
  onlyOwner!: boolean;

  @ApiProperty({ format: 'date', description: 'The first day that can still change' })
  firstOpenDay!: string;

  @ApiProperty({ type: [PermissionStepDto], description: 'Oldest first' })
  steps!: PermissionStepDto[];
}

/** What HR entered. `id`: null for a preview. */
export class PermissionSavedDto {
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  id!: string | null;

  @ApiProperty({ type: PermissionCountDto })
  count!: PermissionCountDto;
}

/** The answers as they are sent, inside the usual envelope. */
export class MyPermissionPageAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: MyPermissionPageDto })
  data!: MyPermissionPageDto;
}
export class PermissionCountAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: PermissionCountDto })
  data!: PermissionCountDto;
}
export class MyPermissionAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: MyPermissionDto })
  data!: MyPermissionDto;
}
export class MyPermissionDetailAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: MyPermissionDetailDto })
  data!: MyPermissionDetailDto;
}
class PermissionPageMetaDto {
  @ApiProperty({ type: String, nullable: true })
  nextCursor!: string | null;

  @ApiProperty({ type: 'integer' })
  limit!: number;

  @ApiProperty()
  hasMore!: boolean;
}
export class PermissionRowsAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: [PermissionRowDto] })
  data!: PermissionRowDto[];

  @ApiProperty({ type: PermissionPageMetaDto })
  meta!: PermissionPageMetaDto;
}
export class PermissionDetailAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: PermissionDetailDto })
  data!: PermissionDetailDto;
}
export class PermissionSavedAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: PermissionSavedDto })
  data!: PermissionSavedDto;
}
