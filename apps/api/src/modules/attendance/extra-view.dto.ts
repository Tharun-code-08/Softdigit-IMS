import { ApiProperty } from '@nestjs/swagger';
import type { DayExtra } from './extra-day';
import { EXTRA_PARTS, EXTRA_WARNINGS, type ExtraTime, type ExtraWarning } from './extra-time';
import { CHOICE_MAKERS, CHOICE_PROBLEMS, HOLIDAY_CHOICES, type HolidayWork } from './holiday-work';

/** How extra time and work on a holiday are told: in their list, in Approvals and with one day. */
class ConfirmedTimeDto {
  @ApiProperty({ type: 'integer' })
  minutes!: number;

  @ApiProperty({ type: String, nullable: true })
  reason!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'The name of the person who confirmed' })
  by!: string | null;

  @ApiProperty({ format: 'date-time' })
  at!: string;
}

export class ExtraTimeDto implements ExtraTime {
  @ApiProperty({ format: 'date', example: '2027-01-16' })
  date!: string;

  @ApiProperty({ enum: EXTRA_PARTS, description: 'DAY: above 8 hours on the day. WEEK: above 48 hours from Sunday to Saturday, on the Saturday' })
  part!: ExtraTime['part'];

  @ApiProperty({ type: 'integer', description: 'Minutes, more than 0' })
  found!: number;

  @ApiProperty({ type: ConfirmedTimeDto, nullable: true, description: 'Null when nobody confirmed it, or once other minutes are found' })
  confirmed!: ConfirmedTimeDto | null;

  @ApiProperty({ description: 'Nothing is confirmed, and the day can still be changed' })
  waits!: boolean;

  @ApiProperty({ type: 'integer', description: 'Worked in the week of the day, up to today' })
  weekMinutes!: number;

  @ApiProperty({ enum: EXTRA_WARNINGS, isArray: true, description: 'They stop nothing. DAY_TOO_LONG: over 10.5 hours. WEEK_TOO_LONG: over 57 hours. UNDER_18: on that day' })
  warnings!: ExtraWarning[];
}

class HolidayChoiceDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: HOLIDAY_CHOICES })
  choice!: (typeof HOLIDAY_CHOICES)[number];

  @ApiProperty({ type: String, format: 'date', nullable: true, description: 'With OTHER_DAY' })
  otherDay!: string | null;

  @ApiProperty({ enum: CHOICE_MAKERS, description: 'NONE_MADE: the person did not choose, so it is double pay' })
  madeBy!: (typeof CHOICE_MAKERS)[number];

  @ApiProperty({ type: String, nullable: true, description: 'The name of the person who entered it' })
  by!: string | null;

  @ApiProperty({ format: 'date-time' })
  at!: string;
}

export class HolidayWorkDto implements HolidayWork {
  @ApiProperty({ format: 'date', example: '2027-01-14' })
  date!: string;

  @ApiProperty({ type: String, nullable: true, description: 'Null when the day is no holiday any more and a choice still stands', example: 'Pongal' })
  holiday!: string | null;

  @ApiProperty({ type: 'integer' })
  workedMinutes!: number;

  @ApiProperty({ description: 'Something is chosen for this work. When false, nobody has to choose again once a choice is taken back' })
  counts!: boolean;

  @ApiProperty({ type: HolidayChoiceDto, nullable: true })
  choice!: HolidayChoiceDto | null;

  @ApiProperty({ type: String, enum: CHOICE_PROBLEMS, nullable: true, description: 'Why a choice that stands waits again. NO_WORK: nobody worked on a holiday any more. OTHER_DAY: the other day was worked, or is no day off in exchange any more, such as after a holiday was added' })
  problem!: HolidayWork['problem'];

  @ApiProperty({ description: 'There is no choice, or a problem, and the day can still be changed' })
  waits!: boolean;

  @ApiProperty({ type: [String], format: 'date', description: 'The days that can be chosen now; none while a choice stands' })
  otherDays!: string[];
}

class ExtraWeekDto {
  @ApiProperty({ format: 'date', description: 'A Sunday', example: '2027-01-10' })
  from!: string;

  @ApiProperty({ format: 'date', example: '2027-01-16' })
  to!: string;

  @ApiProperty({ type: 'integer', description: 'Up to today' })
  workedMinutes!: number;
}

export class DayExtraDto implements DayExtra {
  @ApiProperty({ description: 'False for the own record of somebody who is not the Owner, and for a day before the first day of last month' })
  canDecide!: boolean;

  @ApiProperty({ description: 'The rules on extra time are not for this person on this day' })
  exempt!: boolean;

  @ApiProperty({ type: ExtraWeekDto })
  week!: ExtraWeekDto;

  @ApiProperty({ type: [ExtraTimeDto], description: 'At most two: of the day, and on a Saturday of the week' })
  times!: ExtraTimeDto[];

  @ApiProperty({ type: HolidayWorkDto, nullable: true })
  holidayWork!: HolidayWorkDto | null;
}
