import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { EmploymentType, HrLeaveCredit, HrLeaveJoining, HrLeaveKind } from '@prisma/client';
import { ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsNumber, IsString, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { IsCalendarDay } from '../../common/dto/is-calendar-day.decorator';
import { HrSetupAnswer } from '../hr-setup/hr-setup.dto';
import { SHIFT_VERSION_STATES, type ShiftVersionState } from '../hr-setup/shifts.dto';
import { AsHeader, DAY, FROM_THE_LIST, IsId, LOAD_AGAIN, OpenedVersion, sent } from './leave-fields';
import type { LeaveRules, Least } from './leave-rules';

const NAME = { message: 'Give the leave type a name.' };
const NAME_LENGTH = { message: 'The name can have at most 60 letters.' };
const SHORT_NAME = { message: 'Give it a short name.' };
const SHORT_NAME_LENGTH = { message: 'The short name can have at most 20 letters.' };
const DAYS = { message: 'Type how many days a year, such as 12 or 0.5.' };
const MONTHS = { message: 'Choose 0 to 12 months.' };
const CARRY_OVER = { message: 'Type whole days, 0 to 365, or no limit.' };
const YES_OR_NO = { message: 'Say true or false.' };

/** Every field must be sent. */
class LeaveRulesDto implements LeaveRules {
  @ApiProperty({ enum: HrLeaveCredit, description: 'NONE: no days of its own each year' })
  @IsIn(Object.values(HrLeaveCredit), FROM_THE_LIST)
  credit!: HrLeaveCredit;

  @ApiProperty({ description: 'A year, whole or half; 0 with NONE', example: 12 })
  @IsNumber({}, DAYS)
  days!: number;

  @ApiProperty({ type: 'integer', minimum: 0, maximum: 12, description: 'The waiting time from the joining day on' })
  @IsInt(MONTHS)
  @Min(0, MONTHS)
  @Max(12, MONTHS)
  afterMonths!: number;

  @ApiProperty({ enum: HrLeaveJoining, description: 'Who starts during the leave year: ALL days, or a share for the MONTHS_LEFT' })
  @IsIn(Object.values(HrLeaveJoining), FROM_THE_LIST)
  joining!: HrLeaveJoining;

  @ApiProperty({ type: 'integer', nullable: true, minimum: 0, maximum: 365, description: 'So many days go into the next leave year; null: no limit' })
  @ValidateIf((_, value: unknown) => value !== null)
  @IsInt(CARRY_OVER)
  @Min(0, CARRY_OVER)
  @Max(365, CARRY_OVER)
  carryOver!: number | null;

  @ApiProperty()
  @IsBoolean(YES_OR_NO)
  halfDays!: boolean;

  @ApiProperty({ enum: EmploymentType, isArray: true, description: 'Empty: everybody' })
  @IsArray(FROM_THE_LIST)
  @ArrayUnique(FROM_THE_LIST)
  @IsIn(Object.values(EmploymentType), { each: true, ...FROM_THE_LIST })
  forWhom!: EmploymentType[];

  @ApiProperty({ description: 'HR records it, and nobody asks for it' })
  @IsBoolean(YES_OR_NO)
  onlyHr!: boolean;
}

class NewRulesDto extends LeaveRulesDto {
  @ApiProperty({ format: 'date', description: 'From today to one year ahead. While nobody has a balance also from the first of last month on', example: '2027-01-01' })
  @IsCalendarDay(DAY)
  validFrom!: string;
}

export class SetRulesDto extends NewRulesDto {
  @OpenedVersion()
  version?: number;
}

export class NewLeaveTypeDto extends NewRulesDto {
  @ApiProperty({ format: 'uuid', description: 'Made once for each type that is added, so sending it twice adds it once' })
  @IsId(LOAD_AGAIN)
  key!: string;

  @ApiProperty({ enum: HrLeaveKind })
  @IsIn(Object.values(HrLeaveKind), FROM_THE_LIST)
  kind!: HrLeaveKind;

  @ApiProperty({ maxLength: 60, example: 'Marriage leave' })
  @AsHeader()
  @IsString(NAME)
  @IsNotEmpty(NAME)
  @MaxLength(60, NAME_LENGTH)
  name!: string;

  @ApiProperty({ maxLength: 20, example: 'Marriage' })
  @AsHeader()
  @IsString(SHORT_NAME)
  @IsNotEmpty(SHORT_NAME)
  @MaxLength(20, SHORT_NAME_LENGTH)
  shortName!: string;
}

export class ChangeLeaveTypeDto {
  @ApiPropertyOptional({ maxLength: 60 })
  @AsHeader()
  @ValidateIf(sent)
  @IsString(NAME)
  @IsNotEmpty(NAME)
  @MaxLength(60, NAME_LENGTH)
  name?: string;

  @ApiPropertyOptional({ maxLength: 20 })
  @AsHeader()
  @ValidateIf(sent)
  @IsString(SHORT_NAME)
  @IsNotEmpty(SHORT_NAME)
  @MaxLength(20, SHORT_NAME_LENGTH)
  shortName?: string;

  @ApiPropertyOptional()
  @ValidateIf(sent)
  @IsBoolean(YES_OR_NO)
  archived?: boolean;

  @OpenedVersion()
  version?: number;
}

export class TakeBackRulesDto {
  @OpenedVersion({ inAddress: true })
  version?: number;
}

class LeastDto implements Least {
  @ApiProperty({ example: 12 })
  days!: number;

  @ApiProperty({ type: 'integer', description: 'After at most so many months' })
  afterMonths!: number;

  @ApiProperty({ type: 'integer', description: 'At least so many can be saved up' })
  carryOver!: number;
}

class LeaveRulesAnswerDto extends LeaveRulesDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, format: 'date', nullable: true, description: 'Null: from any day' })
  validFrom!: string | null;

  @ApiProperty({ enum: SHIFT_VERSION_STATES })
  state!: ShiftVersionState;

  @ApiProperty({ enum: ['LATER_THAN_LAW'], isArray: true, description: 'LATER_THAN_LAW: by the month these days can come later than the law gives them' })
  warnings!: 'LATER_THAN_LAW'[];
}

export class LeaveTypeDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: HrLeaveKind })
  kind!: HrLeaveKind;

  @ApiProperty({ example: 'Casual leave' })
  name!: string;

  @ApiProperty({ example: 'Casual' })
  shortName!: string;

  @ApiProperty()
  archived!: boolean;

  @ApiProperty({ type: 'integer', description: 'Goes up with every change' })
  version!: number;

  @ApiProperty({ type: 'integer', description: 'How many people work here today and have it' })
  people!: number;

  @ApiProperty({ type: LeastDto, nullable: true, description: 'What the law gives today; null: it says nothing about this kind' })
  least!: Least | null;

  @ApiProperty({ type: [LeaveRulesAnswerDto], description: 'Newest first' })
  versions!: LeaveRulesAnswerDto[];
}

export class LeaveTypeAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: LeaveTypeDto })
  data!: LeaveTypeDto;
}

export class LeaveTypesAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: [LeaveTypeDto], description: 'Those in use first' })
  data!: LeaveTypeDto[];
}
