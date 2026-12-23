import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsNotEmpty, IsString, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { IsCalendarDay } from '../../common/dto/is-calendar-day.decorator';
import { HrSetupAnswer, TidyText } from './hr-setup.dto';
import { SHIFT_WARNINGS, type ShiftWarning } from './shift-times';

const filled = (_: unknown, value: unknown) => value !== null;
const sent = (_: unknown, value: unknown) => value !== undefined;
const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/;
const TIME = { message: 'Use a time like 09:30.' };
const NAME = { message: 'Give the shift a name.' };
const NAME_LENGTH = { message: 'The name can have at most 60 letters.' };
const GRACE = { message: 'The grace must be a whole number from 0 to 120 minutes.' };

export const SHIFT_VERSION_STATES = ['PAST', 'CURRENT', 'COMING'] as const;
export type ShiftVersionState = (typeof SHIFT_VERSION_STATES)[number];

/** Every field must be sent; null means no rest. */
class ShiftTimesDto {
  @ApiProperty({ description: "HH:MM in the company's time zone", example: '09:00' })
  @Matches(HH_MM, TIME)
  starts!: string;

  @ApiProperty({ description: 'Before the start: on the next day', example: '18:00' })
  @Matches(HH_MM, TIME)
  ends!: string;

  @ApiProperty({ type: String, nullable: true, description: 'With restTo, or both null', example: '13:00' })
  @ValidateIf(filled)
  @Matches(HH_MM, TIME)
  restFrom!: string | null;

  @ApiProperty({ type: String, nullable: true, example: '14:00' })
  @ValidateIf(filled)
  @Matches(HH_MM, TIME)
  restTo!: string | null;

  @ApiProperty({ type: 'integer', minimum: 0, maximum: 120, example: 10 })
  @IsInt(GRACE)
  @Min(0, GRACE)
  @Max(120, GRACE)
  graceMinutes!: number;
}

export class NewShiftDto extends ShiftTimesDto {
  @ApiProperty({ maxLength: 60, example: 'Morning' })
  @TidyText()
  @IsString(NAME)
  @IsNotEmpty(NAME)
  @MaxLength(60, NAME_LENGTH)
  name!: string;
}

export class ChangeShiftDto {
  @ApiPropertyOptional({ maxLength: 60, example: 'Morning' })
  @TidyText()
  @ValidateIf(sent)
  @IsString(NAME)
  @IsNotEmpty(NAME)
  @MaxLength(60, NAME_LENGTH)
  name?: string;

  @ApiPropertyOptional()
  @ValidateIf(sent)
  @IsBoolean({ message: 'Say true or false.' })
  archived?: boolean;
}

export class NewShiftVersionDto extends ShiftTimesDto {
  @ApiProperty({ format: 'date', description: 'The first day with these times: today or later', example: '2027-01-05' })
  @IsCalendarDay({ message: 'Use a day like 2027-01-05.' })
  validFrom!: string;
}

export class ShiftVersionDto extends ShiftTimesDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, format: 'date', nullable: true, description: 'Null: from any day (the first version)' })
  validFrom!: string | null;

  @ApiProperty({ enum: SHIFT_VERSION_STATES })
  state!: ShiftVersionState;

  @ApiProperty({ description: 'Ends on the next day' })
  overnight!: boolean;

  @ApiProperty({ type: 'integer', description: 'Without the rest', example: 480 })
  workMinutes!: number;

  @ApiProperty({ enum: SHIFT_WARNINGS, isArray: true, description: 'Limits of Tamil Nadu that the times go over; nothing is refused for them' })
  warnings!: ShiftWarning[];
}

export class ShiftDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Morning' })
  name!: string;

  @ApiProperty()
  archived!: boolean;

  @ApiProperty({ type: [ShiftVersionDto], description: 'Newest first; exactly one is CURRENT' })
  versions!: ShiftVersionDto[];
}

export class ShiftAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: ShiftDto })
  data!: ShiftDto;
}

export class ShiftsAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: [ShiftDto] })
  data!: ShiftDto[];
}
