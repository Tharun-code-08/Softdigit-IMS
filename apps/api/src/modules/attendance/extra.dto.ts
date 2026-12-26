import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateBy, ValidateIf, ValidateNested,
} from 'class-validator';
import { IsCalendarDay } from '../../common/dto/is-calendar-day.decorator';
import { HrSetupAnswer, TidyText } from '../hr-setup/hr-setup.dto';
import { NO_SHOP } from '../hr-setup/roster.dto';
import { MonthDayDto, PersonDto } from './attendance.dto';
import { EXTRA_PARTS, type ExtraTime } from './extra-time';
import { ExtraTimeDto, HolidayWorkDto } from './extra-view.dto';
import { CHOICE_MAKERS, HOLIDAY_CHOICES } from './holiday-work';

/** What HR asks for and sends about extra time and work on a holiday. Every refusal is a sentence that the page can show. */
const DAY = { message: 'Use a day like 2027-01-15.' };
const PERSON = { message: 'Choose a person from the list.' };
const ITEMS = { message: 'Choose 1 to 200 lines, each one once.' };
const TAKE = { message: 'Ask for 1 to 100 lines.' };
const MINUTES = { message: 'Enter whole minutes.' };
const REASON = { message: 'The reason can have at most 500 letters.' };
/** No week has more. */
const MOST_MINUTES = 7 * 24 * 60;
export const EXTRA_KINDS = ['EXTRA_TIME', 'HOLIDAY_WORK'] as const;
export type ExtraKind = (typeof EXTRA_KINDS)[number];

/** As the database writes it: people are found by it. */
const AsStored = () => Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.toLowerCase() : value));

/** Checks what has to fit together inside each line. No single value is wrong then, so the refusal names the list. */
function FitsTogether<T>(whyNot: (item: Partial<T>) => string | null): PropertyDecorator {
  const first = (items: unknown) => (Array.isArray(items) ? items : []).map((item: Partial<T> | null) => whyNot(item ?? {})).find((problem) => problem !== null) ?? null;
  return ValidateBy({ name: 'fitsTogether', validator: { validate: (items: unknown) => first(items) === null, defaultMessage: (args) => first(args?.value) ?? '' } });
}

export class ListExtraDto {
  @ApiProperty({ description: 'YYYY-MM', example: '2027-01' })
  @Matches(/^2\d{3}-(0[1-9]|1[0-2])$/, { message: 'Use a month like 2027-01.' })
  month!: string;

  @ApiPropertyOptional({ description: 'Only people whose home shop this is on the last day of the month, or today when that is earlier; "none": people without a shop' })
  @ValidateIf((_: unknown, value: unknown) => value !== undefined && value !== NO_SHOP)
  @IsUUID(undefined, { message: 'Choose a shop from the list, or "none".' })
  shopId?: string;

  @ApiPropertyOptional({ enum: EXTRA_KINDS })
  @IsOptional()
  @IsIn(EXTRA_KINDS, { message: 'Choose a kind from the list.' })
  kind?: ExtraKind;

  @ApiPropertyOptional({ description: 'meta.nextCursor of the page before' })
  @IsOptional()
  @Matches(/^2\d{3}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\|(DAY|WEEK|HOLIDAY)\|[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/, { message: 'Load the list again.' })
  cursor?: string;

  @ApiPropertyOptional({ type: 'integer', minimum: 1, maximum: 100, default: 60 })
  @IsOptional()
  @Type(() => Number)
  @IsInt(TAKE)
  @Min(1, TAKE)
  @Max(100, TAKE)
  take?: number;
}

class OfPersonAndDayDto {
  @ApiProperty({ format: 'uuid' })
  @AsStored()
  @IsUUID(undefined, PERSON)
  employeeId!: string;

  @ApiProperty({ format: 'date', example: '2027-01-15' })
  @IsCalendarDay(DAY)
  date!: string;
}

export class ExtraToConfirmDto extends OfPersonAndDayDto {
  @ApiProperty({ enum: EXTRA_PARTS })
  @IsIn(EXTRA_PARTS, { message: 'Choose DAY or WEEK.' })
  part!: ExtraTime['part'];

  @ApiProperty({ type: 'integer', minimum: 1, description: 'The minutes found, as HR saw them. Other ones now: this line is refused' })
  @IsInt(MINUTES)
  @Min(1, MINUTES)
  @Max(MOST_MINUTES, MINUTES)
  found!: number;

  @ApiProperty({ type: 'integer', minimum: 0, description: 'At most the minutes found. What is not confirmed counts as normal work' })
  @IsInt(MINUTES)
  @Min(0, MINUTES)
  @Max(MOST_MINUTES, MINUTES)
  minutes!: number;

  @ApiPropertyOptional({ maxLength: 500, description: 'Needed when less is confirmed than found' })
  @TidyText()
  @IsOptional()
  @IsString(REASON)
  @MaxLength(500, REASON)
  reason?: string;
}

function whyNotToConfirm({ found = 0, minutes = 0, reason }: Partial<ExtraToConfirmDto>): string | null {
  if (minutes > found) return 'Confirm at most the minutes that were found.';
  return minutes < found && !reason ? 'Write why less is confirmed than was found.' : null;
}

export class ConfirmExtraDto {
  @ApiProperty({ type: [ExtraToConfirmDto], minItems: 1, maxItems: 200 })
  @IsArray(ITEMS)
  @ArrayMinSize(1, ITEMS)
  @ArrayMaxSize(200, ITEMS)
  @ArrayUnique((item: Partial<ExtraToConfirmDto> | null) => `${item?.employeeId} ${item?.date} ${item?.part}`, ITEMS)
  // ValidateNested alone lets an empty list pass.
  @IsObject({ each: true, ...ITEMS })
  @FitsTogether(whyNotToConfirm)
  @ValidateNested({ each: true, ...ITEMS })
  @Type(() => ExtraToConfirmDto)
  items!: ExtraToConfirmDto[];

  @ApiPropertyOptional({ default: false, description: 'The caller has seen that nobody has confirmed them yet: one that somebody has confirmed by now is refused. Leave it out to change it' })
  @IsOptional()
  @IsBoolean({ message: 'Send undecided as true or false.' })
  undecided?: boolean;
}

export class HolidayWorkToSetDto extends OfPersonAndDayDto {
  @ApiProperty({ enum: HOLIDAY_CHOICES })
  @IsIn(HOLIDAY_CHOICES, { message: 'Choose DOUBLE_PAY or OTHER_DAY.' })
  choice!: (typeof HOLIDAY_CHOICES)[number];

  @ApiPropertyOptional({ format: 'date', description: 'Only with OTHER_DAY, and needed there: at most 3 days before or after the holiday' })
  @IsOptional()
  @IsCalendarDay(DAY)
  otherDay?: string;

  @ApiProperty({ enum: CHOICE_MAKERS, description: 'NONE_MADE only with DOUBLE_PAY' })
  @IsIn(CHOICE_MAKERS, { message: 'Say who chose: PERSON or NONE_MADE.' })
  madeBy!: (typeof CHOICE_MAKERS)[number];
}

function whyNotToSet({ choice, otherDay, madeBy }: Partial<HolidayWorkToSetDto>): string | null {
  if (choice === 'DOUBLE_PAY') return otherDay ? 'Leave the other day out with double pay.' : null;
  if (!otherDay) return 'Choose the other day off.';
  return madeBy === 'NONE_MADE' ? 'Without a choice of the person it is double pay.' : null;
}

export class SetHolidayWorkDto {
  @ApiProperty({ type: [HolidayWorkToSetDto], minItems: 1, maxItems: 200 })
  @IsArray(ITEMS)
  @ArrayMinSize(1, ITEMS)
  @ArrayMaxSize(200, ITEMS)
  @ArrayUnique((item: Partial<HolidayWorkToSetDto> | null) => `${item?.employeeId} ${item?.date}`, ITEMS)
  @IsObject({ each: true, ...ITEMS })
  @FitsTogether(whyNotToSet)
  @ValidateNested({ each: true, ...ITEMS })
  @Type(() => HolidayWorkToSetDto)
  items!: HolidayWorkToSetDto[];
}

export class TakeBackDto {
  @ApiPropertyOptional({ type: String, enum: ['true', 'false'], description: 'true: the other day stays free in the roster' })
  @IsOptional()
  @IsIn(['true', 'false'], { message: 'Send keepDayOff as true or false.' })
  keepDayOff?: 'true' | 'false';
}

export class ExtraRowDto extends PersonDto {
  @ApiProperty({ enum: EXTRA_KINDS })
  kind!: ExtraKind;

  @ApiProperty({ description: 'False for the own record of somebody who is not the Owner, and for a day before the first day of last month' })
  canDecide!: boolean;

  @ApiProperty({ type: ExtraTimeDto, nullable: true, description: 'With EXTRA_TIME' })
  extra!: ExtraTimeDto | null;

  @ApiProperty({ type: HolidayWorkDto, nullable: true, description: 'With HOLIDAY_WORK' })
  holidayWork!: HolidayWorkDto | null;
}

export class ExtraResultDto {
  @ApiProperty({ format: 'uuid' })
  employeeId!: string;

  @ApiProperty({ description: 'Empty for somebody who was not found', example: 'Asha Rao' })
  name!: string;

  @ApiProperty({ format: 'date', example: '2027-01-15' })
  date!: string;

  @ApiProperty({ type: String, enum: EXTRA_PARTS, nullable: true, description: 'Null for work on a holiday' })
  part!: ExtraTime['part'] | null;

  @ApiProperty()
  ok!: boolean;

  @ApiProperty({ type: String, nullable: true, description: 'Why not, as a sentence', example: null })
  problem!: string | null;

  @ApiProperty({ type: MonthDayDto, nullable: true, description: 'Always null: only a correction has a day before and after it' })
  before!: null;

  @ApiProperty({ type: MonthDayDto, nullable: true, description: 'Always null' })
  after!: null;
}

export class ExtraResultsDto {
  @ApiProperty({ type: 'integer', description: 'How many are ok' })
  done!: number;

  @ApiProperty({ type: [ExtraResultDto], description: 'One for each that was sent, in the same order' })
  results!: ExtraResultDto[];
}

class ExtraPageDto {
  @ApiProperty({ type: String, nullable: true, description: 'Send it as cursor for the next page; null on the last one' })
  nextCursor!: string | null;

  @ApiProperty({ type: 'integer', example: 60 })
  limit!: number;

  @ApiProperty()
  hasMore!: boolean;
}

/** The answers as they are sent, inside the usual envelope. */
export class ExtraAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: [ExtraRowDto], description: 'By day, then by name' })
  data!: ExtraRowDto[];

  @ApiProperty({ type: ExtraPageDto })
  meta!: ExtraPageDto;
}

export class ExtraResultsAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: ExtraResultsDto })
  data!: ExtraResultsDto;
}
