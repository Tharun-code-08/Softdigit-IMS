import { ApiProperty, ApiPropertyOptional, IntersectionType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsObject, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested,
} from 'class-validator';
import { IsCalendarDay } from '../../common/dto/is-calendar-day.decorator';
import { HrSetupAnswer, TidyText } from '../hr-setup/hr-setup.dto';
import { ROSTER_DAY_KINDS, type RosterDayKind } from '../hr-setup/roster-day';
import { NO_SHOP } from '../hr-setup/roster.dto';
import { HAND_RESULTS, type HandResult } from './corrections';
import type { MonthDay } from './day-counts';
import type { DayState, HalfResult } from './day-result';
import { DayExtraDto } from './extra-view.dto';
import { AskedCorrectionDto } from './my-corrections.dto';
import type { Punch } from './punch';
import { AttendanceDayDto, AttendanceShopDto, DAY_STATES, HALVES, LeaveHalvesDto, PunchDto } from './punches.dto';
import { DAY_PLACES, type DayPlace } from './today';

/** What HR sees of attendance and changes about it. Every refusal is a sentence that the page can show. */
const DAY = { message: 'Use a day like 2027-01-15.' };
/** A year far away would be a date that no column holds. */
const THIS_AGE = /^2\d{3}-/;
const SHOP = { message: 'Choose a shop from the list, or "none".' };
const TAKE = { message: 'Ask for 1 to 100 people.' };
const REASON = { message: 'The reason can have at most 500 letters.' };
const CHECK_INS = { message: 'Choose 1 to 200 check-ins, each one once.' };
const DAYS = { message: 'Choose 1 to 200 days, each one once.' };
const PERSON = { message: 'Choose a person from the list.' };
const CHANGE = { message: 'Say what to change.' };
const TIME = { message: 'Use a time like 09:30.' };
const RESULT = { message: 'Choose PRESENT, ABSENT or UNPAID_LEAVE.' };
const SEEN = { message: 'Load the page again.' };
const PEOPLE = { message: 'Say how many people are in the file.' };

const sent = (_: unknown, value: unknown) => value !== undefined;
const aShop = (_: unknown, value: unknown) => value !== undefined && value !== NO_SHOP;
const byPersonAndDay = (day: { employeeId?: unknown; date?: unknown } | null) => `${day?.employeeId} ${day?.date}`;

export class ListAttendanceDto {
  @ApiProperty({ format: 'date', example: '2026-12-24' })
  @IsCalendarDay(DAY)
  @Matches(THIS_AGE, DAY)
  date!: string;

  @ApiPropertyOptional({ description: 'Only people whose home shop this is on that day; "none": people without a shop' })
  @ValidateIf(aShop)
  @IsUUID(undefined, SHOP)
  shopId?: string;
}

export class ListAttendanceMonthDto {
  @ApiProperty({ description: 'YYYY-MM', example: '2026-12' })
  @Matches(/^2\d{3}-(0[1-9]|1[0-2])$/, { message: 'Use a month like 2027-01.' })
  month!: string;

  @ApiPropertyOptional({ description: 'Only people whose home shop this is on the last day of the month, or today when that is earlier; "none": people without a shop' })
  @ValidateIf(aShop)
  @IsUUID(undefined, SHOP)
  shopId?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'Only this person. Nobody when they do not work here in the month' })
  @IsOptional()
  @IsUUID(undefined, PERSON)
  employeeId?: string;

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

export class PersonDayParamsDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID(undefined, PERSON)
  employeeId!: string;

  @ApiProperty({ format: 'date', example: '2026-12-24' })
  @IsCalendarDay(DAY)
  @Matches(THIS_AGE, DAY)
  date!: string;
}

export class DecidePunchesDto {
  @ApiProperty({ type: [String], format: 'uuid', minItems: 1, maxItems: 200 })
  @IsArray(CHECK_INS)
  @ArrayMinSize(1, CHECK_INS)
  @ArrayMaxSize(200, CHECK_INS)
  @ArrayUnique(CHECK_INS)
  @IsUUID(undefined, { each: true, ...CHECK_INS })
  ids!: string[];

  @ApiProperty({ enum: ['ACCEPTED', 'REJECTED'] })
  @IsIn(['ACCEPTED', 'REJECTED'], { message: 'Choose ACCEPTED or REJECTED.' })
  verdict!: 'ACCEPTED' | 'REJECTED';

  @ApiPropertyOptional({ maxLength: 500, description: 'Needed to reject, and to accept a refused check-in. The person reads why something was rejected' })
  @TidyText()
  @IsOptional()
  @IsString(REASON)
  @MaxLength(500, REASON)
  reason?: string;

  @ApiPropertyOptional({ default: false, description: 'The caller has seen that nobody has decided about them yet: one with a decision by now is refused. Leave it out to change a decision' })
  @IsOptional()
  @IsBoolean({ message: 'Send undecided as true or false.' })
  undecided?: boolean;
}

export class AttendanceDayOfDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID(undefined, PERSON)
  employeeId!: string;

  @ApiProperty({ format: 'date', example: '2026-12-24' })
  @IsCalendarDay(DAY)
  date!: string;
}

export class EndToConfirmDto extends AttendanceDayOfDto {
  @ApiProperty({ format: 'date-time', description: 'closedAt of the day, as HR saw it' })
  @IsISO8601({ strict: true }, { message: 'Load the page again.' })
  time!: string;
}

export class ConfirmEndsDto {
  @ApiProperty({ type: [EndToConfirmDto], minItems: 1, maxItems: 200 })
  @IsArray(DAYS)
  @ArrayMinSize(1, DAYS)
  @ArrayMaxSize(200, DAYS)
  @ArrayUnique(byPersonAndDay, DAYS)
  // ValidateNested alone lets an empty list pass.
  @IsObject({ each: true, ...DAYS })
  @ValidateNested({ each: true, ...DAYS })
  @Type(() => EndToConfirmDto)
  days!: EndToConfirmDto[];
}

export class ChangeDto {
  @ApiProperty({ enum: ['TIMES', 'RESULT'], description: 'TIMES: with checkIn, checkOut or both. RESULT: with first and second, without a half that is leave' })
  @IsIn(['TIMES', 'RESULT'], { message: 'Choose TIMES or RESULT.' })
  kind!: 'TIMES' | 'RESULT';

  @ApiPropertyOptional({ description: "HH:MM in the company's time zone", example: '09:00' })
  @ValidateIf(sent)
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, TIME)
  checkIn?: string;

  @ApiPropertyOptional({ description: 'HH:MM; the first such time after the check-in', example: '18:00' })
  @ValidateIf(sent)
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, TIME)
  checkOut?: string;

  @ApiPropertyOptional({ enum: HAND_RESULTS, description: 'The first half of the day' })
  @ValidateIf(sent)
  @IsIn(HAND_RESULTS, RESULT)
  first?: HandResult;

  @ApiPropertyOptional({ enum: HAND_RESULTS, description: 'The second half of the day' })
  @ValidateIf(sent)
  @IsIn(HAND_RESULTS, RESULT)
  second?: HandResult;
}

export class KeepDto {
  @ApiPropertyOptional({ maxLength: 100, description: '`seen` of the day as HR looked at it. When the day has changed since then, nothing is saved for it' })
  @ValidateIf(sent)
  @IsString(SEEN)
  @MaxLength(100, SEEN)
  seen?: string;
}

export class KeepDayDto {
  @ApiProperty({ minLength: 1, maxLength: 500 })
  @TidyText()
  @MaxLength(500, REASON)
  @MinLength(1, { message: 'Write why.' })
  // The lowest one is checked first, and answers when there is nothing.
  @IsString({ message: 'Write why.' })
  reason!: string;

  @ApiProperty({ maxLength: 100, description: '`seen` of the day as HR looked at it. When the day has changed since then, nothing is saved' })
  @IsString(SEEN)
  @MinLength(1, SEEN)
  @MaxLength(100, SEEN)
  seen!: string;
}

export class DayToCorrectDto extends IntersectionType(AttendanceDayOfDto, KeepDto) {}

export class CorrectDaysDto {
  @ApiProperty({ type: [DayToCorrectDto], minItems: 1, maxItems: 200 })
  @IsArray(DAYS)
  @ArrayMinSize(1, DAYS)
  @ArrayMaxSize(200, DAYS)
  @ArrayUnique(byPersonAndDay, DAYS)
  @IsObject({ each: true, ...DAYS })
  @ValidateNested({ each: true, ...DAYS })
  @Type(() => DayToCorrectDto)
  days!: DayToCorrectDto[];

  @ApiProperty({ type: ChangeDto })
  @IsObject(CHANGE)
  @ValidateNested(CHANGE)
  @Type(() => ChangeDto)
  change!: ChangeDto;

  @ApiPropertyOptional({ maxLength: 500, description: 'Needed unless it is only a preview' })
  @TidyText()
  @IsOptional()
  @IsString(REASON)
  @MaxLength(500, REASON)
  reason?: string;

  @ApiProperty({ description: 'True: nothing is saved, and the answer says what each day would be' })
  @IsBoolean({ message: 'Say whether this is only a preview.' })
  preview!: boolean;
}

export class ExportedDto {
  @ApiProperty({ format: 'date', example: '2026-12-01' })
  @IsCalendarDay(DAY)
  @Matches(THIS_AGE, DAY)
  from!: string;

  @ApiProperty({ format: 'date', description: 'Included', example: '2026-12-31' })
  @IsCalendarDay(DAY)
  @Matches(THIS_AGE, DAY)
  to!: string;

  @ApiPropertyOptional({ description: 'The shop the list was filtered by, or "none"' })
  @ValidateIf(aShop)
  @IsUUID(undefined, SHOP)
  shopId?: string;

  @ApiProperty({ type: 'integer', minimum: 0, maximum: 100_000, description: 'How many people are in the file' })
  @IsInt(PEOPLE)
  @Min(0, PEOPLE)
  @Max(100_000, PEOPLE)
  people!: number;
}

export class PersonDto {
  @ApiProperty({ format: 'uuid' })
  employeeId!: string;

  @ApiProperty({ example: 'Asha Rao' })
  name!: string;

  @ApiProperty({ example: 'EMP-00011' })
  employeeCode!: string;

  @ApiProperty({ type: String, nullable: true, example: 'Cashier' })
  designation!: string | null;

  @ApiProperty({ type: AttendanceShopDto, nullable: true, description: 'The home shop on that day; for a month on its last day, or today when that is earlier' })
  shop!: AttendanceShopDto | null;
}

class PunchDecisionDto {
  @ApiProperty({ type: String, nullable: true, description: 'The name of the person who decided' })
  by!: string | null;

  @ApiProperty({ format: 'date-time' })
  at!: string;

  @ApiProperty({ type: String, nullable: true })
  reason!: string | null;
}

export class HrPunchDto extends PunchDto implements Punch {
  @ApiProperty({ type: PunchDecisionDto, nullable: true, description: 'What HR decided; null when nothing' })
  decision!: PunchDecisionDto | null;
}

class KeptDto {
  @ApiProperty({ example: 'Nobody worked' })
  reason!: string;

  @ApiProperty({ type: String, nullable: true, description: 'The name of the person who kept it' })
  by!: string | null;

  @ApiProperty({ format: 'date-time' })
  at!: string;
}

export class HrDayDto extends AttendanceDayDto {
  @ApiProperty({ type: [HrPunchDto], description: 'What the phone sent, by the time of the tap' })
  declare punches: HrPunchDto[];

  @ApiProperty({ description: 'When the work ended is not settled: HR confirms the automatic time, chooses between two, or types one' })
  endOpen!: boolean;

  @ApiProperty({ description: 'They worked on leave: HR takes the leave back or keeps the day' })
  cameOnLeave!: boolean;

  @ApiProperty({ type: KeptDto, nullable: true, description: 'HR looked at the day and left it as it is; null when nobody did, or once something about the day has changed' })
  kept!: KeptDto | null;
}

export class DayRowDto extends PersonDto {
  @ApiProperty({ type: HrDayDto })
  day!: HrDayDto;

  @ApiProperty({ description: 'The day waits for HR, or HR has not decided about a refused check-in' })
  waiting!: boolean;
}

export class PlacedRowDto extends DayRowDto {
  @ApiProperty({ enum: DAY_PLACES, nullable: true, description: 'The one place in which this day is counted, here and on Home; null while there is no attendance yet' })
  place!: DayPlace | null;
}

export class PersonDayDto extends DayRowDto {
  @ApiProperty({ type: AskedCorrectionDto, nullable: true, description: 'The request of the person about this day that nobody has decided yet' })
  request!: AskedCorrectionDto | null;

  @ApiProperty({ type: 'integer', description: 'Forgotten check-outs in the month of the day' })
  forgottenThisMonth!: number;

  @ApiProperty({ description: 'False for the own record of somebody who is not the Owner, and for a day before the first day of last month' })
  canChange!: boolean;

  @ApiProperty({ description: 'The own record of whoever asks, also of an Owner' })
  isOwn!: boolean;

  @ApiProperty({ description: 'Whether the caller may open photos and map points' })
  mayOpenPhotos!: boolean;

  @ApiProperty({ description: 'What the day is made of now. Sent back with a change, it says what HR saw' })
  seen!: string;

  @ApiProperty({ type: DayExtraDto, nullable: true, description: 'Extra time and work on a holiday; null while they are switched off' })
  extra!: DayExtraDto | null;
}

export class MonthDayDto implements MonthDay {
  @ApiProperty({ format: 'date', example: '2026-12-24' })
  date!: string;

  @ApiProperty({ enum: DAY_STATES })
  state!: DayState;

  @ApiProperty({ type: String, enum: HALVES, nullable: true })
  first!: HalfResult | null;

  @ApiProperty({ type: String, enum: HALVES, nullable: true })
  second!: HalfResult | null;

  @ApiProperty({ enum: ROSTER_DAY_KINDS })
  kind!: RosterDayKind;

  @ApiProperty({ type: String, nullable: true, example: null })
  holiday!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  checkIn!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  checkOut!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'Closed automatically with this time' })
  closedAt!: string | null;

  @ApiProperty({ type: 'integer' })
  lateMinutes!: number;

  @ApiProperty({ type: 'integer' })
  workedMinutes!: number;

  @ApiProperty({ type: LeaveHalvesDto, nullable: true, description: 'Approved leave of this day, also of one still to come' })
  leave!: LeaveHalvesDto | null;

  @ApiProperty({ description: 'The day waits for HR, or HR has not decided about a refused check-in' })
  waiting!: boolean;

  @ApiProperty({ description: 'A correction of HR counts' })
  corrected!: boolean;
}

export class MonthRowDto extends PersonDto {
  @ApiProperty({ type: 'integer', description: 'Days that wait' })
  waiting!: number;

  @ApiProperty({ type: 'integer', description: 'Days they came late' })
  late!: number;

  @ApiProperty({ description: 'Days absent, 0.5 for each half', example: 1.5 })
  absent!: number;

  @ApiProperty({ description: 'Days of paid leave, 0.5 for each half' })
  leave!: number;

  @ApiProperty({ description: 'Days of unpaid leave, 0.5 for each half' })
  unpaidLeave!: number;

  @ApiProperty({ type: [MonthDayDto], description: 'Every day of the month' })
  days!: MonthDayDto[];
}

export class ResultDto {
  @ApiProperty({ description: 'The person; empty for a check-in that was not found' })
  employeeId!: string;

  @ApiProperty({ description: 'Empty for somebody, or a check-in, that was not found', example: 'Asha Rao' })
  name!: string;

  @ApiProperty({ description: 'YYYY-MM-DD; empty for a check-in that was not found', example: '2026-12-24' })
  date!: string;

  @ApiProperty({ description: 'Done, or in a preview: it can be done' })
  ok!: boolean;

  @ApiProperty({ type: String, nullable: true, description: 'Why not, as a sentence', example: null })
  problem!: string | null;

  @ApiProperty({ type: MonthDayDto, nullable: true, description: 'Only for corrections: the day without the change' })
  before!: MonthDayDto | null;

  @ApiProperty({ type: MonthDayDto, nullable: true, description: 'Only for corrections: the day with the change; null when it cannot be done' })
  after!: MonthDayDto | null;

  @ApiPropertyOptional({ description: 'Only in a preview: to be sent back with this day when it is saved' })
  seen?: string;
}

export class ResultsDto {
  @ApiProperty({ type: 'integer', description: 'How many are ok' })
  done!: number;

  @ApiProperty({ type: [ResultDto], description: 'One for each that was sent, in the same order' })
  results!: ResultDto[];
}

class PunchPointDto {
  @ApiProperty({ example: 13.0827 })
  latitude!: number;

  @ApiProperty({ example: 80.2707 })
  longitude!: number;

  @ApiProperty({ description: 'Metres', example: 12.5 })
  accuracy!: number;
}

export class OpenedPunchDto {
  @ApiProperty({ type: String, nullable: true, description: 'The photo, a JPEG, as base64; null when there is none, or no longer' })
  photo!: string | null;

  @ApiProperty({ type: PunchPointDto, nullable: true, description: 'Where the phone was; null when there is none, or no longer' })
  point!: PunchPointDto | null;

  @ApiProperty({ type: String, nullable: true, description: 'The registered picture of the person, a JPEG, as base64: only beside the photo of a check-in with a mark about the face' })
  face!: string | null;
}

class AttendancePageDto {
  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'Send it as cursor for the next page; null on the last one' })
  nextCursor!: string | null;

  @ApiProperty({ type: 'integer', example: 60 })
  limit!: number;

  @ApiProperty()
  hasMore!: boolean;
}

class DoneDto {
  @ApiProperty({ example: true })
  ok!: boolean;
}

/** The answers as they are sent, inside the usual envelope. */
export class AttendanceAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: [PlacedRowDto], description: 'By name' })
  data!: PlacedRowDto[];
}

export class AttendanceMonthAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: [MonthRowDto], description: 'By name' })
  data!: MonthRowDto[];

  @ApiProperty({ type: AttendancePageDto })
  meta!: AttendancePageDto;
}

export class PersonDayAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: PersonDayDto })
  data!: PersonDayDto;
}

export class ResultsAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: ResultsDto })
  data!: ResultsDto;
}

export class OpenedPunchAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: OpenedPunchDto })
  data!: OpenedPunchDto;
}

export class DoneAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: DoneDto })
  data!: DoneDto;
}
