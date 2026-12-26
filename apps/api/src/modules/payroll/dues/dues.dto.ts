import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { HrDueFileKind, HrDueKind } from '@prisma/client';
import { IsBoolean, IsEnum, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength, Min, ValidateIf } from 'class-validator';
import { IsCalendarDay } from '../../../common/dto/is-calendar-day.decorator';
import { HrSetupAnswer, TidyText } from '../../hr-setup/hr-setup.dto';
import type { DueState } from './due-amounts';

const A_DAY = { message: 'Choose a day.', minYear: 2000 };
const WHY = { message: 'Write why.' };
const REASON_LENGTH = { message: 'The reason can have at most 500 letters.' };
const AGAIN = { message: 'Load the page again.' };
const AMOUNT = /^\d{1,10}(\.\d{1,2})?$/;
const LIST_FORMATS = ['xlsx', 'csv'] as const;
const RUPEES = { message: 'Type an amount such as 5000 or 5000.50.' };

export class MoveDueDto {
  @ApiProperty({ type: String, format: 'date', nullable: true, description: 'The new last day. Null: again the one of the law' })
  @ValidateIf(({ dueOn }: MoveDueDto) => dueOn !== null)
  @IsCalendarDay(A_DAY)
  dueOn!: string | null;

  @ApiProperty({ maxLength: 500 })
  @TidyText()
  @IsString(WHY)
  @IsNotEmpty(WHY)
  @MaxLength(500, REASON_LENGTH)
  reason!: string;

  @ApiProperty({ type: 'integer', description: 'That of the due when the page was opened' })
  @IsInt(AGAIN)
  @Min(0, AGAIN)
  version!: number;
}

export class PayDueDto {
  @ApiProperty({ format: 'date' })
  @IsCalendarDay(A_DAY)
  paidOn!: string;

  @ApiProperty({ description: 'What was paid of the amount that is due, without interest and fee', example: '25400' })
  @Matches(AMOUNT, RUPEES)
  amount!: string;

  @ApiPropertyOptional({ example: '0' })
  @IsOptional()
  @Matches(AMOUNT, RUPEES)
  interest?: string;

  @ApiPropertyOptional({ description: 'A fee or damages', example: '0' })
  @IsOptional()
  @Matches(AMOUNT, RUPEES)
  fee?: string;

  @ApiProperty({ maxLength: 60 })
  @TidyText()
  @IsString({ message: 'Type the challan number.' })
  @IsNotEmpty({ message: 'Type the challan number.' })
  @MaxLength(60, { message: 'The challan number can have at most 60 letters.' })
  challan!: string;

  @ApiPropertyOptional({ description: 'Whether the payment holds pay that only the Owner sees. The Owner has to say it where the due has asksWhose; for others it changes nothing' })
  @IsOptional()
  @IsBoolean({ message: 'Say yes or no.' })
  holdsHidden?: boolean;

  @ApiPropertyOptional({ format: 'uuid', description: 'The bank or cash account of the books that the money left. Asked for a day on which the books are in use' })
  @IsOptional()
  @IsUUID(undefined, { message: 'Choose an account from the list.' })
  booksAccountId?: string;

  @ApiPropertyOptional({ description: 'Somebody has made sure that the unpaid amount stands in the books already. Asked where books.notThere is true' })
  @IsOptional()
  @IsBoolean({ message: 'Say yes or no.' })
  unpaidInBooks?: boolean;

  @ApiPropertyOptional({ description: 'The Owner knows that the books show this payment. Asked where books.mustKnow says so, and with holdsHidden' })
  @IsOptional()
  @IsBoolean({ message: 'Say yes or no.' })
  knowsBooks?: boolean;

  @ApiProperty({ format: 'uuid', description: 'Made once by the page. The same request again adds nothing' })
  @IsUUID(undefined, AGAIN)
  key!: string;
}

export class TakeBackPaymentDto {
  @ApiProperty({ maxLength: 500 })
  @TidyText()
  @IsString(WHY)
  @IsNotEmpty(WHY)
  @MaxLength(500, REASON_LENGTH)
  reason!: string;
}

export class DueFileQuery {
  @ApiProperty({ enum: HrDueFileKind })
  @IsEnum(HrDueFileKind, { message: 'Choose a file.' })
  what!: HrDueFileKind;

  @ApiPropertyOptional({ enum: ['true', 'false'], description: "The people of the Owner's run and those whose pay is hidden. For the Owner alone" })
  @IsOptional()
  @IsIn(['true', 'false'], { message: 'Choose true or false.' })
  ownerOnly?: 'true' | 'false';
}

export class MakeDueFileDto {
  @ApiProperty({ enum: HrDueFileKind })
  @IsEnum(HrDueFileKind, { message: 'Choose a file.' })
  what!: HrDueFileKind;

  @ApiPropertyOptional({ description: "The people of the Owner's run and those whose pay is hidden. For the Owner alone" })
  @IsOptional()
  @IsBoolean({ message: 'Choose yes or no.' })
  ownerOnly?: boolean;

  @ApiPropertyOptional({ description: 'The portal wants the sign between the fields also at the end of each line' })
  @IsOptional()
  @IsBoolean({ message: 'Choose yes or no.' })
  signAtEnd?: boolean;
}

export class MakeDueListDto {
  @ApiProperty({ enum: LIST_FORMATS })
  @IsIn(LIST_FORMATS, { message: 'Choose xlsx or csv.' })
  format!: (typeof LIST_FORMATS)[number];

  @ApiPropertyOptional({ format: 'uuid', description: 'For professional tax: the place of a line' })
  @IsOptional()
  @IsUUID(undefined, { message: 'Choose a place from the list.' })
  placeId?: string;
}

export class ApproveDueFileDto {
  @ApiProperty({ type: String, format: 'date', nullable: true, description: 'When the portal approved the return. Null: it did not, and it was entered by mistake' })
  @ValidateIf(({ approvedOn }: ApproveDueFileDto) => approvedOn !== null)
  @IsCalendarDay(A_DAY)
  approvedOn!: string | null;
}

export class DueLineDto {
  @ApiProperty({ example: 'Pension' })
  name!: string;

  @ApiProperty({ example: '1499.00' })
  amount!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'Of professional tax: each place is paid to its own office. Names it for the list' })
  placeId!: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'Madurai', description: 'The name of that place' })
  place!: string | null;

  @ApiProperty({ type: String, format: 'date', nullable: true, description: 'The last day of this line, by the law' })
  dueOn!: string | null;
}

export class DuePaymentDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'date' })
  paidOn!: string;

  @ApiProperty()
  amount!: string;

  @ApiProperty()
  interest!: string;

  @ApiProperty()
  fee!: string;

  @ApiProperty()
  challan!: string;

  @ApiProperty()
  by!: string;

  @ApiProperty({ format: 'date-time' })
  at!: string;

  @ApiProperty({ nullable: true, type: Object, description: '{ by, at, reason }' })
  takenBack!: { by: string; at: string; reason: string } | null;

  @ApiProperty({ type: String, nullable: true, example: '1121 Bank', description: 'The account in the books that the money left. Null: the payment made no entry' })
  account!: string | null;

  @ApiProperty({ description: 'A newer payment stands in the books, so that one has to be taken back before this one' })
  newerFirst!: boolean;

  @ApiProperty({ type: String, nullable: true, example: '690.00', description: 'So much of its entry is tax that no pay took. It stays open in the books. Null: nothing' })
  staysOpen!: string | null;
}

export class DueFileDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: HrDueFileKind })
  what!: HrDueFileKind;

  @ApiProperty()
  ownerOnly!: boolean;

  @ApiProperty({ type: 'integer', nullable: true, description: 'Null for others than the Owner when the file is from before somebody was hidden' })
  people!: number | null;

  @ApiProperty()
  by!: string;

  @ApiProperty({ format: 'date-time' })
  at!: string;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  approvedOn!: string | null;
}

export class OpenFileDto {
  @ApiProperty({ enum: HrDueFileKind })
  what!: HrDueFileKind;

  @ApiProperty()
  ownerOnly!: boolean;

  @ApiProperty({ type: 'integer', description: 'How many people have to go into it' })
  people!: number;
}

export class DueDto {
  @ApiProperty({ example: 'PF-2027-01' })
  id!: string;

  @ApiProperty({ enum: HrDueKind })
  kind!: HrDueKind;

  @ApiProperty({ example: '2027-01', description: 'The salary month. Of professional tax the first month of the half-year, of the welfare fund the month whose pay it is taken from, of income tax the month in which the pay was paid' })
  month!: string;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  dueOn!: string | null;

  @ApiProperty({ type: String, format: 'date', nullable: true, description: 'By the law' })
  dueByLaw!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'Why the day was moved' })
  movedReason!: string | null;

  @ApiProperty({ type: 'integer' })
  version!: number;

  @ApiProperty({ description: 'The run of the month was sent back: nothing is owed until it is approved again. What was paid or filed is still here' })
  waits!: boolean;

  @ApiProperty({ type: 'integer', description: "People of the month who are in the Owner's run. For others than the Owner they are in no number here" })
  inOwnersRun!: number;

  @ApiProperty()
  amount!: string;

  @ApiProperty({ type: [DueLineDto] })
  lines!: DueLineDto[];

  @ApiProperty({ type: String, nullable: true, description: "Without interest and fee. Null for others than the Owner while somebody is in the Owner's run, and when a payment is from before somebody was hidden" })
  paid!: string | null;

  @ApiProperty({ enum: ['OPEN', 'PART', 'PAID', 'LATE'], nullable: true, description: 'Null where `paid` is, and while the run was sent back' })
  state!: DueState | null;

  @ApiProperty({ type: [DuePaymentDto], nullable: true, description: 'Null where `paid` is' })
  payments!: DuePaymentDto[] | null;

  @ApiProperty({ description: 'Only for the Owner: somebody whose pay is hidden worked here in the month and is in no approved run of it, so a payment has to say with holdsHidden whether it is also for them' })
  asksWhose!: boolean;

  @ApiProperty({ type: Object, nullable: true, description: '{ notThere, notBooked, noPay, mustKnow }. notThere: runs without an entry in the books owe notBooked of what is open. noPay: so much of what is open is tax that no pay took, and stays open in the books. mustKnow: what the Owner has to confirm before a payment goes into the books. Null while the books are not in use, and where `paid` is' })
  books!: { notThere: boolean; notBooked: string; noPay: string; mustKnow: string | null } | null;

  @ApiProperty({ type: String, nullable: true, example: '2027-01', description: 'Only for the half-year in which the new payroll began: professional tax that was taken before this month is not in the amount' })
  takenBefore!: string | null;

  @ApiProperty({ type: [OpenFileDto], description: 'Files that have to be made. For PF' })
  openFiles!: OpenFileDto[];

  @ApiProperty({ type: [DueFileDto], description: 'The newest first' })
  files!: DueFileDto[];
}

export class DuesAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: [DueDto], description: 'The newest month first' })
  data!: DueDto[];
}

export class DueAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: DueDto })
  data!: DueDto;
}

export class PfFindingDto {
  @ApiProperty({ example: 'NO_UAN' })
  code!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  employeeId!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'Of the person, as it is in the text' })
  name!: string | null;

  @ApiProperty()
  text!: string;
}

export class DueFileCheckDto {
  @ApiProperty({ type: 'integer' })
  people!: number;

  @ApiProperty({ type: [PfFindingDto], description: 'While there is one, no file is made' })
  stops!: PfFindingDto[];

  @ApiProperty({ type: [PfFindingDto] })
  warnings!: PfFindingDto[];
}

export class DueCorrectionsAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: [PfFindingDto] })
  data!: PfFindingDto[];
}

export class DueFileCheckAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: DueFileCheckDto })
  data!: DueFileCheckDto;
}
