import { ApiProperty } from '@nestjs/swagger';
import { HrLeavePart } from '@prisma/client';
import { IsIn } from 'class-validator';
import { HrSetupAnswer } from '../hr-setup/hr-setup.dto';
import { DAY_PLACES, type DayPlace } from './today';
import { TEAM_MARKS, TEAM_RANGES, type TeamMark, type TeamRange } from './team-today';

export class TeamCountsDto {
  @ApiProperty({ type: 'integer', description: 'Everybody with a check-in today, also who came late' })
  in!: number;

  @ApiProperty({ type: 'integer', description: 'Of those in' })
  late!: number;

  @ApiProperty({ type: 'integer', description: 'The shift has started and there is no check-in, or the day is over without one' })
  notIn!: number;

  @ApiProperty({ type: 'integer' })
  onLeave!: number;

  @ApiProperty({ type: 'integer' })
  startsLater!: number;

  @ApiProperty({ type: 'integer', description: 'A day off or a holiday' })
  off!: number;

  @ApiProperty({ type: 'integer', description: 'HR has not set a shift' })
  noShift!: number;

  @ApiProperty({ type: 'integer', description: 'HR enters the day' })
  hrMarks!: number;

  @ApiProperty({ type: 'integer', description: 'They work where attendance has not started' })
  notStarted!: number;
}

export class TeamPersonDto {
  @ApiProperty({ format: 'uuid' })
  employeeId!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ type: String, nullable: true })
  designation!: string | null;

  @ApiProperty({ type: String, enum: DAY_PLACES, nullable: true, description: 'Null where attendance has not started' })
  place!: DayPlace | null;

  @ApiProperty()
  late!: boolean;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'The first check-in that counts' })
  checkIn!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'The last check-out that counts' })
  checkOut!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'The end that counts because there was no check-out' })
  closedAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'When the work starts today, without the half on leave' })
  workFrom!: string | null;

  @ApiProperty({ type: String, enum: HrLeavePart, nullable: true, description: 'How much of today is leave; never the type' })
  leave!: HrLeavePart | null;

  @ApiProperty({ type: [String], enum: TEAM_MARKS })
  marks!: TeamMark[];
}

export class TeamTodayDto {
  @ApiProperty({ format: 'date' })
  date!: string;

  @ApiProperty({ format: 'date-time' })
  serverTime!: string;

  @ApiProperty({ type: 'integer', description: 'Everybody in `people`' })
  size!: number;

  @ApiProperty({ type: TeamCountsDto })
  counts!: TeamCountsDto;

  @ApiProperty({ type: [TeamPersonDto], description: 'Everybody at once, by name' })
  people!: TeamPersonDto[];
}

export class TeamOnTimeQueryDto {
  @ApiProperty({ enum: TEAM_RANGES, description: 'WEEK: the last 7 days. MONTH: 5 weeks from Monday. THREE_MONTHS: 3 months' })
  @IsIn(TEAM_RANGES, { message: 'Choose WEEK, MONTH or THREE_MONTHS.' })
  range!: TeamRange;
}

export class TeamOnTimeBarDto {
  @ApiProperty({ format: 'date', description: 'The first day of the bar' })
  from!: string;

  @ApiProperty({ type: 'integer', nullable: true, description: 'How many people came on time; for a week or a month the average of its working days, without today. Null when nobody had to check in' })
  count!: number | null;
}

export class TeamOnTimeDto {
  @ApiProperty({ enum: TEAM_RANGES })
  range!: TeamRange;

  @ApiProperty({ type: [TeamOnTimeBarDto], description: 'The oldest first' })
  bars!: TeamOnTimeBarDto[];
}

/** The answers as they are sent, inside the usual envelope. */
export class TeamTodayAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: TeamTodayDto })
  data!: TeamTodayDto;
}

export class TeamOnTimeAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: TeamOnTimeDto })
  data!: TeamOnTimeDto;
}
