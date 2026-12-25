import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { HrLeaveKind, HrLeaveLineKind } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateBy, ValidateIf } from 'class-validator';
import { IsCalendarDay } from '../../common/dto/is-calendar-day.decorator';
import { PersonDto } from '../attendance/attendance.dto';
import { HrSetupAnswer, TidyText } from '../hr-setup/hr-setup.dto';
import { NO_SHOP } from '../hr-setup/roster.dto';
import { isInHundredths, type Balance } from './balance';
import { DAY, IsId, LOAD_AGAIN, sent, THIS_AGE } from './leave-fields';

const TAKE = { message: 'Ask for 1 to 100 people.' };
const YEAR = { message: 'Choose a year from the list.' };
const DAYS = { message: 'Type a number of days, such as 2 or -0.5.' };
const REASON = { message: 'Write why.' };
const MOST_DAYS = 365;

export class ListBalancesDto {
  @ApiPropertyOptional({ description: 'Only people whose home shop this is today; "none": people without a shop' })
  @ValidateIf((_, value: unknown) => value !== undefined && value !== NO_SHOP)
  @IsUUID(undefined, { message: 'Choose a shop from the list, or "none".' })
  shopId?: string;

  @ApiPropertyOptional({ maxLength: 100, description: 'Matches name or employee number' })
  @TidyText()
  @IsOptional()
  @IsString({ message: 'Type a name or a number.' })
  @MaxLength(100, { message: 'Type at most 100 letters.' })
  search?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'meta.nextCursor of the page before' })
  @IsOptional()
  @IsUUID(undefined, { message: 'Load the list again.' })
  cursor?: string;

  @ApiPropertyOptional({ type: 'integer', minimum: 1, maximum: 100, default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt(TAKE)
  @Min(1, TAKE)
  @Max(100, TAKE)
  take?: number;
}

export class PersonLeaveQueryDto {
  @ApiPropertyOptional({ type: 'integer', description: 'One of `years`; without it the leave year of today', example: 2027 })
  @ValidateIf(sent)
  @Type(() => Number)
  @IsInt(YEAR)
  year?: number;
}

/** A plus gives days, a minus takes them away. */
export class LeaveDaysDto {
  @ApiProperty({ format: 'uuid', description: 'Made once for each entry, so sending it twice adds it once' })
  @IsId(LOAD_AGAIN)
  key!: string;

  @ApiProperty({ format: 'uuid' })
  @IsId({ message: 'Choose a leave type from the list.' })
  typeId!: string;

  @ApiProperty({ minimum: -MOST_DAYS, maximum: MOST_DAYS, description: 'Not 0, with at most two decimals', example: -0.5 })
  @ValidateBy({ name: 'daysToAdd', validator: { validate: (days: unknown) => typeof days === 'number' && days !== 0 && Math.abs(days) <= MOST_DAYS && isInHundredths(days) } }, DAYS)
  days!: number;

  @ApiProperty({ format: 'date', description: 'From the first of last month, and not before leave starts here, to today', example: '2027-01-15' })
  @IsCalendarDay(DAY)
  @Matches(THIS_AGE, DAY)
  day!: string;

  @ApiPropertyOptional({ format: 'date', description: 'Only for an added day off that is owed: until when it must be given. Without it the last day of the second month after' })
  @ValidateIf(sent)
  @IsCalendarDay(DAY)
  @Matches(THIS_AGE, DAY)
  giveBy?: string;

  @ApiProperty({ maxLength: 500, example: 'Worked on Pongal' })
  @TidyText()
  @IsString(REASON)
  @IsNotEmpty(REASON)
  @MaxLength(500, { message: 'The reason can have at most 500 letters.' })
  reason!: string;
}

export class BalanceDto implements Balance {
  @ApiProperty({ format: 'uuid' })
  typeId!: string;

  @ApiProperty({ example: 'Casual leave' })
  name!: string;

  @ApiProperty({ example: 'Casual' })
  shortName!: string;

  @ApiProperty({ enum: HrLeaveKind })
  kind!: HrLeaveKind;

  @ApiProperty({ type: Number, nullable: true, description: 'With leave that lies ahead in this leave year taken off; null: days of this kind are not counted', example: 7.5 })
  left!: number | null;

  @ApiProperty({ example: 12 })
  creditedThisYear!: number;

  @ApiProperty({ example: 4.5 })
  takenThisYear!: number;

  @ApiProperty({ description: 'Everything after today', example: 0 })
  comingLeave!: number;

  @ApiProperty({ type: Number, nullable: true, description: 'Counted, but not confirmed yet; null in the first leave year', example: null })
  fromLastYear!: number | null;

  @ApiProperty()
  halfDays!: boolean;

  @ApiProperty({ description: 'Whether the person can ask for it' })
  ask!: boolean;
}

export class BalanceRowDto extends PersonDto {
  @ApiProperty({ type: [BalanceDto], description: 'What is for them, and any other type with days left or with something in this leave year' })
  balances!: BalanceDto[];

  @ApiProperty({ description: 'The waiting time then counts as over' })
  noJoiningDay!: boolean;

  @ApiProperty({ description: 'Days off that are owed and should have been given by now', example: 0 })
  lateDays!: number;
}

class LeaveYearDto {
  @ApiProperty({ type: 'integer', example: 2027 })
  year!: number;

  @ApiProperty({ format: 'date', example: '2027-01-01' })
  from!: string;

  @ApiProperty({ format: 'date', example: '2027-12-31' })
  to!: string;
}

class OpeningOfTypeDto {
  @ApiProperty({ format: 'uuid' })
  typeId!: string;

  @ApiProperty({ type: Number, nullable: true, description: 'Null: not entered yet' })
  days!: number | null;
}

class PersonOpeningDto {
  @ApiProperty({ format: 'date', description: 'The first day of leave', example: '2027-01-01' })
  day!: string;

  @ApiProperty({ type: [OpeningOfTypeDto] })
  days!: OpeningOfTypeDto[];
}

class TypeOfLineDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  shortName!: string;
}

export class LeaveLineDto {
  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'Null: counted, and not written down yet' })
  id!: string | null;

  @ApiProperty({ type: TypeOfLineDto })
  type!: TypeOfLineDto;

  @ApiProperty({ format: 'date' })
  day!: string;

  @ApiProperty({ example: -0.5 })
  days!: number;

  @ApiProperty({ enum: HrLeaveLineKind })
  kind!: HrLeaveLineKind;

  @ApiProperty({ type: String, nullable: true })
  reason!: string | null;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  giveBy!: string | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'The leave that took these days, or gave them back' })
  requestId!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'Who entered it; null: the server' })
  by!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  at!: string | null;

  @ApiProperty({ description: 'The balance of the type after this line', example: 11.5 })
  after!: number;
}

class MisplacedDto {
  @ApiProperty({ format: 'uuid' })
  typeId!: string;

  @ApiProperty({ example: 'The 12 days of 1 January 2027 do not fit the joining day any more. Take them off here.' })
  text!: string;
}

export class PersonLeaveDto extends BalanceRowDto {
  @ApiProperty({ description: 'False for the own record of somebody who is not the Owner, for an API key and for support access' })
  canChange!: boolean;

  @ApiProperty({ type: [Number], description: 'The leave years to choose from, newest first', example: [2028, 2027] })
  years!: number[];

  @ApiProperty({ type: LeaveYearDto, description: 'The one of `lines`' })
  year!: LeaveYearDto;

  @ApiProperty({ type: PersonOpeningDto, nullable: true, description: 'Null: did not work here on the first day of leave' })
  opening!: PersonOpeningDto | null;

  @ApiProperty({ type: [LeaveLineDto], description: 'Oldest first' })
  lines!: LeaveLineDto[];

  @ApiProperty({ type: [MisplacedDto], description: 'What to put right by hand after the joining day was corrected' })
  misplaced!: MisplacedDto[];
}

class BalancesPageDto {
  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'Send it as cursor for the next page; null on the last one' })
  nextCursor!: string | null;

  @ApiProperty({ type: 'integer', example: 50 })
  limit!: number;

  @ApiProperty()
  hasMore!: boolean;
}

export class BalancesAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: [BalanceRowDto], description: 'By name' })
  data!: BalanceRowDto[];

  @ApiProperty({ type: BalancesPageDto })
  meta!: BalancesPageDto;
}

export class PersonLeaveAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: PersonLeaveDto })
  data!: PersonLeaveDto;
}
