import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { IsCalendarDay } from '../../common/dto/is-calendar-day.decorator';
import { WITHOUT_SHOP } from '../../common/utils/shop-scope';
import { HrSetupAnswer, TidyText } from './hr-setup.dto';
import { ROSTER_DAY_KINDS, type RosterDayKind } from './roster-day';

const DAY = { message: 'Use a day like 2027-01-15.' };
const PEOPLE = { message: 'Choose 1 to 200 people from the list, each one once.' };
const SHIFT = { message: 'Choose a shift from the list.' };
const OFFS = { message: 'Choose at most three weekly days off, 0 (Sunday) to 6 (Saturday), each one once.' };
const REASON = { message: 'The reason can have at most 500 letters.' };
const TAKE = { message: 'Ask for 1 to 100 people.' };

export const ROSTER_CHANGES = ['SHIFT', 'OFF', 'USUAL'] as const;
export type RosterChange = (typeof ROSTER_CHANGES)[number];

export { WITHOUT_SHOP as NO_SHOP };

export class ListRosterDto {
  @ApiProperty({ format: 'date', example: '2026-12-21' })
  @IsCalendarDay(DAY)
  from!: string;

  @ApiProperty({ format: 'date', description: 'Included; at most 31 days in all', example: '2026-12-27' })
  @IsCalendarDay(DAY)
  to!: string;

  @ApiPropertyOptional({ description: 'Only people whose home shop this is on at least one of the days; "none": people without a shop' })
  @ValidateIf((_, value: unknown) => value !== undefined && value !== WITHOUT_SHOP)
  @IsUUID(undefined, { message: 'Choose a shop from the list, or "none".' })
  shopId?: string;

  @ApiPropertyOptional({ maxLength: 100, description: 'Matches name, employee code, email or phone' })
  @TidyText()
  @IsOptional()
  @IsString({ message: 'Type a name or a number.' })
  @MaxLength(100, { message: 'Type at most 100 letters.' })
  search?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'meta.nextCursor of the page before' })
  @IsOptional()
  @IsUUID(undefined, { message: 'Load the list again.' })
  cursor?: string;

  @ApiPropertyOptional({ type: 'integer', minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt(TAKE)
  @Min(1, TAKE)
  @Max(100, TAKE)
  take?: number;
}

class ChangeRosterDto {
  @ApiProperty({ type: [String], format: 'uuid', minItems: 1, maxItems: 200 })
  @IsArray(PEOPLE)
  @ArrayMinSize(1, PEOPLE)
  @ArrayMaxSize(200, PEOPLE)
  @ArrayUnique(PEOPLE)
  @IsUUID(undefined, { each: true, ...PEOPLE })
  employeeIds!: string[];

  @ApiProperty({ format: 'date', description: 'From the first day of last month to one year ahead', example: '2026-12-28' })
  @IsCalendarDay(DAY)
  from!: string;

  @ApiPropertyOptional({ maxLength: 500, description: 'Needed when a day is before today: the result of the day changes' })
  @TidyText()
  @IsOptional()
  @IsString(REASON)
  @MaxLength(500, REASON)
  reason?: string;
}

export class GiveUsualShiftDto extends ChangeRosterDto {
  @ApiProperty({ format: 'uuid', description: 'A shift that is not in the archive' })
  @IsUUID(undefined, SHIFT)
  shiftId!: string;

  @ApiProperty({ type: 'array', items: { type: 'integer', minimum: 0, maximum: 6 }, maxItems: 3, description: 'Weekly days off, 0 (Sunday) to 6 (Saturday); may be empty', example: [0] })
  @IsArray(OFFS)
  @ArrayMaxSize(3, OFFS)
  @ArrayUnique(OFFS)
  @IsInt({ each: true, ...OFFS })
  @Min(0, { each: true, ...OFFS })
  @Max(6, { each: true, ...OFFS })
  weeklyOffs!: number[];
}

export class ChangeRosterDaysDto extends ChangeRosterDto {
  @ApiProperty({ format: 'date', description: 'Included; at most 62 days in all', example: '2026-12-31' })
  @IsCalendarDay(DAY)
  to!: string;

  @ApiProperty({ enum: ROSTER_CHANGES, description: 'SHIFT: the shift in shiftId. OFF: a day off. USUAL: back to the usual shift' })
  @IsIn(ROSTER_CHANGES, { message: 'Choose SHIFT, OFF or USUAL.' })
  change!: RosterChange;

  @ApiPropertyOptional({ format: 'uuid', description: 'Only with SHIFT: a shift that is not in the archive' })
  @IsOptional()
  @IsUUID(undefined, SHIFT)
  shiftId?: string;
}

export class RosterShiftDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Morning' })
  name!: string;

  @ApiProperty({ description: "HH:MM in the company's time zone", example: '09:00' })
  starts!: string;

  @ApiProperty({ description: 'Before the start: on the next day', example: '18:00' })
  ends!: string;
}

export class RosterDayDto {
  @ApiProperty({ format: 'date', example: '2026-12-24' })
  date!: string;

  @ApiProperty({ enum: ROSTER_DAY_KINDS, description: 'NOT_WORKING: before the joining day or after the last one. NO_SHIFT: nobody has given the person a shift' })
  kind!: RosterDayKind;

  @ApiProperty({ type: RosterShiftDto, nullable: true, description: 'Only for SHIFT, with the times of that day' })
  shift!: RosterShiftDto | null;

  @ApiProperty({ type: String, nullable: true, description: 'The name of the holiday, for HOLIDAY and for SHIFT on a holiday', example: null })
  holiday!: string | null;

  @ApiProperty({ description: 'HR set this day by hand; it does not come from the usual shift' })
  changed!: boolean;
}

export class RosterUsualShiftDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'date', description: 'The first day', example: '2026-12-01' })
  from!: string;

  @ApiProperty({ type: RosterShiftDto, description: 'With the times that hold today, or on the first day when that is later' })
  shift!: RosterShiftDto;

  @ApiProperty({ type: 'array', items: { type: 'integer', minimum: 0, maximum: 6 }, description: 'Weekly days off, 0 (Sunday) to 6 (Saturday)', example: [0] })
  weeklyOffs!: number[];
}

class RosterShopDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Main shop' })
  name!: string;
}

export class RosterRowDto {
  @ApiProperty({ format: 'uuid' })
  employeeId!: string;

  @ApiProperty({ example: 'Asha Rao' })
  name!: string;

  @ApiProperty({ example: 'EMP-00011' })
  employeeCode!: string;

  @ApiProperty({ type: String, nullable: true, example: 'Cashier' })
  designation!: string | null;

  @ApiProperty({ type: RosterShopDto, nullable: true, description: 'The home shop on the last of the days on which they work here' })
  shop!: RosterShopDto | null;

  @ApiProperty({ type: RosterUsualShiftDto, nullable: true, description: 'The one that holds today' })
  usual!: RosterUsualShiftDto | null;

  @ApiProperty({ type: [RosterUsualShiftDto], description: 'Later ones, soonest first' })
  coming!: RosterUsualShiftDto[];

  @ApiProperty({ type: [RosterDayDto], description: 'Every day that was asked for' })
  days!: RosterDayDto[];
}

class RosterPageDto {
  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'Send it as cursor for the next page; null on the last one' })
  nextCursor!: string | null;

  @ApiProperty({ type: 'integer', example: 20 })
  limit!: number;

  @ApiProperty()
  hasMore!: boolean;
}

export class RosterAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: [RosterRowDto], description: 'By name' })
  data!: RosterRowDto[];

  @ApiProperty({ type: RosterPageDto })
  meta!: RosterPageDto;
}

class RosterLeftDto {
  @ApiProperty({ format: 'uuid' })
  employeeId!: string;

  @ApiProperty({ example: 'Asha Rao' })
  name!: string;
}

export class RosterSavedDto {
  @ApiProperty({ type: 'integer', description: 'For how many people it holds now', example: 3 })
  people!: number;

  @ApiProperty({ type: [RosterLeftDto], description: 'By name: nothing was changed for them, because they work here on none of the days' })
  left!: RosterLeftDto[];
}

export class RosterSavedAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: RosterSavedDto })
  data!: RosterSavedDto;
}

class UsualShiftTakenBackDto {
  @ApiProperty({ example: true })
  ok!: boolean;
}

export class UsualShiftTakenBackAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: UsualShiftTakenBackDto })
  data!: UsualShiftTakenBackDto;
}
