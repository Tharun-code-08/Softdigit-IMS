import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { HrLeaveKind } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateBy, ValidateNested } from 'class-validator';
import { PersonDto } from '../attendance/attendance.dto';
import { HrSetupAnswer, TidyText } from '../hr-setup/hr-setup.dto';
import { isInHundredths } from './balance';
import { IsId, LOAD_AGAIN } from './leave-fields';
import { WHY_NOT_CONFIRM, type WhyNotConfirm } from './leave-refusals';

/** The end of a leave year. */
const REASON = { message: 'Write why, with at most 500 letters.' };
const DAYS = { message: 'Use days from 0 to 999, with at most two decimals.' };
const MANY = { message: 'Change at most 500 numbers at once.' };

export class LeaveYearParamDto {
  @ApiProperty({ type: 'integer', description: 'The year in which the leave year begins', example: 2026 })
  @Type(() => Number)
  @IsInt(LOAD_AGAIN)
  @Min(2000, LOAD_AGAIN)
  @Max(2999, LOAD_AGAIN)
  year!: number;
}

export class ListLeaveYearDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Only this leave type' })
  @IsOptional()
  @IsId({ message: 'Choose a leave type from the list.' })
  typeId?: string;

  @ApiPropertyOptional({ type: 'integer', description: 'nextCursor of the page before' })
  @IsOptional()
  @Type(() => Number)
  @IsInt(LOAD_AGAIN)
  @Min(0, LOAD_AGAIN)
  cursor?: number;
}

class CarriedOverDto {
  @ApiProperty({ format: 'uuid' })
  @IsId(LOAD_AGAIN)
  employeeId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsId(LOAD_AGAIN)
  typeId!: string;

  @ApiProperty({ minimum: 0, description: 'From `least` to `left` of the line; the rest lapses', example: 3 })
  @ValidateBy({ name: 'daysCarriedOver', validator: { validate: (days: unknown) => typeof days === 'number' && days >= 0 && days <= 999 && isInHundredths(days) } }, DAYS)
  carriedOver!: number;

  @ApiProperty({ maxLength: 500 })
  @TidyText()
  @IsString(REASON)
  @MinLength(1, REASON)
  @MaxLength(500, REASON)
  reason!: string;
}

export class ConfirmLeaveYearDto {
  @ApiProperty({ format: 'uuid', description: 'Made once for each press, so sending it twice confirms once' })
  @IsId(LOAD_AGAIN)
  key!: string;

  @ApiProperty({ description: '`checked` of the page that was looked at' })
  @IsString(LOAD_AGAIN)
  @Matches(/^[0-9a-f]{64}$/, LOAD_AGAIN)
  checked!: string;

  @ApiProperty({ type: [CarriedOverDto], description: 'Only where HR wants another number than the page shows' })
  @IsArray(LOAD_AGAIN)
  @ArrayMaxSize(500, MANY)
  @ArrayUnique(({ employeeId, typeId }: CarriedOverDto) => `${employeeId} ${typeId}`, LOAD_AGAIN)
  @ValidateNested({ each: true })
  @Type(() => CarriedOverDto)
  changes!: CarriedOverDto[];
}

class WhyNotConfirmDto {
  @ApiProperty({ enum: WHY_NOT_CONFIRM })
  code!: WhyNotConfirm;

  @ApiProperty()
  text!: string;
}

export class LeaveYearDto {
  @ApiProperty({ type: 'integer', example: 2026 })
  year!: number;

  @ApiProperty({ format: 'date' })
  from!: string;

  @ApiProperty({ format: 'date' })
  to!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'The last yes; null: nobody has confirmed it yet' })
  confirmedAt!: string | null;

  @ApiProperty({ type: String, nullable: true })
  confirmedBy!: string | null;

  @ApiProperty({ type: 'integer', description: 'Lines that nobody has confirmed: all of them before the first yes, and later what has changed since' })
  open!: number;

  @ApiProperty({ type: WhyNotConfirmDto, nullable: true, description: 'Null: it can be confirmed now' })
  whyNot!: WhyNotConfirmDto | null;
}

export class LeaveYearsDto {
  @ApiProperty({ type: [LeaveYearDto], description: 'Every leave year that is over, the newest first' })
  years!: LeaveYearDto[];

  @ApiProperty({ format: 'date', description: 'The last day of the leave year that goes on now' })
  nextEnd!: string;
}

class EndingTypeDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ enum: HrLeaveKind })
  kind!: HrLeaveKind;
}

export class EndingDto {
  @ApiProperty({ type: PersonDto })
  person!: Pick<PersonDto, 'employeeId' | 'name' | 'employeeCode'>;

  @ApiProperty({ type: EndingTypeDto })
  type!: EndingTypeDto;

  @ApiProperty({ description: 'On the last day of the year, below 0 when more was taken than there was' })
  left!: number;

  @ApiProperty({ description: 'Goes into the next year' })
  carriedOver!: number;

  @ApiProperty()
  lapses!: number;

  @ApiProperty({ description: 'The fewest days that HR can let come over. The most is `left`' })
  least!: number;

  @ApiProperty({ description: 'Whether HR can choose another number. Not on the own record, which is for the Owner, and not for days that never lapse' })
  canChange!: boolean;

  @ApiProperty({ description: 'Nobody has confirmed this number yet' })
  isOpen!: boolean;

  @ApiProperty({ description: 'Of earned leave: days that were asked for in this year and rejected. HR can let more come over for them' })
  rejectedDays!: number;
}

export class LeaveYearPageDto extends LeaveYearDto {
  @ApiProperty({ description: 'Send it back with the yes, so nobody confirms numbers that they did not see' })
  checked!: string;

  @ApiProperty({ type: [EndingTypeDto], description: 'The types that have a line, for the filter' })
  types!: EndingTypeDto[];

  @ApiProperty({ type: [EndingDto] })
  lines!: EndingDto[];

  @ApiProperty({ type: 'integer', nullable: true })
  nextCursor!: number | null;
}

export class LeaveYearsAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: LeaveYearsDto })
  data!: LeaveYearsDto;
}
export class LeaveYearPageAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: LeaveYearPageDto })
  data!: LeaveYearPageDto;
}
export class LeaveYearAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: LeaveYearDto })
  data!: LeaveYearDto;
}
