import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { HrLeavePart, HrRequestStatus } from '@prisma/client';
import { IsOptional, Matches } from 'class-validator';
import { HrSetupAnswer } from '../hr-setup/hr-setup.dto';
import { ROSTER_DAY_KINDS, type RosterDayKind } from '../hr-setup/roster-day';
import type { DayState } from './day-result';
import { DAY_STATES } from './punches.dto';
import type { MemberDay } from './team-member';
import type { ToldResult } from './team-today';
import { TeamPersonDto } from './team-today.dto';

const RESULTS = ['PRESENT', 'ABSENT', 'LEAVE', 'NOT_AT_WORK', 'OFF', 'HOLIDAY'] as const satisfies readonly ToldResult[];

export class TeamMemberQueryDto {
  @ApiPropertyOptional({ description: 'YYYY-MM; this month without it. None that is still to come', example: '2026-12' })
  @IsOptional()
  @Matches(/^2\d{3}-(0[1-9]|1[0-2])$/, { message: 'Use a month like 2026-12.' })
  month?: string;
}

class TeamMemberPersonDto {
  @ApiProperty({ format: 'uuid' })
  employeeId!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ type: String, nullable: true })
  designation!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'The name of their home shop today' })
  shop!: string | null;
}

class TeamMemberDayDto implements MemberDay {
  @ApiProperty({ format: 'date' })
  date!: string;

  @ApiProperty({ enum: DAY_STATES })
  state!: DayState;

  @ApiProperty({ type: String, enum: RESULTS, nullable: true, description: 'Null while open. LEAVE only with approved leave; whether it is paid is not told. NOT_AT_WORK: HR has set that this half was not worked' })
  first!: ToldResult | null;

  @ApiProperty({ type: String, enum: RESULTS, nullable: true })
  second!: ToldResult | null;

  @ApiProperty({ type: String, enum: HrLeavePart, nullable: true, description: 'Only while the day has no result, also on a day still to come: how much of it is approved leave' })
  leave!: HrLeavePart | null;

  @ApiProperty()
  late!: boolean;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'The first check-in that counts' })
  checkIn!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'The last check-out that counts' })
  checkOut!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'What is worked of the shift, without the half on leave. Null without a shift, and when the whole day is leave' })
  workFrom!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  workTo!: string | null;

  @ApiProperty({ enum: ROSTER_DAY_KINDS })
  kind!: RosterDayKind;

  @ApiProperty({ type: String, nullable: true, description: 'The name of the holiday' })
  holiday!: string | null;

  @ApiProperty({ description: 'There was no check-out, and the server ended the day' })
  closedAutomatically!: boolean;

  @ApiProperty({ description: 'The month is closed, and this is the day as it was then' })
  closed!: boolean;
}

const APPROVAL = { type: String, format: 'uuid', nullable: true, description: 'When the caller can decide it now: GET /hr/team/requests/:id' } as const;

export class TeamMemberLeaveRequestDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'date' })
  from!: string;

  @ApiProperty({ format: 'date' })
  to!: string;

  @ApiProperty({ enum: HrLeavePart, description: 'FIRST and SECOND: half of the one day' })
  part!: HrLeavePart;

  @ApiProperty({ example: 2, description: 'Days that the leave takes, without days off and holidays' })
  days!: number;

  @ApiProperty({ enum: HrRequestStatus })
  status!: HrRequestStatus;

  @ApiProperty(APPROVAL)
  approvalId!: string | null;
}

export class TeamMemberLeaveDto {
  @ApiProperty({ type: [TeamMemberLeaveRequestDto], description: 'What waits, what is to come, and what ended in the last 12 months; the latest first' })
  requests!: TeamMemberLeaveRequestDto[];
}

export class TeamMemberPermissionRequestDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'date' })
  date!: string;

  @ApiProperty({ description: 'By the clocks of the company', example: '16:00' })
  from!: string;

  @ApiProperty({ example: '18:00' })
  to!: string;

  @ApiProperty({ type: 'integer', description: 'Without the rest' })
  minutes!: number;

  @ApiProperty({ enum: HrRequestStatus })
  status!: HrRequestStatus;

  @ApiProperty(APPROVAL)
  approvalId!: string | null;
}

export class TeamMemberPermissionDto {
  @ApiProperty({ description: 'The month of `used` and `limit`: always the one of today', example: '2026-12' })
  month!: string;

  @ApiProperty({ type: 'integer', description: 'Approved ones of the month, and never more than `limit`' })
  used!: number;

  @ApiProperty({ type: 'integer', example: 2, description: 'How many the company allows in a month' })
  limit!: number;

  @ApiProperty({ type: [TeamMemberPermissionRequestDto], description: 'What waits, and what is from the first of this month on; the latest first. Half a day of leave that stands for one is with the leave' })
  requests!: TeamMemberPermissionRequestDto[];
}

export class TeamMemberDto {
  @ApiProperty({ format: 'date', description: 'Today' })
  date!: string;

  @ApiProperty({ format: 'date-time' })
  serverTime!: string;

  @ApiProperty({ type: TeamMemberPersonDto })
  person!: TeamMemberPersonDto;

  @ApiProperty({ type: TeamPersonDto, description: 'Their line in GET /hr/team/today, whatever month is asked for' })
  today!: TeamPersonDto;

  @ApiProperty({ description: 'The month of `days`', example: '2026-12' })
  month!: string;

  @ApiProperty({ type: [TeamMemberDayDto], description: 'Every day of the month, also those to come, without days before the first and after the last working day' })
  days!: TeamMemberDayDto[];

  @ApiProperty({ type: TeamMemberLeaveDto, nullable: true, description: 'Null while leave is switched off. Never the type, the reason, a balance, or whether it is paid' })
  leave!: TeamMemberLeaveDto | null;

  @ApiProperty({ type: TeamMemberPermissionDto, nullable: true, description: 'Null while permission is switched off. Never the reason, or what of it is unpaid' })
  permission!: TeamMemberPermissionDto | null;
}

/** The answer as it is sent, inside the usual envelope. */
export class TeamMemberAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: TeamMemberDto })
  data!: TeamMemberDto;
}
