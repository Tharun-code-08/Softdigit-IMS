import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { HrOwedKind, HrPaidBackHow } from '@prisma/client';
import { ArrayMaxSize, ArrayUnique, IsArray, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength, Min, ValidateIf, type ValidationArguments } from 'class-validator';
import { IsCalendarDay } from '../../../common/dto/is-calendar-day.decorator';
import { HrSetupAnswer, TidyText } from '../../hr-setup/hr-setup.dto';
import { A_MONTH, MONTH } from '../month/pay-inputs.dto';

const AGAIN = { message: 'Load the page again.' };
const DAY = { message: 'Use a day like 2027-01-20.' };
const PERSON = { message: 'Choose a person from the list.' };
const WHY = { message: 'Write why.' };
const PAID_BACK = [HrPaidBackHow.CASH, HrPaidBackHow.BANK, HrPaidBackHow.UPI, HrPaidBackHow.CHEQUE] as const;
const CLOSINGS = [HrPaidBackHow.GIVEN_UP, HrPaidBackHow.MISTAKE] as const;

const AnAmount = () => Matches(/^(?=.*[1-9])\d{1,9}(\.\d{1,2})?$/, { message: 'Type an amount above 0, such as 5000 or 5000.50.' });
const Reason = () => applyDecorators(
  TidyText(), IsString(WHY), IsNotEmpty(WHY), MaxLength(500, { message: ({ value }: ValidationArguments) => (typeof value === 'string' ? 'The reason can have at most 500 letters.' : WHY.message) }),
);

export class OwedQuery {
  @ApiPropertyOptional({ enum: ['open', 'all'], description: 'Without it only what is still open' })
  @IsOptional()
  @IsIn(['open', 'all'], { message: 'Ask for "open" or "all".' })
  show?: 'open' | 'all';

  @ApiPropertyOptional({ format: 'uuid', description: 'Only what this person owes' })
  @IsOptional()
  @IsUUID(undefined, PERSON)
  employeeId?: string;
}

export class LimitsQuery {
  @ApiProperty({ format: 'uuid' })
  @IsUUID(undefined, PERSON)
  employeeId!: string;

  @ApiProperty({ format: 'date', description: 'The day on which the advance is given: the first cut comes after it', example: '2027-01-20' })
  @IsCalendarDay({ ...DAY, minYear: 2000 })
  givenOn!: string;
}

class WithKey {
  @ApiProperty({ format: 'uuid', description: 'Made once by the page. The same request again adds nothing' })
  @IsUUID(undefined, AGAIN)
  key!: string;
}

class WithAccount extends WithKey {
  @ApiPropertyOptional({ format: 'uuid', description: 'The bank or cash account of the books that the money left or came to. Needed for a day on which the books are in use' })
  @IsOptional()
  @IsUUID(undefined, { message: 'Choose an account from the list.' })
  booksAccountId?: string;
}

export class GiveAdvanceDto extends WithAccount {
  @ApiProperty({ format: 'uuid' })
  @IsUUID(undefined, PERSON)
  employeeId!: string;

  @ApiProperty({ description: 'Rupees above 0, as a text. For one from before the new payroll what is still open of it', example: '12000.00' })
  @AnAmount()
  amount!: string;

  @ApiProperty({ format: 'date', example: '2027-01-20' })
  @IsCalendarDay({ ...DAY, minYear: 2000 })
  givenOn!: string;

  @ApiProperty({ description: 'What each month takes at the most', example: '2000.00' })
  @AnAmount()
  monthlyCut!: string;

  @ApiProperty({ description: 'One of the months that the limits name', example: '2027-01' })
  @Matches(A_MONTH, MONTH)
  firstCut!: string;

  @ApiProperty({ maxLength: 500 })
  @Reason()
  reason!: string;
}

export class ChangeAdvanceDto {
  @ApiProperty({ example: '2500.00' })
  @AnAmount()
  monthlyCut!: string;

  @ApiProperty({ type: [String], description: 'Every month in which nothing is taken. One that is paid already stays as it is', example: ['2027-03'] })
  @IsArray({ message: 'Choose months from the list.' })
  @ArrayMaxSize(60, { message: 'Choose months from the list.' })
  @ArrayUnique({ message: 'Choose each month once.' })
  @Matches(A_MONTH, { ...MONTH, each: true })
  skipped!: string[];

  @ApiProperty({ maxLength: 500 })
  @Reason()
  reason!: string;

  @ApiProperty({ type: 'integer', minimum: 1, description: 'The version that the page was opened with' })
  @IsInt(AGAIN)
  @Min(1, AGAIN)
  version!: number;
}

export class PayBackDto extends WithAccount {
  @ApiProperty({ example: '1500.00' })
  @AnAmount()
  amount!: string;

  @ApiProperty({ format: 'date', example: '2027-02-10' })
  @IsCalendarDay({ ...DAY, minYear: 2000 })
  paidOn!: string;

  @ApiProperty({ enum: PAID_BACK })
  @IsIn(PAID_BACK, { message: 'Choose how it was paid back.' })
  how!: (typeof PAID_BACK)[number];

  @ApiProperty({ type: String, nullable: true, maxLength: 100, description: 'The number of the transfer or the cheque. Null with CASH' })
  @TidyText()
  @ValidateIf((_, value: unknown) => value !== null)
  @IsString({ message: 'Type the number of the transfer or the cheque.' })
  @MaxLength(100, { message: 'The number can have at most 100 letters.' })
  reference!: string | null;
}

export class CloseOwedDto extends WithKey {
  @ApiProperty({ enum: CLOSINGS, description: 'GIVEN_UP: the rest is not asked for any more. MISTAKE: the advance was never given' })
  @IsIn(CLOSINGS, { message: 'Choose one of the answers.' })
  as!: (typeof CLOSINGS)[number];

  @ApiPropertyOptional({ description: 'With GIVEN_UP: what the page showed as left. With another amount now nothing is closed', example: '2870.45' })
  @ValidateIf(({ as }: CloseOwedDto) => as === HrPaidBackHow.GIVEN_UP)
  @AnAmount()
  left?: string;

  @ApiProperty({ maxLength: 500 })
  @Reason()
  reason!: string;
}

export class TakeBackPaymentDto {
  @ApiProperty({ maxLength: 500 })
  @Reason()
  reason!: string;
}

class OwedEmployeeDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  employeeCode!: string;
}

class OwedRunDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: '2027-01' })
  month!: string;

  @ApiProperty({ description: 'False while it is in review: what it took is there again when the run is sent back' })
  isApproved!: boolean;

  @ApiPropertyOptional({ description: "Only for the Owner: whether it is one of the Owner's own runs" })
  ownerOnly?: boolean;
}

class TakenBackDto {
  @ApiProperty()
  by!: string;

  @ApiProperty({ format: 'date-time' })
  at!: string;

  @ApiProperty()
  reason!: string;
}

export class OwedMoveDto {
  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'Of something that can be taken back. Null: a run took it' })
  id!: string | null;

  @ApiProperty({ enum: ['TAKEN', 'PAID_BACK', 'GIVEN_UP', 'MISTAKE'] })
  what!: 'TAKEN' | 'PAID_BACK' | 'GIVEN_UP' | 'MISTAKE';

  @ApiProperty({ example: '2000.00' })
  amount!: string;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  day!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'The month of the payslip that took it', example: '2027-01' })
  month!: string | null;

  @ApiProperty({ type: OwedRunDto, nullable: true, description: 'Null: no run took it, or one that this reader is not told of' })
  run!: OwedRunDto | null;

  @ApiProperty({ enum: PAID_BACK, nullable: true })
  how!: HrPaidBackHow | null;

  @ApiProperty({ type: String, nullable: true })
  reference!: string | null;

  @ApiProperty({ type: String, nullable: true })
  reason!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'Who entered it' })
  by!: string | null;

  @ApiProperty({ type: TakenBackDto, nullable: true })
  takenBack!: TakenBackDto | null;
}

export class OwedDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ type: OwedEmployeeDto })
  employee!: OwedEmployeeDto;

  @ApiProperty({ enum: HrOwedKind, description: 'OVERPAID: pay of a month that was too much. OTHER: a deduction that did not fit into the pay' })
  kind!: HrOwedKind;

  @ApiProperty({ type: String, nullable: true, description: 'The month it comes from. Null for an advance', example: '2026-11' })
  month!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'The name of the deduction. Only with OTHER' })
  part!: string | null;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  givenOn!: string | null;

  @ApiProperty({ description: 'Whether it was given before the first month of the new payroll' })
  fromBefore!: boolean;

  @ApiProperty({ example: '12000.00' })
  amount!: string;

  @ApiProperty({ description: 'What finished runs have taken, also those in review' })
  taken!: string;

  @ApiProperty()
  paidBack!: string;

  @ApiProperty({ description: 'What is not asked for any more. The four add up to the amount' })
  givenUp!: string;

  @ApiProperty()
  left!: string;

  @ApiProperty({ type: String, nullable: true, description: 'This and the next two only for an advance' })
  monthlyCut!: string | null;

  @ApiProperty({ type: String, nullable: true, example: '2027-01' })
  firstCut!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'Null also once nothing is left, or no month comes any more', example: '2027-02' })
  nextCut!: string | null;

  @ApiProperty({ type: [String], example: ['2027-03'] })
  skipped!: string[];

  @ApiProperty({ type: [String], description: 'The months of the plan that are not paid yet, also those that are skipped' })
  canSkip!: string[];

  @ApiProperty({ type: String, nullable: true })
  reason!: string | null;

  @ApiProperty({ type: 'integer' })
  version!: number;

  @ApiProperty({ description: 'Whether the person asking may change something here' })
  mayChange!: boolean;

  @ApiProperty({ type: String, format: 'date', nullable: true, description: 'The last working day of somebody who has left. Null: they work here' })
  lastDay!: string | null;

  @ApiPropertyOptional({ description: 'With a last day: whether a month that is not paid yet still goes into a monthly run' })
  inMonthlyRun?: boolean;

  @ApiProperty({ description: 'Something is left, and no monthly run and no leaver run takes it by itself any more. As GET /hr-home names it' })
  noRun!: boolean;

  @ApiProperty({ type: [OwedMoveDto], description: 'The oldest first' })
  moves!: OwedMoveDto[];
}

export class AdvanceLimitsDto {
  @ApiProperty({ description: 'The pay of a whole month, without refunded bills', example: '18000.00' })
  fullMonth!: string;

  @ApiProperty({ description: 'What is still open of all advances of the person' })
  open!: string;

  @ApiProperty({ description: 'The highest new advance', example: '36000.00' })
  most!: string;

  @ApiProperty({ description: 'The highest cut in a month', example: '6000.00' })
  mostCut!: string;

  @ApiProperty({ type: 'integer', description: 'It has to be paid back in so many cuts', example: 12 })
  cuts!: number;

  @ApiProperty({ type: [String], description: 'The months from which on something can be taken', example: ['2027-01', '2027-02'] })
  firstCuts!: string[];

  @ApiProperty({ description: 'An advance of this day makes an entry in the books, so the account that the money left is needed' })
  inBooks!: boolean;
}

export class OwedListAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: [OwedDto] })
  data!: OwedDto[];
}

export class OwedAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: OwedDto })
  data!: OwedDto;
}

export class AdvanceLimitsAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: AdvanceLimitsDto })
  data!: AdvanceLimitsDto;
}
