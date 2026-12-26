import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { HrPayInputKind, HrPfMissedPayer } from '@prisma/client';
import { IsEnum, IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength, ValidateIf, type ValidationArguments } from 'class-validator';
import { HrSetupAnswer, TidyText } from '../../hr-setup/hr-setup.dto';
import { isNumberKind, NUMBER_KINDS, type NumberKind } from './typed-inputs';

export const A_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export const MONTH = { message: 'Choose a month like 2027-01.' };
const REASON = { message: 'Write why.' };
const AGAIN = { message: 'Load the page again.' };
const CONSENT = { message: "Type the reference of the inspector's written consent. Without it the company pays this share." };
const isMissedPf = ({ kind }: NewPayInputDto) => kind === 'PF_MISSED';
const hasAmount = ({ kind }: NewPayInputDto) => !isNumberKind(kind) && kind !== 'PF_MISSED' && kind !== 'HOLD';
const isPart = ({ kind }: NewPayInputDto) => kind === 'EARNING' || kind === 'DEDUCTION';
/** What another kind has is not looked at. */
const OnlyWith = (belongs: (body: NewPayInputDto) => boolean) => ValidateIf((body: NewPayInputDto) => belongs(body));

export class PayInputsQuery {
  @ApiProperty({ description: 'From the first month of the new payroll to 12 months after this one', example: '2027-01' })
  @Matches(A_MONTH, MONTH)
  month!: string;

  @ApiPropertyOptional({ enum: ['true'], description: "The people of the Owner's own run in place of those of the run of HR. For the Owner alone" })
  @IsOptional()
  @IsIn(['true'], { message: 'Choose true, or leave it out.' })
  ownerOnly?: 'true';
}

export class NewPayInputDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID(undefined, { message: 'Choose a person from the list.' })
  employeeId!: string;

  @ApiProperty({ example: '2027-01' })
  @Matches(A_MONTH, MONTH)
  month!: string;

  @ApiProperty({ enum: HrPayInputKind, description: 'HOLD: the salary of the month is worked out as usual, and waits until somebody releases it. It has neither an amount nor a number' })
  @IsEnum(HrPayInputKind, { message: 'Choose from the list.' })
  kind!: HrPayInputKind;

  @ApiPropertyOptional({ format: 'uuid', description: 'The pay part. With EARNING and DEDUCTION' })
  @OnlyWith(isPart)
  @IsUUID(undefined, { message: ({ object }: ValidationArguments) => ((object as NewPayInputDto).kind === 'DEDUCTION' ? 'Choose a deduction from the list.' : 'Choose an earning from the list.') })
  componentId?: string;

  @ApiPropertyOptional({ description: 'Rupees above 0, with at most 9 digits before the point, as a text. With EARNING, DEDUCTION, ARREARS_BY_HAND, INCOME_TAX and COURT_ORDER', example: '5000.50' })
  @OnlyWith(hasAmount)
  @Matches(/^(?=.*[1-9])\d{1,9}(\.\d{1,2})?$/, { message: 'Type an amount above 0, such as 5000 or 5000.50.' })
  amount?: string;

  @ApiPropertyOptional({ description: 'Days in halves, holidays whole, hours with at most two decimals, as a text. With the kinds that are days or hours', example: '1.5' })
  @OnlyWith(({ kind }) => isNumberKind(kind))
  @NumberText()
  number?: string;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true, description: 'With a number: the id of the one that the page showed, which this one replaces. Null: it showed none' })
  @OnlyWith(({ kind, replaces }) => isNumberKind(kind) && replaces !== null)
  @IsUUID(undefined, AGAIN)
  replaces?: string | null;

  @ApiPropertyOptional({ description: 'The finished month whose PF is missing, one of the 12 before. This and the next two with PF_MISSED', example: '2027-01' })
  @OnlyWith(isMissedPf)
  @Matches(A_MONTH, MONTH)
  missedMonth?: string;

  @ApiPropertyOptional({ enum: HrPfMissedPayer, description: 'Who pays the share of the employee' })
  @OnlyWith(isMissedPf)
  @IsEnum(HrPfMissedPayer, { message: 'Say who pays the share of the employee.' })
  paidBy?: HrPfMissedPayer;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 200, description: "The reference of the inspector's written consent when the employee pays, otherwise null" })
  @OnlyWith((body) => isMissedPf(body) && body.paidBy === 'EMPLOYEE')
  @TidyText()
  @IsString(CONSENT)
  @IsNotEmpty(CONSENT)
  @MaxLength(200, { message: ({ value }: ValidationArguments) => (typeof value === 'string' ? 'The reference can have at most 200 letters.' : CONSENT.message) })
  consentReference?: string | null;

  @ApiProperty({ maxLength: 500 })
  @TidyText()
  @IsString(REASON)
  @IsNotEmpty(REASON)
  @MaxLength(500, { message: ({ value }: ValidationArguments) => (typeof value === 'string' ? 'The reason can have at most 500 letters.' : REASON.message) })
  reason!: string;

  @ApiProperty({ format: 'uuid', description: 'Made once by the page. The same request again adds nothing' })
  @IsUUID(undefined, AGAIN)
  key!: string;
}

/** Each wrong text breaks one of the two, so there is one sentence for it. */
export function NumberText() {
  return applyDecorators(
    Matches(/^\d{1,6}(\.\d+)?$/, { message: 'Type a number such as 1.5.' }),
    Matches(/^(?!\d+\.\d{3,}$)/, { message: 'Use at most two decimals, such as 7.25.' }),
  );
}

class NamedPartDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Festival bonus' })
  name!: string;
}

export class PayInputDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: HrPayInputKind })
  kind!: HrPayInputKind;

  @ApiProperty({ type: NamedPartDto, nullable: true })
  component!: NamedPartDto | null;

  @ApiProperty({ type: String, nullable: true, example: '5000.00' })
  amount!: string | null;

  @ApiProperty({ type: String, nullable: true, example: '1.5' })
  number!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'This and the next two only with PF_MISSED', example: '2027-01' })
  missedMonth!: string | null;

  @ApiProperty({ enum: HrPfMissedPayer, nullable: true })
  paidBy!: HrPfMissedPayer | null;

  @ApiProperty({ type: String, nullable: true })
  consentReference!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'Null: why a salary is held is only for the Owner and HR' })
  reason!: string | null;

  @ApiProperty({ description: 'Who typed it', example: 'Meena Iyer' })
  by!: string;

  @ApiProperty({ format: 'date-time' })
  at!: string;
}

class InputEmployeeDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  employeeCode!: string;
}

class DaysDto {
  @ApiProperty({ format: 'date' })
  from!: string;

  @ApiProperty({ format: 'date', description: 'Included' })
  to!: string;
}

export class MissedPfDto {
  @ApiProperty({ example: '2027-01' })
  month!: string;

  @ApiProperty({ description: 'The share of the employee', example: '2160.00' })
  employee!: string;

  @ApiProperty({ description: 'What the company pays in each case: its PF, pension and insurance', example: '2250.00' })
  company!: string;
}

export class ClosedDaysDto {
  @ApiProperty({ description: 'Days on which the person works here and that are not closed yet' })
  openDays!: number;

  @ApiProperty({ description: 'Working days before attendance began in the shop. HR types the hours and the unpaid days of them' })
  untimedDays!: number;

  @ApiProperty({ description: 'Absent, or on unpaid leave. Half days count 0.5' })
  unpaidDays!: number;

  @ApiProperty({ description: 'All time that is not paid, with permission above the limits, and late and early minutes where the company cuts them' })
  missedMinutes!: number;

  @ApiProperty({ description: 'Worked, without confirmed extra time' })
  normalMinutes!: number;

  @ApiProperty()
  permissionMinutes!: number;

  @ApiProperty()
  extraMinutes!: number;

  @ApiProperty({ description: 'Paid holidays worked for double pay' })
  holidaysWorked!: number;

  @ApiProperty({ description: 'Absent on every working day, so nothing is paid' })
  isAbsent!: boolean;
}

export class MaternityDto {
  @ApiProperty({ enum: ['COMPANY', 'ESI'], nullable: true, description: 'Null: nobody has said it, or more than 12 months ago' })
  paidBy!: 'COMPANY' | 'ESI' | null;

  @ApiProperty({ description: 'Of the person, for POST /payroll/employees/:id/maternity' })
  version!: number;
}

export class InputPersonDto {
  @ApiProperty({ type: InputEmployeeDto })
  employee!: InputEmployeeDto;

  @ApiProperty({ description: 'Whether the person asking may type something here or take it out' })
  mayType!: boolean;

  @ApiProperty({ description: 'On how many days of the month the person belongs to it. 0: only here because something is typed' })
  employedDays!: number;

  @ApiProperty({ enum: NUMBER_KINDS, isArray: true, description: 'The numbers that count for this person' })
  takes!: NumberKind[];

  @ApiProperty({ type: [DaysDto], description: 'When the person is a manager, or travels for work, on only some of the days: those days. Extra hours, holidays worked and free days of them do not count. Otherwise empty' })
  withoutExtras!: DaysDto[];

  @ApiProperty({ type: [PayInputDto], description: 'In the order in which they were typed' })
  inputs!: PayInputDto[];

  @ApiProperty({ type: [MissedPfDto], description: 'The months that can be typed with PF_MISSED, the oldest first: finished, with too little PF, and not typed for this month yet' })
  missedPf!: MissedPfDto[];

  @ApiProperty({ type: ClosedDaysDto, nullable: true, description: 'The days as they were closed. Null while HR types them' })
  closed!: ClosedDaysDto | null;

  @ApiProperty({ type: MaternityDto, nullable: true, description: 'Only for the Owner and HR, and only with maternity leave in a month whose days come from attendance' })
  maternity!: MaternityDto | null;
}

export class PayInputsDto {
  @ApiProperty({ example: '2027-01' })
  month!: string;

  @ApiProperty({ enum: ['TYPED', 'ATTENDANCE'], nullable: true, description: 'Where the days of the month come from. Null: nobody has chosen yet' })
  daysFrom!: 'TYPED' | 'ATTENDANCE' | null;

  @ApiProperty({ type: [InputPersonDto], description: 'By name: who belongs to the month, and whoever has something typed for it' })
  people!: InputPersonDto[];
}

export class PayInputsAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: PayInputsDto })
  data!: PayInputsDto;
}

export class PayInputAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: PayInputDto })
  data!: PayInputDto;
}
