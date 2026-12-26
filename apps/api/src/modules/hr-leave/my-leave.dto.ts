import { ApiProperty } from '@nestjs/swagger';
import { HrLeavePart, HrRequestStatus, HrRequestStepKind, HrRequestTurn } from '@prisma/client';
import { IsIn, IsNotEmpty, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { IsCalendarDay } from '../../common/dto/is-calendar-day.decorator';
import { HrSetupAnswer, TidyText } from '../hr-setup/hr-setup.dto';
import { BalanceDto } from './leave-balances.dto';
import { DAY, IsId } from './leave-fields';
import { LeaveCountDto, LeaveTypeNameDto } from './leave-requests.dto';
import type { AskCount } from './request-counts';
import type { StepView } from './request-steps';
import { RequestDeciderDto } from './request.dto';

/** What the HR app sends and gets about the leave of the person. */
const THIS_AGE = /^2\d{3}-/;
const REASON = { message: 'Write why, with at most 500 letters.' };

export class LeaveAskDto {
  @ApiProperty({ format: 'uuid', description: 'A type whose balance has `ask`' })
  @IsId({ message: 'Choose a leave type from the list.' })
  typeId!: string;

  @ApiProperty({ format: 'date', example: '2027-01-04' })
  @IsCalendarDay(DAY)
  @Matches(THIS_AGE, DAY)
  from!: string;

  @ApiProperty({ format: 'date', description: 'At most one year ahead, and 190 days in all', example: '2027-01-05' })
  @IsCalendarDay(DAY)
  @Matches(THIS_AGE, DAY)
  to!: string;

  @ApiProperty({ enum: HrLeavePart, description: 'FIRST and SECOND only for a single day' })
  @IsIn(Object.values(HrLeavePart), { message: 'Choose the whole day, the first half or the second half.' })
  part!: HrLeavePart;
}

export class SendLeaveDto extends LeaveAskDto {
  @ApiProperty({ format: 'uuid', description: 'The app makes a new one for every request, and sends the same one when it tries a request again' })
  @IsUUID(undefined, { message: 'Send a key, a UUID made for this request.' })
  key!: string;

  @ApiProperty({ maxLength: 500, description: 'The person who decides reads it' })
  @TidyText()
  @MaxLength(500, REASON)
  @IsNotEmpty(REASON)
  @IsString(REASON)
  reason!: string;

  @ApiProperty({ description: "What the phone's clock said when the person asked, with three digits after the second and its offset or Z. It is only shown, and only when it lies in the last 7 days", example: '2026-12-24T08:58:03.120+05:30' })
  @IsString({ message: 'Send the time of the phone.' })
  phoneTime!: string;
}

class WorkDto {
  @ApiProperty({ example: '15:00' })
  from!: string;

  @ApiProperty({ example: '19:00' })
  to!: string;
}

export class AskCountDto extends LeaveCountDto implements AskCount {
  @ApiProperty({ type: WorkDto, nullable: true, description: "Of half a day: when the person works on the other half, by the clocks of the company. Null for whole days, and without a shift" })
  work!: WorkDto | null;

  @ApiProperty({ description: 'False: the company refuses it because the balance does not cover it, so it cannot be sent' })
  enough!: boolean;

  @ApiProperty({ type: RequestDeciderDto, nullable: true, description: 'Who decides, or has it now. Null: it counts at once (an Owner), or it is decided' })
  decides!: RequestDeciderDto | null;
}

const CANCEL = ['HERE', 'ASK_HR', 'NONE'] as const;
export class MyLeaveDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  typeId!: string;

  @ApiProperty({ type: LeaveTypeNameDto })
  type!: LeaveTypeNameDto;

  @ApiProperty({ format: 'date' })
  from!: string;

  @ApiProperty({ format: 'date' })
  to!: string;

  @ApiProperty({ enum: HrLeavePart })
  part!: HrLeavePart;

  @ApiProperty({ enum: HrRequestStatus })
  status!: HrRequestStatus;

  @ApiProperty({ type: AskCountDto, description: 'WAITING: what it would take now. APPROVED: what it takes. REJECTED and CANCELLED: the days of before, without a balance' })
  count!: AskCountDto;

  @ApiProperty({ type: String, nullable: true, description: 'What the person wrote. Null when HR entered it: the first step has what HR wrote' })
  reason!: string | null;

  @ApiProperty({ type: RequestDeciderDto, nullable: true })
  waitingFor!: RequestDeciderDto | null;

  @ApiProperty({ enum: CANCEL, description: 'HERE: the person can take it back, or cancel it until the day before it starts. ASK_HR: it has started' })
  cancel!: (typeof CANCEL)[number];

  @ApiProperty({ description: 'The month is closed, so HR decides' })
  monthClosed!: boolean;
}

class StepDatesDto {
  @ApiProperty({ format: 'date' })
  from!: string;

  @ApiProperty({ format: 'date' })
  to!: string;

  @ApiProperty({ enum: HrLeavePart })
  part!: HrLeavePart;

  @ApiProperty()
  days!: number;

  @ApiProperty()
  unpaidDays!: number;
}

/** The app leaves out a step whose kind it does not know. */
export class RequestStepDto implements StepView {
  @ApiProperty({ enum: HrRequestStepKind, description: 'COUNTED: the server had it more than a minute after it was sent' })
  kind!: HrRequestStepKind;

  @ApiProperty({ format: 'date-time' })
  at!: string;

  @ApiProperty({ type: String, nullable: true, description: 'Null for the person themself, and for the server' })
  by!: string | null;

  @ApiProperty({ type: String, enum: HrRequestTurn, nullable: true, description: 'As what they did it; of MOVED: who has it from then on' })
  as!: HrRequestTurn | null;

  @ApiProperty({ type: String, nullable: true, description: 'The manager whose turn it was' })
  inPlaceOf!: string | null;

  @ApiProperty({ type: String, nullable: true })
  comment!: string | null;

  @ApiProperty({ type: 'integer', nullable: true, description: 'MOVED: after how many days without an answer. Null when the one who had it could not decide any more' })
  days!: number | null;

  @ApiProperty({ type: StepDatesDto, nullable: true, description: 'What the leave was until then, where that changed' })
  before!: StepDatesDto | null;
}

export class MyLeaveDetailDto extends MyLeaveDto {
  @ApiProperty({ type: [RequestStepDto], description: 'Oldest first' })
  steps!: RequestStepDto[];
}

class MyLeaveYearDto {
  @ApiProperty({ format: 'date' })
  from!: string;

  @ApiProperty({ format: 'date' })
  to!: string;
}

export class MyLeavePageDto {
  @ApiProperty({ type: [BalanceDto] })
  balances!: BalanceDto[];

  @ApiProperty({ type: MyLeaveYearDto })
  leaveYear!: MyLeaveYearDto;

  @ApiProperty({ format: 'date', description: 'The first day for which the person can ask for leave now, also when it is still to come. A later day can still be refused, such as a day off', example: '2026-12-17' })
  firstDay!: string;

  @ApiProperty({ type: [MyLeaveDto], description: 'Of the last 12 months and all to come, the latest first' })
  requests!: MyLeaveDto[];
}

/** The answers as they are sent, inside the usual envelope. */
export class MyLeavePageAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: MyLeavePageDto })
  data!: MyLeavePageDto;
}

export class AskCountAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: AskCountDto })
  data!: AskCountDto;
}

export class MyLeaveAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: MyLeaveDto })
  data!: MyLeaveDto;
}

export class MyLeaveDetailAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: MyLeaveDetailDto })
  data!: MyLeaveDetailDto;
}
